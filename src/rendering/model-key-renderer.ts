import { normalizeModelKeySettings, type ModelKeySettings } from "../settings/model-key-settings.ts";
import { bestContrastForeground, contrastRatio, mixColors, toSvgDataUrl } from "./svg-key-renderer.ts";

export interface ModelKeyRenderInput {
  readonly settings: ModelKeySettings;
  readonly modelLabel?: string;
  readonly offline?: boolean;
  readonly active?: boolean;
  readonly pulse?: number;
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function clean(value: string): string {
  return value.replace(/\s+/gu, " ").replace(/\p{Cc}/gu, "").trim();
}

const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const LABEL_WIDTH = 60;
const MIN_FIT_SIZE = 9;
const VERSIONED_MODEL = /^(?:openai\/)?(?:gpt[-_ ]*)?(\d+(?:\.\d+)*[a-z]?)[-_ ]+(\p{L}.*)$/iu;
const CAPITAL_WIDTHS = [0.722, 0.722, 0.722, 0.722, 0.667, 0.611, 0.778, 0.722, 0.278, 0.556, 0.722, 0.611, 0.833, 0.722, 0.778, 0.667, 0.778, 0.722, 0.667, 0.611, 0.722, 0.667, 0.944, 0.667, 0.667, 0.611];
const LOWERCASE_WIDTHS = [0.556, 0.611, 0.556, 0.611, 0.556, 0.333, 0.611, 0.611, 0.278, 0.278, 0.556, 0.278, 0.889, 0.611, 0.611, 0.611, 0.611, 0.389, 0.556, 0.333, 0.611, 0.556, 0.778, 0.556, 0.556, 0.5];

// Arial Bold widths with a small margin for Stream Deck's font rendering.
// Digits share the same width; treating "1" as a narrow letter overflows keys.
function characterWidth(character: string): number {
  if (/^[A-Z]$/u.test(character)) return (CAPITAL_WIDTHS[character.charCodeAt(0) - 65] ?? 0.8) + 0.02;
  if (/^[a-z]$/u.test(character)) return (LOWERCASE_WIDTHS[character.charCodeAt(0) - 97] ?? 0.8) + 0.02;
  if (/^[0-9]$/u.test(character)) return 0.58;
  if (/^[\s|.,'!`/]$/u.test(character)) return 0.3;
  if (/^[-:;\\()]$/u.test(character)) return 0.36;
  return character.length === 1 && character.charCodeAt(0) <= 0x7e ? 1 : 1.1;
}

function textWidth(value: string): number {
  let width = 0;
  for (const { segment } of segmenter.segment(value)) width += characterWidth(segment);
  return width;
}

function modelLines(settings: ModelKeySettings, label?: string): { top?: string; isVersion?: boolean; name: string } {
  const slug = clean(settings.model);
  const name = slug ? clean(label ?? "") || slug : "Choose model";
  // Both the catalog display name and the saved slug can carry the version.
  const match = VERSIONED_MODEL.exec(name) ?? VERSIONED_MODEL.exec(slug);
  if (match?.[1] && match[2]) {
    const family = match[2].split(/[-_ ]+/u).map(word => word.replace(/^\p{Ll}/u, letter => letter.toUpperCase()));
    return { top: match[1], isVersion: true, name: family.join(" ") };
  }

  // Balance longer names at a word boundary. Keep punctuation within each line.
  const width = textWidth(name);
  if (width * settings.modelFontSize <= LABEL_WIDTH) return { name };
  let best = { top: "", name };
  let widest = width;
  for (const separator of name.matchAll(/[-_ ]+/gu)) {
    const top = name.slice(0, separator.index);
    const rest = name.slice(separator.index + separator[0].length);
    if (!top || !rest) continue;
    const topWidth = textWidth(top);
    if (best.top && topWidth * Math.min(settings.modelFontSize, MIN_FIT_SIZE) > LABEL_WIDTH) break;
    const lineWidth = Math.max(topWidth, width - topWidth - textWidth(separator[0]));
    if (lineWidth < widest) {
      widest = lineWidth;
      best = { top, name: rest };
    }
  }
  return best;
}

function renderLabel(value: string, input: {
  readonly fontSize: number;
  readonly centerY: number;
  readonly x: number;
  readonly anchor: string;
  readonly kind: string;
  readonly color: string;
  readonly width?: number;
}): string {
  const width = input.width ?? LABEL_WIDTH;
  const em = textWidth(value);
  const size = Math.min(input.fontSize, Math.max(MIN_FIT_SIZE, Math.floor(width / em * 2) / 2));
  let label = value;
  if (em * size > width) {
    let remaining = width / size - characterWidth("…");
    label = "";
    for (const { segment } of segmenter.segment(value)) {
      remaining -= characterWidth(segment);
      if (remaining < 0) break;
      label += segment;
    }
    label = `${label.trimEnd()}…`;
  }
  // Use an explicit Arial baseline. Some Stream Deck renderers ignore dominant-baseline.
  const y = Math.round(input.centerY + size * 0.35);
  return `<text data-label="${input.kind}" x="${input.x}" y="${y}" text-anchor="${input.anchor}" xml:space="preserve" font-family="Arial, Helvetica, sans-serif" font-size="${size}" font-weight="700" fill="${input.color}">${escapeXml(label)}</text>`;
}

export function renderModelKeySvg(input: ModelKeyRenderInput): string {
  const settings = normalizeModelKeySettings(input.settings);
  const active = input.active && !input.offline;
  const background = active
    ? mixColors(settings.backgroundColor, settings.activeColor, settings.activeOpacity / 100)
    : settings.backgroundColor;
  const color = bestContrastForeground(background, "#ffffff", "#000000");
  const edge = contrastRatio(background, settings.activeColor) >= 4.5 ? settings.activeColor : color;
  const anchor = settings.textAlignment === "left" ? "start" : settings.textAlignment === "right" ? "end" : "middle";
  const x = settings.textAlignment === "left" ? 6 : settings.textAlignment === "right" ? 66 : 36;
  const { top, isVersion, name } = modelLines(settings, input.modelLabel);
  const effort = clean(settings.effort) || (settings.model ? "Default" : "Thinking");
  const position = { x, anchor, color };
  const warningX = anchor === "end" ? 8 : 64;
  const dividerY = top ? 46.5 : 39.5;
  const pulse = active ? input.pulse ?? 0 : 0;
  // Layer translucent strokes behind the labels so the glow also works on
  // Stream Deck renderers without SVG filter support.
  const glow = pulse > 0 ? `<g data-animation="model-pulse" fill="none" stroke="${color === "#ffffff" ? "#86d9ff" : "#1266b5"}">
    <rect x="7.5" y="7.5" width="57" height="57" rx="4" stroke-width="7" opacity="${pulse * 0.05}"/>
    <rect x="6.5" y="6.5" width="59" height="59" rx="4" stroke-width="5" opacity="${pulse * 0.08}"/>
    <rect x="5.75" y="5.75" width="60.5" height="60.5" rx="4" stroke-width="3.5" opacity="${pulse * 0.13}"/>
    <rect x="5" y="5" width="62" height="62" rx="4" stroke-width="2" opacity="${pulse * 0.23}"/>
  </g>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 72 72">
  <rect width="72" height="72" rx="10" fill="${background}"/>${glow}
  ${top ? renderLabel(top, { ...position, fontSize: isVersion ? Math.round(settings.modelFontSize * 1.25) : settings.modelFontSize,
    centerY: 16.5, kind: isVersion ? "version" : "model", width: input.offline ? 46 : LABEL_WIDTH }) : ""}
  ${renderLabel(name, { ...position, fontSize: settings.modelFontSize, centerY: top ? 34 : 25, kind: "model" })}
  <path d="M10 ${dividerY}H62" fill="none" stroke="${color}" stroke-opacity=".22" stroke-width="1"/>
  ${renderLabel(effort, { ...position, fontSize: settings.effortFontSize, centerY: top ? 56 : 52, kind: "effort" })}
  ${input.offline ? `<g data-offline="true"><circle cx="${warningX}" cy="7" r="4" fill="${color}"/><text x="${warningX}" y="9.5" fill="${background}" font-family="Arial, Helvetica, sans-serif" font-size="7" font-weight="700" text-anchor="middle">!</text></g>` : ""}
  ${active ? `<g data-active="true"><rect x="1.5" y="1.5" width="69" height="69" rx="9" fill="none" stroke="${edge}" stroke-width="1.5"/></g>` : ""}
</svg>`;
}

export function renderModelKeyDataUrl(input: ModelKeyRenderInput): string {
  return toSvgDataUrl(renderModelKeySvg(input));
}

export function modelKeyPreviews(input: ModelKeyRenderInput) {
  const inactivePreview = renderModelKeyDataUrl({ ...input, active: false, offline: false });
  const activePreview = renderModelKeyDataUrl({ ...input, active: true, offline: false });
  const preview = input.offline ? renderModelKeyDataUrl(input) : input.active ? activePreview : inactivePreview;
  return { preview, inactivePreview, activePreview };
}
