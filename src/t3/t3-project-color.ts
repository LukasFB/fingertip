import { record } from "./t3-client.ts";

// T3's icon picker uses Tailwind's 500 shades. The order also determines
// the color T3 assigns to automatic monograms.
const ICON_COLORS = new Map([
  ["gray", "#6a7282"],
  ["red", "#fb2c36"],
  ["orange", "#ff6900"],
  ["amber", "#fe9a00"],
  ["yellow", "#f0b100"],
  ["lime", "#7ccf00"],
  ["green", "#00c950"],
  ["emerald", "#00bc7d"],
  ["teal", "#00bba7"],
  ["cyan", "#00b8db"],
  ["sky", "#00a6f4"],
  ["blue", "#2b7fff"],
  ["indigo", "#615fff"],
  ["violet", "#8e51ff"],
  ["purple", "#ad46ff"],
  ["fuchsia", "#e12afb"],
  ["pink", "#f6339a"],
  ["rose", "#ff2056"],
]);
const MONOGRAM_COLORS = [...ICON_COLORS.values()];

export function t3ProjectColor(project: Record<string, unknown> | undefined): string | undefined {
  if (!project) return undefined;
  const icon = record(project.projectIcon);
  if (icon.kind === "lucide" || icon.kind === "monogram") {
    return typeof icon.color === "string" ? ICON_COLORS.get(icon.color) : undefined;
  }
  if (project.projectIcon != null || project.faviconPath || typeof project.title !== "string") return undefined;

  const seed = project.title.normalize("NFKC").trim().toLocaleLowerCase("en-US");
  if (!seed) return undefined;
  let index = 0;
  for (const glyph of seed) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % MONOGRAM_COLORS.length;
  }
  return MONOGRAM_COLORS[index];
}
