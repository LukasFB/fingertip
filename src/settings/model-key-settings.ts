import type { JsonObject } from "@elgato/utils";

export type ModelKeyTextAlignment = "left" | "center" | "right";

export interface ModelKeySettings extends JsonObject {
  readonly version: 2;
  readonly backend?: "t3" | "codex";
  readonly model: string;
  readonly effort: string;
  readonly backgroundColor: string;
  readonly activeColor: string;
  readonly activeOpacity: number;
  readonly modelFontSize: number;
  readonly effortFontSize: number;
  readonly textAlignment: ModelKeyTextAlignment;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function identifier(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function color(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/iu.test(value) ? value.toLowerCase() : fallback;
}

function integer(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function normalizeModelKeySettings(value: unknown): ModelKeySettings {
  const source = record(value);
  // Version 1 persisted the default sizes even if the user never touched either slider.
  const oldDefaults = source.version === 1 && source.modelFontSize === 10 && source.effortFontSize === 9;
  return Object.freeze({
    version: 2,
    ...(source.backend === "t3" ? { backend: "t3" as const } : {}),
    model: identifier(source.model),
    effort: identifier(source.effort),
    backgroundColor: color(source.backgroundColor, "#06090b"),
    activeColor: color(source.activeColor, "#72b5ff"),
    activeOpacity: integer(source.activeOpacity, 0, 100, 25),
    modelFontSize: integer(oldDefaults ? undefined : source.modelFontSize, 6, 14, 14),
    effortFontSize: integer(oldDefaults ? undefined : source.effortFontSize, 6, 14, 11),
    textAlignment: source.textAlignment === "left" || source.textAlignment === "right" ? source.textAlignment : "center",
  });
}

export const DEFAULT_MODEL_KEY_SETTINGS = normalizeModelKeySettings(undefined);

export function modelKeySettingsNeedWriteback(value: unknown): boolean {
  const source = record(value);
  const normalized = normalizeModelKeySettings(value);
  return Object.keys(source).length !== Object.keys(normalized).length
    || Object.entries(normalized).some(([key, setting]) => source[key] !== setting);
}
