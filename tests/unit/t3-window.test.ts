import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";

import { normalizeModelKeySettings } from "../../src/settings/model-key-settings.ts";
import { record } from "../../src/t3/t3-client.ts";
import { activeThread, thread } from "../../src/t3/t3-projection.ts";
import { T3Runtime } from "../../src/t3/t3-runtime.ts";
import { parseT3WindowTarget, type T3WindowReader, type T3WindowTarget } from "../../src/t3/t3-window.ts";

const target = (threadId: string): T3WindowTarget => ({ kind: "thread", environmentId: "env", threadId });
const settings = (effort: string) => normalizeModelKeySettings({ backend: "t3", model: '["codex","gpt-6.3-astra"]', effort });
const choices = ["medium", "xhigh", "persistent"];
const config = { providers: [{ instanceId: "codex", models: [{ slug: "gpt-6.3-astra", capabilities: {
  optionDescriptors: [
    { type: "select", id: "reasoningEffort", options: choices.map(id => ({ id })) },
    { type: "select", id: "serviceTier", options: [{ id: "default" }, { id: "priority" }], currentValue: "default" },
  ],
} }] }] };
const row = (id: string, effort: string, openedAt: number, lastVisitedAt: string) => thread({
  id, title: id, projectId: "test", opens: { openedAt }, lastVisitedAt,
  modelSelection: { instanceId: "codex", model: "gpt-6.3-astra", options: [{ id: "reasoningEffort", value: effort }] },
});
const visible = row("visible", "persistent", 100, "2026-01-01");
const background = row("background", "xhigh", 200, "2026-12-01");

test("the T3 window reader accepts only complete thread routes", () => {
  assert.deepEqual(parseT3WindowTarget("/env/a%2Fb%3Ac/\n"), target("a/b:c"));
  assert.deepEqual(parseT3WindowTarget("no-desktop\n"), { kind: "no-desktop" });
  assert.deepEqual(parseT3WindowTarget("accessibility\n"), { kind: "accessibility" });
  for (const route of ["", "/", "/draft/id", "/settings/general", "/env/", "/env/%GG", "/env/id#x",
    "/env/id?x=y", "/env/id/path", "/env/%00", "https://app/env/thread"]) {
    assert.equal(parseT3WindowTarget(route).kind, "unavailable", route);
  }
});

test("server-only targeting prefers open time over read state and refuses tied or absent opens", () => {
  const reopened = { ...visible, opens: { openedAt: 300 } };
  assert.equal(activeThread([background, reopened]), reopened);
  assert.equal(activeThread([reopened, { ...background, opens: reopened.opens }]), null);
  assert.equal(activeThread([{ ...visible, opens: null }]), null);
  assert.equal(activeThread([{ ...reopened, archivedAt: "today" }, background]), background);
});

function harness(readWindow: T3WindowReader) {
  const frames = new Map<string, boolean>();
  const pulses = new Set<string>();
  const writes: Record<string, unknown>[] = [];
  let receive!: (event: unknown) => void;
  let inspector: Record<string, unknown> = {};
  let mismatch = false;
  const runtime = new T3Runtime(async payload => {
    if (record(payload).type === "fingertip-model-state") inspector = record(payload);
  }, { notify() {}, async importCustomSound() { return false; }, async customSoundAvailable() { return false; } }, {
    readWindow,
    async readSidebarScope() { return null; },
    async loadCredentials() { return { origin: "http://localhost", token: "test" }; },
    createClient: () => ({
      environmentId: "env", version: "fixture", shellThreadFamilies: true,
      async connect() {}, close() {},
      subscribe(tag, _args, callback) {
        if (tag !== "orchestration.subscribeShell") return;
        receive = callback;
        receive({ kind: "snapshot", snapshot: { threads: [visible, background], projects: [] } });
      },
      async rpc(tag, payload) {
        if (tag === "server.getConfig") return config;
        if (tag === "orchestration.dispatchCommand") {
          writes.push(record(payload));
          return {};
        }
        assert.equal(tag, "orchestration.getThreadFamily");
        const last = writes.at(-1)!;
        assert.equal(record(payload).threadId, last.threadId);
        return { threads: [{ id: mismatch ? "other" : last.threadId, modelSelection: last.modelSelection }] };
      },
      async http() { throw new Error("Family readback should not request the transcript."); },
    }),
  });
  for (const id of choices) runtime.attachModelKeyAction({
    id,
    async setImage(image) {
      const svg = decodeURIComponent(image);
      frames.set(id, svg.includes('data-active="true"'));
      if (svg.includes("model-pulse")) pulses.add(id);
    },
    async showAlert() {},
  }, settings(id));
  runtime.modelPropertyInspectorDidAppear("persistent");
  return {
    runtime, writes, frames, pulses, inspector: () => inspector, mismatch: () => { mismatch = true; },
    update: (item: unknown) => receive({ kind: "thread.updated", location: "active", thread: item }),
  };
}

test("T3 borders, inspector and taps follow the window even when a different thread has newer opens and reads", async t => {
  let selected = target("visible");
  const h = harness(async () => selected);
  t.after(() => h.runtime.shutdown());
  const initial = decodeURIComponent(String(h.inspector().preview));
  assert.match(initial, /data-offline="true"/u);
  assert.match(initial, />6\.3<\/text>[\s\S]+>Astra<\/text>[\s\S]+>persistent<\/text>/u);
  await setImmediate();
  assert.equal(h.inspector().activeThreadId, "visible");
  assert.equal(h.inspector().preview, h.inspector().activePreview);
  assert.notEqual(h.inspector().preview, h.inspector().inactivePreview);
  assert.equal(h.frames.get("persistent"), true);
  assert.equal(h.frames.get("xhigh"), false);
  assert.equal(h.pulses.size, 0);
  assert.equal(await h.runtime.pressModelKey("medium"), true);
  assert.deepEqual([...h.pulses], ["medium"]);
  assert.doesNotMatch(String(h.inspector().preview), /model-pulse/u);
  assert.equal(h.writes[0]?.threadId, "visible");
  assert.equal(h.frames.get("medium"), true, "readback updates the border before the shell event");
  selected = target("background");
  assert.equal(await h.runtime.pressModelKey("persistent"), true);
  assert.equal(h.writes[1]?.threadId, "background", "a tap rechecks the window before the next poll");
  assert.equal(h.inspector().activeThreadId, "background");
  h.runtime.attachFastModeAction({ id: "fast", async setImage() {}, async showAlert() {} });
  selected = target("visible");
  assert.equal(await h.runtime.pressFastMode(), true);
  assert.equal(h.writes[2]?.threadId, "visible");
  assert.deepEqual(record(h.writes[2]?.modelSelection).options, [
    { id: "reasoningEffort", value: "medium" }, { id: "serviceTier", value: "priority" },
  ]);
  h.mismatch();
  assert.equal(await h.runtime.pressModelKey("xhigh"), false, "another thread cannot confirm this change");
  assert.equal(h.pulses.has("xhigh"), false);
  assert.equal(h.frames.get("medium"), true);
});

test("invalid window states never send a command to a recent thread", async t => {
  let selected = target("visible");
  const h = harness(async () => selected);
  t.after(() => h.runtime.shutdown());
  await setImmediate();
  for (selected of [{ kind: "unavailable" }, { kind: "accessibility" }, target("unknown"),
    { kind: "thread", environmentId: "remote", threadId: "visible" }] as T3WindowTarget[]) {
    assert.equal(await h.runtime.pressModelKey("medium"), false);
    assert.equal(await h.runtime.pressFastMode(), false);
    assert.equal(h.inspector().activeThreadId, null);
  }
  assert.equal(h.writes.length, 0);
});

test("a stale T3 window read cannot replace a tap and a removed key cancels an outstanding press", async t => {
  let finishOld!: (result: T3WindowTarget) => void;
  let finishPress!: (result: T3WindowTarget) => void;
  const reads = [
    new Promise<T3WindowTarget>(resolve => { finishOld = resolve; }),
    Promise.resolve(target("visible")),
    new Promise<T3WindowTarget>(resolve => { finishPress = resolve; }),
  ];
  const h = harness(() => reads.shift() ?? Promise.resolve(target("background")));
  t.after(() => h.runtime.shutdown());
  await setImmediate();
  assert.equal(await h.runtime.pressModelKey("medium"), true);
  finishOld(target("background"));
  await setImmediate();
  assert.equal(h.inspector().activeThreadId, "visible");
  const press = h.runtime.pressModelKey("xhigh");
  h.runtime.detachModelKeyAction("xhigh");
  finishPress(target("visible"));
  assert.equal(await press, false);
  assert.equal(h.writes.length, 1);
});

test("an open event refreshes all T3 model keys without waiting for the timer", async t => {
  let selected = target("visible");
  const h = harness(async () => selected);
  t.after(() => h.runtime.shutdown());
  await setImmediate();
  selected = target("background");
  h.update({ ...background, opens: { openedAt: 301 } });
  await setImmediate();
  assert.equal(h.frames.get("xhigh"), true);
  assert.equal(h.frames.get("persistent"), false);
});
