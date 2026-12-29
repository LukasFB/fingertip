import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_MODEL_KEY_SETTINGS,
  modelKeySettingsNeedWriteback,
  normalizeModelKeySettings,
} from "../../src/settings/model-key-settings.ts";

test("model keys remain unconfigured until the user chooses a model", () => {
  assert.deepEqual(normalizeModelKeySettings(undefined), {
    version: 2,
    model: "",
    effort: "",
    backgroundColor: "#06090b",
    activeColor: "#72b5ff",
    activeOpacity: 25,
    modelFontSize: 14,
    effortFontSize: 11,
    textAlignment: "center",
  });
});

test("existing model keys upgrade the old size pair once and keep custom typography", () => {
  const saved = { version: 1, backend: "t3", model: '["codex","gpt-6.3-astra"]', effort: "persistent",
    modelFontSize: 10, effortFontSize: 9 };
  const settings = normalizeModelKeySettings(saved);
  assert.deepEqual(settings, { ...DEFAULT_MODEL_KEY_SETTINGS, backend: "t3", model: saved.model, effort: saved.effort });
  assert.equal(modelKeySettingsNeedWriteback(saved), true);
  assert.equal(modelKeySettingsNeedWriteback(settings), false);
  for (const custom of [{ ...saved, modelFontSize: 12 }, { ...saved, effortFontSize: 8 }, { ...saved, version: 2 }]) {
    const restored = normalizeModelKeySettings(custom);
    assert.equal(restored.modelFontSize, custom.modelFontSize);
    assert.equal(restored.effortFontSize, custom.effortFontSize);
  }
});

test("saved future models and thinking levels survive normalization without enum restrictions", () => {
  const settings = normalizeModelKeySettings({
    version: 1,
    model: "  future-model/v9  ",
    effort: "  adaptive-reasoning  ",
    backgroundColor: "#A1B2C3",
    activeColor: "#AABbDD",
    activeOpacity: 0,
    modelFontSize: 14,
    effortFontSize: 6,
    textAlignment: "right",
  });
  assert.deepEqual(settings, {
    version: 2,
    model: "future-model/v9",
    effort: "adaptive-reasoning",
    backgroundColor: "#a1b2c3",
    activeColor: "#aabbdd",
    activeOpacity: 0,
    modelFontSize: 14,
    effortFontSize: 6,
    textAlignment: "right",
  });
  assert.equal(modelKeySettingsNeedWriteback(settings), false);
  assert.equal(modelKeySettingsNeedWriteback({ ...settings, legacyField: true }), true);
});

test("invalid appearance settings cannot inject SVG attributes or exceed the layout bounds", () => {
  for (const input of [undefined, null, [], {
    model: 12,
    effort: false,
    backgroundColor: '#ffffff"/><script>',
    activeColor: '#ffffff"/><script>',
    activeOpacity: 101,
    modelFontSize: 15,
    effortFontSize: 5.5,
    textAlignment: "outside",
  }]) {
    assert.deepEqual(normalizeModelKeySettings(input), DEFAULT_MODEL_KEY_SETTINGS);
    assert.equal(modelKeySettingsNeedWriteback(input), true);
  }
});
