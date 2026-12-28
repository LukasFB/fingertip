import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import { renderModelKeyDataUrl } from "../../src/rendering/model-key-renderer.ts";
import { ModelKeyAnimator } from "../../src/runtime/model-key-animator.ts";
import { normalizeModelKeySettings } from "../../src/settings/model-key-settings.ts";

const active = {
  settings: normalizeModelKeySettings({ model: "example", effort: "high" }),
  active: true,
};

test("a confirmation pulses once without covering the labels or changing the final image", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames: string[] = [];
  const key = new ModelKeyAnimator({
    async setImage(image) { frames.push(decodeURIComponent(image)); },
    async showAlert() { assert.fail("unexpected alert"); },
  });
  key.render(active);
  await setImmediate();
  const original = frames[0]!;
  assert.doesNotMatch(original, /model-pulse/u);
  key.confirm();
  for (let i = 0; i < 12; i++) {
    await setImmediate();
    key.render({ ...active }); // a normal refresh should not interrupt the fade
    t.mock.timers.tick(40);
  }
  assert.equal(frames.at(-1), original);
  assert.ok(frames.length > 4);
  for (const frame of frames.slice(1, -1)) {
    assert.match(frame, /model-pulse/u);
    assert.equal(frame.slice(frame.indexOf("<text")), original.slice(original.indexOf("<text")));
  }
});

test("an offline or inactive key cancels pending frames even on a slow device", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const next of [{ ...active, active: false }, { ...active, offline: true }]) {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const frames: string[] = [];
    const key = new ModelKeyAnimator({
      async setImage(image) { frames.push(image); await pending; },
      async showAlert() { assert.fail("unexpected alert"); },
    });
    key.render(active);
    key.confirm();
    t.mock.timers.tick(40);
    key.render(next);
    key.confirm();
    release();
    await setImmediate();
    t.mock.timers.tick(500);
    assert.deepEqual(frames, [renderModelKeyDataUrl(active), renderModelKeyDataUrl(next)]);
  }
});

test("removing a key stops its pulse and ignores late confirmations", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const frames: string[] = [];
  const key = new ModelKeyAnimator({
    async setImage(image) { frames.push(image); },
    async showAlert() { assert.fail("unexpected alert"); },
  });
  key.render(active);
  await setImmediate();
  key.confirm();
  key.dispose();
  key.confirm();
  await setImmediate();
  t.mock.timers.tick(500);
  assert.equal(frames.length, 2);
});
