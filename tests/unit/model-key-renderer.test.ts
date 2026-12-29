import assert from "node:assert/strict";
import test from "node:test";

import { modelKeyPreviews, renderModelKeyDataUrl, renderModelKeySvg } from "../../src/rendering/model-key-renderer.ts";
import { normalizeModelKeySettings } from "../../src/settings/model-key-settings.ts";

function labels(svg: string) {
  return [...svg.matchAll(/<text data-label="([^"]+)"[^>]+font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/gu)]
    .map(([, kind, size, text]) => ({ kind, size: Number(size), text: text! }));
}

function fill(svg: string) {
  return svg.match(/<rect width="72" height="72"[^>]+fill="(#[0-9a-f]{6})"/u)?.[1];
}

test("model key displays its configured model and effort, with independently chosen fonts and alignment", () => {
  const settings = normalizeModelKeySettings({ model: "future/v1", effort: "adaptive", modelFontSize: 12, effortFontSize: 8, textAlignment: "right" });
  const svg = renderModelKeySvg({ settings, modelLabel: "Future Model" });
  assert.match(svg, /data-label="model"[^>]+x="66"[^>]+text-anchor="end"[^>]+font-size="12"/u);
  assert.match(svg, /data-label="effort"[^>]+font-size="8"/u);
  assert.match(svg, /adaptive/u);
  assert.equal(svg.includes("future/v1"), false);
  const url = renderModelKeyDataUrl({ settings, modelLabel: "Future Model" });
  assert.equal(decodeURIComponent(url.slice("data:image/svg+xml,".length)), svg);
});

test("model key chooses readable text colors for arbitrary backgrounds", () => {
  for (const [backgroundColor, expected] of [["#ffffff", "#000000"], ["#000000", "#ffffff"], ["#aaaaaa", "#000000"]]) {
    const svg = renderModelKeySvg({ settings: normalizeModelKeySettings({ backgroundColor }) });
    assert.match(svg, new RegExp(`<text data-label="model"[^>]+fill="${expected}"`, "u"));
  }
});

test("model names escape XML while long names and thinking levels stay within the key", () => {
  const escaped = renderModelKeySvg({ settings: normalizeModelKeySettings({ model: "A<&", effort: "B>'" }) });
  assert.match(escaped, /A&lt;&amp;/u);
  assert.match(escaped, /B&gt;&apos;/u);
  const svg = renderModelKeySvg({ settings: normalizeModelKeySettings({
    model: "A future model with a very long display name 🪐 that needs clipping",
    effort: "a very long adaptive thinking strategy",
    modelFontSize: 14,
    effortFontSize: 14,
  }) });
  assert.match(svg, /…/u);
  const baselines = [...svg.matchAll(/<text data-label="(?:model|effort)"[^>]+y="([\d.]+)"/gu)].map((match) => Number(match[1]));
  assert.equal(baselines.length, 3);
  assert.ok(baselines.every((baseline) => baseline > 0 && baseline < 68));
});

test("unconfigured and offline keys give explicit visual feedback without losing their chosen labels", () => {
  const unconfigured = renderModelKeySvg({ settings: normalizeModelKeySettings(undefined) });
  assert.match(unconfigured, /Choose/u);
  const offline = renderModelKeySvg({ settings: normalizeModelKeySettings({ model: "future", effort: "adaptive" }), offline: true });
  assert.match(offline, /future/u);
  assert.match(offline, /adaptive/u);
  assert.match(offline, /data-offline="true"/u);
});

test("long numeric model identifiers fit rather than overflowing with digit-one width estimates", () => {
  const svg = renderModelKeySvg({ settings: normalizeModelKeySettings({
    model: "11111111111111111111111111111111111",
    effort: "1111111111111111111111111",
    modelFontSize: 14,
    effortFontSize: 14,
  }) });
  const lines = labels(svg);
  assert.equal(lines.length, 2);
  for (const { text, size } of lines) {
    assert.match(text, /^1+…$/u);
    assert.ok(size >= 9 && size <= 14);
    assert.ok((text.replace("…", "").length * 0.556 + 1) * size <= 60);
  }
});

test("the version, family and full thinking level are centered on separate lines", () => {
  const settings = normalizeModelKeySettings({ model: "gpt-6.3-astra", effort: "persistent" });
  const svg = renderModelKeySvg({ settings, active: true });
  assert.deepEqual(labels(svg), [
    { kind: "version", size: 18, text: "6.3" },
    { kind: "model", size: 14, text: "Astra" },
    { kind: "effort", size: 11, text: "persistent" },
  ]);
  const lines = [...svg.matchAll(/<text data-label="[^"]+" x="36" y="(\d+)" text-anchor="middle"/gu)];
  assert.deepEqual(lines.map(line => Number(line[1])), [23, 39, 60]);
  assert.doesNotMatch(svg, /<tspan|…/u);
});

test("catalog labels, changing slugs and names without a version use the available model lines", () => {
  for (const [model, modelLabel, expected] of [
    ["future-id", "GPT-6.1-Sol", ["6.1", "Sol"]],
    ["openai/gpt-7.12-orbit-mini", "Orbit", ["7.12", "Orbit Mini"]],
    ["future-id", "GPT 8 Terra", ["8", "Terra"]],
    ["future-id", "6.5 Luna", ["6.5", "Luna"]],
    ["gpt-4o-mini", "", ["4o", "Mini"]],
    ["future-id", "Future Model", ["Future", "Model"]],
    ["o3", "", ["o3"]],
  ] as const) {
    const settings = normalizeModelKeySettings({ model, effort: "ultra" });
    const svg = renderModelKeySvg({ settings, modelLabel });
    assert.deepEqual(labels(svg).map(line => line.text), [...expected, "ultra"]);
  }
});

test("only an online active model key gets a tint and outline, with the same labels", () => {
  const settings = normalizeModelKeySettings({ model: "gpt-6.1-sol", effort: "ultra" });
  const inactive = renderModelKeySvg({ settings });
  const active = renderModelKeySvg({ settings, active: true });
  const offline = renderModelKeySvg({ settings, active: true, offline: true });
  assert.doesNotMatch(inactive, /data-active/u);
  assert.match(active, /data-active="true"/u);
  assert.doesNotMatch(offline, /data-active/u);
  assert.equal(fill(inactive), settings.backgroundColor);
  assert.equal(fill(offline), settings.backgroundColor);
  assert.equal(fill(active), "#213448");
  for (const svg of [inactive, active, offline]) {
    assert.deepEqual(labels(svg).map(line => line.text), ["6.1", "Sol", "ultra"]);
  }
});

test("the active tint can be turned off or replace the background and change text contrast", () => {
  for (const [activeOpacity, background, text] of [[0, "#000000", "#ffffff"], [50, "#808080", "#000000"], [100, "#ffffff", "#000000"]]) {
    const settings = normalizeModelKeySettings({ model: "gpt-6.3-astra", backgroundColor: "#000000", activeColor: "#ffffff", activeOpacity });
    const svg = renderModelKeySvg({ settings, active: true });
    assert.equal(fill(svg), background);
    assert.match(svg, /data-active="true"/u);
    assert.equal([...svg.matchAll(/<text data-label=[^>]+fill="([^"]+)"/gu)].every(match => match[1] === text), true);
  }
});

test("appearance samples show both states while the status preview reflects the real key", () => {
  const settings = normalizeModelKeySettings({ model: "gpt-6.3-astra", effort: "xhigh", activeColor: "#aa33ee" });
  const { preview, inactivePreview, activePreview } = modelKeyPreviews({ settings, offline: true });
  assert.equal(preview, renderModelKeyDataUrl({ settings, offline: true }));
  assert.equal(inactivePreview, renderModelKeyDataUrl({ settings }));
  assert.equal(activePreview, renderModelKeyDataUrl({ settings, active: true }));
});

test("active border has a readable edge against dark, light, and middle-tone backgrounds", () => {
  const luminance = (color: string): number => {
    const channels = [1, 3, 5].map((offset) => {
      const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return (channels[0] ?? 0) * 0.2126 + (channels[1] ?? 0) * 0.7152 + (channels[2] ?? 0) * 0.0722;
  };
  for (const backgroundColor of ["#000000", "#ffffff", "#777777", "#96cff4", "#ffad28"]) {
    const svg = renderModelKeySvg({ settings: normalizeModelKeySettings({ backgroundColor }), active: true });
    const border = svg.match(/<g data-active="true">([\s\S]*?)<\/g>/u)?.[1] ?? "";
    const colors = [...border.matchAll(/stroke="(#[0-9a-f]{6})"/gu)].map((match) => match[1] ?? "");
    const background = luminance(fill(svg)!);
    assert.equal(colors.length, 1);
    assert.ok(colors.some((color) => {
      const edge = luminance(color);
      return (Math.max(edge, background) + 0.05) / (Math.min(edge, background) + 0.05) >= 4.5;
    }), `No readable active edge against ${backgroundColor}`);
  }
});
