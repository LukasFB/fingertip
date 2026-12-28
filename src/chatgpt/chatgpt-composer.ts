import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type ComposerCommand = { type: "read" | "toggle" } | { type: "model"; model: string; effort: string; target?: string };
export type ComposerResult = {
  status: "ready";
  model: string;
  effort: string;
  fast: boolean | null;
  target?: string;
} | { status: "accessibility" | "unavailable" };
export type ComposerPort = (command: ComposerCommand) => Promise<ComposerResult>;

// ChatGPT's Power control has fewer steps than some model/list responses.
export const COMPOSER_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max", "ultra"]);

export function parseComposerResult(command: ComposerCommand, value: unknown): ComposerResult {
  const unavailable = { status: "unavailable" } as const;
  if (!value || typeof value !== "object") return unavailable;
  const response = value as Record<string, unknown>;
  if (response.error === "accessibility") return { status: "accessibility" };
  const { model, effort, fast, confirmed, target } = response;
  if (typeof model !== "string" || !/^gpt-\d+(?:\.\d+)?(?:-[a-z0-9]+)*$/u.test(model)
    || typeof effort !== "string" || !COMPOSER_EFFORTS.has(effort)
    || (fast !== undefined && typeof fast !== "boolean")
    || (target !== undefined && (typeof target !== "string" || !/^\d+-\d+$/u.test(target)))
    || (command.type !== "read" && confirmed !== true)
    || (command.type === "toggle" && typeof fast !== "boolean")
    || (command.type === "model" && (model !== command.model || effort !== command.effort
      || (command.target !== undefined && command.target !== target)))) return unavailable;
  return { status: "ready", model, effort, fast: fast ?? null, ...(target ? { target } : {}) };
}

export function macChatGptComposer(helperPath: string): ComposerPort {
  return async (command) => {
    const args = command.type === "model" ? ["model", command.model, command.effort] : [command.type];
    if (command.type === "model" && command.target) args.push(command.target);
    try {
      const { stdout } = await promisify(execFile)(helperPath, args, {
        timeout: 7_000, maxBuffer: 1_024, encoding: "utf8",
      });
      return parseComposerResult(command, JSON.parse(stdout));
    } catch {
      return { status: "unavailable" };
    }
  };
}
