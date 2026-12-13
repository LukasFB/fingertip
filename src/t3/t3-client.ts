import { randomUUID } from "node:crypto";
import { dpopProof, renewT3Session, T3PairingRequired, type T3Credentials } from "./t3-session.ts";

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}
interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}
/** Small Effect RPC JSON transport. No provider CLI or agent-session credentials are used. */
export class T3Client {
  #socket: WebSocket | null = null;
  #pending = new Map<string, Pending>();
  #streams = new Map<string, (value: unknown) => void>();
  #heartbeat: ReturnType<typeof setInterval> | null = null;
  #lastFrame = 0;
  #generation = 0;
  environmentId = "";
  version = "";
  shellThreadFamilies = false;
  #credentials: T3Credentials;
  #renewal: Promise<void> | null = null;
  readonly onDisconnect: () => void;
  readonly request: typeof fetch;
  readonly socketFactory: (url: string) => WebSocket;
  constructor(credentials: T3Credentials, onDisconnect: () => void,
    request: typeof fetch = fetch, socketFactory = (url: string) => new WebSocket(url)) {
    this.#credentials = credentials; this.onDisconnect = onDisconnect; this.request = request; this.socketFactory = socketFactory;
  }

  async #renewIfDue(): Promise<void> {
    const current = this.#credentials;
    if (!current.dpop || current.dpop.expiresAt > Date.now() + 60_000) return;
    this.#renewal ??= renewT3Session(current, this.request)
      .then(next => { this.#credentials = next; })
      .finally(() => { this.#renewal = null; });
    await this.#renewal;
  }

  async http(route: string, method = "GET"): Promise<unknown> {
    await this.#renewIfDue();
    const { origin, token, dpop } = this.#credentials;
    const url = origin + route;
    const response = await this.request(url, {
      method, headers: { Authorization: `${dpop ? "DPoP" : "Bearer"} ${token}`,
        ...(dpop ? { DPoP: dpopProof(dpop.privateKey, method, url, token) } : {}),
        ...(route.startsWith("/api/orchestration/") ? { "x-t3-orchestration-protocol": "2" } : {}),
      },
      redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) throw new T3PairingRequired();
    if (!response.ok) throw new Error(`T3 request failed (HTTP ${response.status}).`);
    return response.json();
  }
  async connect(): Promise<void> {
    const generation = ++this.#generation;
    const descriptor = record(await this.http("/.well-known/t3/environment"));
    if (descriptor.orchestrationProtocolVersion !== 2 || typeof descriptor.environmentId !== "string") {
      throw new Error("Unsupported T3 orchestration protocol. Version 2 is required.");
    }
    this.environmentId = descriptor.environmentId;
    this.version = String(descriptor.serverVersion ?? "");
    this.shellThreadFamilies = record(descriptor.capabilities).shellThreadFamilies === true;
    const ticket = record(await this.http("/api/auth/websocket-ticket/rpc", "POST"));
    if (typeof ticket.ticket !== "string") throw new Error("Invalid T3 WebSocket ticket.");
    if (generation !== this.#generation) throw new Error("Connection cancelled.");
    const url = new URL("/ws", this.#credentials.origin);
    if (this.#credentials.dpop) url.searchParams.set("dpop", dpopProof(this.#credentials.dpop.privateKey, "GET", url.href, ticket.ticket));
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("wsTicket", ticket.ticket);
    url.searchParams.set("orchestrationProtocol", "2");
    const socket = this.socketFactory(url.href);
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      if (this.#socket !== socket) return;
      this.#lastFrame = Date.now();
      try { this.#receive(JSON.parse(String(event.data))); } catch { this.#lost(socket); }
    });
    socket.addEventListener("close", () => this.#lost(socket));
    socket.addEventListener("error", () => this.#lost(socket));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { this.#lost(socket); reject(new Error("T3 connection timed out.")); }, 10_000);
      const finish = (error?: Error) => { clearTimeout(timer); if (error) reject(error); else resolve(); };
      socket.addEventListener("open", () => finish(), { once: true });
      socket.addEventListener("error", () => finish(new Error("T3 connection failed.")), { once: true });
      socket.addEventListener("close", () => finish(new Error("T3 connection closed.")), { once: true });
    });
    if (this.#socket !== socket) throw new Error("Connection cancelled.");
    this.#lastFrame = Date.now();
    this.#heartbeat = setInterval(() => {
      if (Date.now() - this.#lastFrame > 15_000) this.#lost(socket);
      else {
        this.#send({ _tag: "Ping" });
        void this.#renewIfDue().catch(() => this.#lost(socket));
      }
    }, 5_000);
  }
  #send(message: unknown): void {
    if (this.#socket?.readyState !== 1) throw new Error("T3 is offline.");
    this.#socket.send(JSON.stringify(message));
  }
  rpc(tag: string, payload: unknown): Promise<unknown> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error("T3 request timed out."));
      }, 10_000);
      this.#pending.set(id, { resolve, reject, timer });
      try { this.#send({ _tag: "Request", id, tag, payload, headers: [] }); }
      catch (error) { clearTimeout(timer); this.#pending.delete(id); reject(error); }
    });
  }
  subscribe(tag: string, payload: unknown, receive: (value: unknown) => void): void {
    const id = randomUUID();
    this.#streams.set(id, receive);
    this.#send({ _tag: "Request", id, tag, payload, headers: [] });
  }
  #receive(value: unknown): void {
    if (Array.isArray(value)) { for (const item of value) this.#receive(item); return; }
    const message = record(value);
    if (message._tag === "Ping") { this.#send({ _tag: "Pong" }); return; }
    const id = String(message.requestId);
    if (message._tag === "Chunk") {
      const listener = this.#streams.get(id);
      if (listener && Array.isArray(message.values)) for (const item of message.values) listener(item);
      this.#send({ _tag: "Ack", requestId: id });
    } else if (message._tag === "Exit") {
      const pending = this.#pending.get(id);
      if (pending) {
        clearTimeout(pending.timer); this.#pending.delete(id);
        const exit = record(message.exit);
        if (exit._tag === "Success") pending.resolve(exit.value);
        else pending.reject(new Error("T3 rejected the operation. Check permissions and provider availability."));
      } else if (this.#streams.has(id) && this.#socket) this.#lost(this.#socket);
    }
  }
  #lost(socket: WebSocket): void {
    if (this.#socket !== socket) return;
    this.close(); this.onDisconnect();
  }
  close(): void {
    ++this.#generation;
    const socket = this.#socket; this.#socket = null;
    socket?.close();
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    this.#heartbeat = null;
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(new Error("T3 disconnected.")); }
    this.#pending.clear(); this.#streams.clear();
  }
}
