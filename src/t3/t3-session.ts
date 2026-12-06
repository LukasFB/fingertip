import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface T3Credentials {
  origin: string;
  token: string;
  dpop?: { privateKey: string; expiresAt: number };
}

export class T3PairingRequired extends Error {
  constructor() { super("T3 no longer accepts this session. Connect all T3 keys with a fresh pairing link or code."); }
}

const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
export function serverOrigin(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || (url.protocol !== "https:" && !(url.protocol === "http:" && loopback.has(url.hostname)))) {
    throw new Error("Use HTTPS or a local HTTP server.");
  }
  return url.origin;
}

const credentialFile = path.join(os.homedir(), ".config", "fingertip", "t3-session.json");
export async function loadCredentials(): Promise<T3Credentials | null> {
  try {
    const value = JSON.parse(await readFile(credentialFile, "utf8"));
    if (typeof value?.origin !== "string" || typeof value.token !== "string") return null;
    if (value.dpop !== undefined && (typeof value.dpop?.privateKey !== "string" || !Number.isFinite(value.dpop.expiresAt))) return null;
    return { origin: serverOrigin(value.origin), token: value.token, ...(value.dpop ? { dpop: value.dpop } : {}) };
  } catch { return null; }
}

let writing = Promise.resolve();
export function saveCredentials(value: T3Credentials, previous?: T3Credentials): Promise<void> {
  // A renewal completing after the user paired a different session must not overwrite it.
  const write = writing.then(async () => {
    if (previous) {
      const current = await loadCredentials();
      if (current?.token !== previous.token || current.origin !== previous.origin) throw new Error("The shared T3 connection changed.");
    }
    await mkdir(path.dirname(credentialFile), { recursive: true, mode: 0o700 });
    const temporary = `${credentialFile}.${randomUUID()}`;
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" });
    await rename(temporary, credentialFile);
  });
  writing = write.catch(() => undefined);
  return write;
}

function explicitServer(address?: string): string {
  if (!address?.trim()) throw new Error("Enter the server address shown in T3 Settings → Sharing & access.");
  return serverOrigin(address.trim());
}

function pairingTarget(input: string, address?: string) {
  const value = input.trim();
  if (/^[2-9A-HJ-NP-Z]{12}$/i.test(value)) return { origin: explicitServer(address), token: value.toUpperCase() };
  const invalid = "Paste a T3 pairing link containing #token=… or a 12-character pairing code.";
  if (!URL.canParse(value)) throw new Error(invalid);
  let url = new URL(value);
  let origin: string | undefined;
  if (/^t3code(?:-[a-z]+)?:$/.test(url.protocol)) {
    if (url.username || url.password || url.port) throw new Error(invalid);
    if (url.host === "app" && url.pathname === "/pair") {
      origin = explicitServer(address);
    } else {
      const nested = url.searchParams.get("pairingUrl");
      if (url.host !== "pair" || !["", "/"].includes(url.pathname) || !nested || !URL.canParse(nested)) throw new Error(invalid);
      url = new URL(nested);
    }
  }
  if (!origin) {
    if (url.searchParams.has("host") && url.pathname === "/pair") {
      serverOrigin(url.href);
      origin = serverOrigin(url.searchParams.get("host")!);
    } else if (url.protocol === "http:" && !url.username && !url.password &&
      Object.values(os.networkInterfaces()).flat().some((nic) => nic?.address === url.hostname && nic.family === "IPv4")) {
      url.hostname = "127.0.0.1"; // T3 may advertise this Mac's LAN interface for a local desktop pairing.
      origin = serverOrigin(url.href);
    } else origin = serverOrigin(url.href);
  }
  const token = new URLSearchParams(url.hash.slice(1)).get("token") ?? url.searchParams.get("token");
  if (!token) throw new Error(invalid);
  return { origin, token };
}

export function dpopProof(privateKey: string, method: string, target: string, accessToken?: string): string {
  const key = createPrivateKey(privateKey);
  const jwk = createPublicKey(key).export({ format: "jwk" });
  const url = new URL(target);
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = segment({ typ: "dpop+jwt", alg: "ES256", jwk });
  const payload = segment({ htm: method, htu: url.origin + url.pathname, jti: randomUUID(), iat: Math.floor(Date.now() / 1000),
    ...(accessToken ? { ath: createHash("sha256").update(accessToken).digest("base64url") } : {}) });
  const input = `${header}.${payload}`;
  return input + "." + sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
}

const accessType = "urn:ietf:params:oauth:token-type:access_token";
async function exchange(origin: string, token: string, request: typeof fetch, privateKey?: string, renew = false): Promise<T3Credentials> {
  const url = origin + "/oauth/token";
  const response = await request(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: privateKey ? { DPoP: dpopProof(privateKey, "POST", url) } : {},
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: token, requested_token_type: accessType,
      subject_token_type: renew ? accessType : "urn:t3:params:oauth:token-type:environment-bootstrap",
      ...(!renew ? { scope: "orchestration:read orchestration:operate",
        client_label: "Fingertip Stream Deck", client_device_type: "desktop", client_os: "macOS" } : {}) }),
  });
  if (!response.ok) {
    if (renew && (response.status === 401 || response.status === 403)) throw new T3PairingRequired();
    throw new Error(`T3 ${renew ? "session renewal" : "pairing"} failed (HTTP ${response.status}).${renew ? "" : " Check the server address and use a fresh pairing link or code."}`);
  }
  const result = await response.json();
  if (typeof result?.access_token !== "string" || result.token_type !== (privateKey ? "DPoP" : "Bearer")
    || (privateKey && (!Number.isFinite(result.expires_in) || result.expires_in <= 0))) throw new Error("Unsupported T3 session.");
  return { origin, token: result.access_token, ...(privateKey ? { dpop: { privateKey, expiresAt: Date.now() + result.expires_in * 1000 } } : {}) };
}

export async function pairT3(link: string, request: typeof fetch = fetch, serverAddress?: string): Promise<T3Credentials> {
  const { origin, token } = pairingTarget(link, serverAddress);
  const response = await request(origin + "/.well-known/t3/environment", { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Could not reach the T3 environment (HTTP ${response.status}). Check the server address.`);
  const descriptor = await response.json();
  if (descriptor.orchestrationProtocolVersion !== 2) throw new Error("Unsupported T3 orchestration protocol. Version 2 is required.");
  const key = descriptor.capabilities?.accessTokenRenewal === true
    ? generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString() : undefined;
  return exchange(origin, token, request, key);
}

export async function renewT3Session(previous: T3Credentials, request: typeof fetch): Promise<T3Credentials> {
  if (!previous.dpop) throw new T3PairingRequired();
  const next = await exchange(previous.origin, previous.token, request, previous.dpop.privateKey, true);
  await saveCredentials(next, previous);
  return next;
}
