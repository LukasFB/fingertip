import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type T3WindowTarget = { kind: "thread"; environmentId: string; threadId: string }
  | { kind: "no-desktop" | "accessibility" | "unavailable" };
export type T3WindowReader = () => Promise<T3WindowTarget>;

export function parseT3WindowTarget(value: string): T3WindowTarget {
  const path = value.trim();
  if (path === "no-desktop" || path === "accessibility") return { kind: path };
  const match = /^\/([^/?#]+)\/([^/?#]+)\/?$/u.exec(path);
  if (match) {
    try {
      const environmentId = decodeURIComponent(match[1]!);
      const threadId = decodeURIComponent(match[2]!);
      if (environmentId !== "draft" && environmentId !== "settings"
        && !/[\u0000-\u001f]/u.test(environmentId + threadId)) return { kind: "thread", environmentId, threadId };
    } catch { /* An incomplete navigation is not a target. */ }
  }
  return { kind: "unavailable" };
}

export function macT3WindowReader(helperPath: string): T3WindowReader {
  return async () => {
    const { stdout } = await promisify(execFile)(helperPath, [], {
      timeout: 1_500, maxBuffer: 8_192, encoding: "utf8",
    });
    return parseT3WindowTarget(stdout);
  };
}
