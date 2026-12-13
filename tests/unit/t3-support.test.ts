import assert from "node:assert/strict";
import test from "node:test";
import { activeThread, modelOptions, modelsFromConfig, taskFeed, thread, threadLink, threadStatus } from "../../src/t3/t3-projection.ts";
import { createHash, createPublicKey, verify } from "node:crypto";
import { pairT3, serverOrigin, T3PairingRequired } from "../../src/t3/t3-session.ts";
import { record, T3Client } from "../../src/t3/t3-client.ts";
import { T3Runtime, type T3RuntimeClient } from "../../src/t3/t3-runtime.ts";
import { normalizeTaskKeySettings, taskKeySettingsNeedWriteback } from "../../src/settings/task-key-settings.ts";
import { taskAtPositionForKey } from "../../src/runtime/task-selection.ts";
import { normalizeModelKeySettings } from "../../src/settings/model-key-settings.ts";
import type { TaskNotifier } from "../../src/notifications/mac-task-notifier.ts";

const older = "2026-10-28T12:00:00.000Z";
const newer = "2026-10-28T13:00:00.000Z";
const shell = (id: string, overrides = {}) => thread({ id, title: id, projectId: "project", createdAt: older,
  updatedAt: newer, lastVisitedAt: older, latestRunCompletedAt: newer, status: "completed", ...overrides });
const config = { providers: [{ instanceId: "codex-local", displayName: "Codex", models: [{ slug: "model-a", name: "Model A",
  capabilities: { optionDescriptors: [
    { id: "reasoningEffort", type: "select", currentValue: "low", options: [{ id: "low" }, { id: "high" }] },
    { id: "serviceTier", type: "select", options: [{ id: "default" }, { id: "priority" }] },
  ] } }] }] };
const selection = { instanceId: "codex-local", model: "model-a", options: [{ id: "reasoningEffort", value: "low" }] };

test("T3 targets the latest visited eligible thread, never latest activity or an unvisited thread", () => {
  assert.equal(activeThread([shell("old"), shell("recent", { lastVisitedAt: newer }),
    shell("unvisited", { lastVisitedAt: null, updatedAt: "2099-01-01" }),
    shell("archived", { archivedAt: newer, lastVisitedAt: "2099-01-01" }),
    shell("child", { lineage: { relationshipToParent: "subagent" }, lastVisitedAt: "2099-01-01" }),
  ])?.id, "recent");
  assert.equal(activeThread([shell("none", { lastVisitedAt: null })]), null);
});

test("T3 maps approvals, questions, runs and read completion independently", () => {
  for (const kind of ["command", "file-read", "file-change", "permission"]) {
    assert.equal(threadStatus(shell("a", { pendingRuntimeRequest: { kind } })), "confirmation");
  }
  assert.equal(threadStatus(shell("a", { pendingRuntimeRequest: { kind: "user_input", blocking: false }, status: "running" })), "waiting");
  assert.equal(threadStatus(shell("a", { status: "running" })), "working");
  assert.equal(threadStatus(shell("a")), "done");
  assert.equal(threadStatus(shell("a", { lastVisitedAt: newer })), "idle");
  assert.equal(threadStatus(shell("a", { status: "failed" })), "waiting");
});

test("T3 queued and waiting runtimes stay working, including active goals, unless user action is pending", () => {
  for (const status of ["preparing", "queued", "starting", "running", "waiting"]) {
    for (const goal of [undefined, { status: "active" }]) {
      const item = shell("working", { status, goal });
      assert.equal(threadStatus(item), "working", `${status} with goal ${goal?.status}`);
      assert.equal(threadStatus({ ...item, pendingRuntimeRequest: { kind: "user_input" } }), "waiting");
      assert.equal(threadStatus({ ...item, pendingRuntimeRequest: { kind: "command" } }), "confirmation");
      assert.deepEqual(taskFeed([item, shell("inbox")], new Map(), "env", "tasks").map(item => item.title),
        ["inbox", "working"]);
    }
  }
});

test("T3 background waits stay working and sort by send time until the background work finishes", () => {
  for (const task of [{ kind: "subagent" }, { kind: "background_task" },
    { kind: "command", awaited: true }, { kind: "monitor", awaited: true }]) {
    const item = shell("waiting", { pendingBackgroundTasks: [{ taskId: "bg", ...task }],
      latestUserAuthoredMessageAt: older });
    assert.equal(threadStatus(item), "working");
    assert.deepEqual(taskFeed([item, shell("running", { status: "running", latestUserAuthoredMessageAt: newer }),
      shell("inbox")], new Map(), "env", "tasks").map(item => item.title), ["inbox", "running", "waiting"]);
    assert.equal(threadStatus({ ...item, pendingRuntimeRequest: { kind: "user_input" } }), "waiting");
    assert.equal(threadStatus({ ...item, pendingRuntimeRequest: { kind: "command" } }), "confirmation");
    assert.equal(threadStatus({ ...item, pendingBackgroundTasks: [] }), "done");
  }
  for (const kind of ["command", "monitor"]) {
    assert.equal(threadStatus(shell("done", { pendingBackgroundTasks: [{ taskId: "bg", kind }] })), "done");
  }
});

test("T3 feed keeps opaque thread IDs, encodes navigation and filters hidden threads", () => {
  const items = [shell("thread:a/b", { pinnedAt: newer }), shell("normal"), shell("archived", { archivedAt: newer }),
    shell("child", { lineage: { relationshipToParent: "subagent" } }), shell("settled", { settledAt: newer })];
  const feed = taskFeed(items, new Map([["project", { title: "Project" }]]), "environment", "pinned-projects");
  assert.equal(feed.length, 2);
  assert.equal(feed[0]?.id, "t3:environment:thread%3Aa%2Fb");
  assert.equal(feed[0]?.projectLabel, "Project");
  assert.equal(taskFeed(items, new Map(), "environment", "tasks").length, 1);
  assert.equal(threadLink("environment", "thread:a/b"), "t3code://threads/environment/thread%3Aa%2Fb");
});

test("T3 uses its automatic monogram palette and ignores icons without a known color", () => {
  const color = (project: Record<string, unknown>) => taskFeed([shell("task")],
    new Map([["project", project]]), "env", "tasks")[0]?.projectColor;
  assert.equal(color({ title: "Demo", projectIcon: null }), "#8e51ff");
  assert.equal(color({ title: "  ＤＥＭＯ  ", projectIcon: null }), "#8e51ff");
  assert.equal(color({ title: "Demo", projectIcon: null, faviconPath: "icon.png" }), undefined);
  assert.equal(color({ title: "Demo", projectIcon: { kind: "emoji", emoji: "🌊" } }), undefined);
  assert.equal(color({ title: "Demo", projectIcon: { kind: "lucide", name: "bot", color: "unknown" } }), undefined);
  assert.equal(color({ title: "Demo", projectIcon: { kind: "monogram", text: "D", color: "#123456" } }), undefined);
});

test("T3 settings round trip without writeback loops and Codex defaults remain unchanged", () => {
  const settings = normalizeTaskKeySettings({ backend: "t3" });
  assert.equal(settings.backend, "t3");
  assert.equal(taskKeySettingsNeedWriteback(settings), false);
  assert.equal(taskKeySettingsNeedWriteback(normalizeTaskKeySettings({})), false);
  assert.equal(normalizeTaskKeySettings({ backend: "unexpected" }).backend, undefined);
  assert.equal(normalizeModelKeySettings({ backend: "t3" }).backend, "t3");
});

test("T3 side chats cannot displace the four inbox threads and two working keys", () => {
  const inbox = [shell("done"), ...[1, 2, 3].map(id => shell(`read-${id}`, { lastVisitedAt: newer }))];
  const working = [shell("working-1", { status: "running" }), shell("working-2", { status: "running" })];
  const sideChats = ["completed", "running"].map(status => shell(`side-${status}`, {
    status, pinnedAt: newer, lineage: { relationshipToParent: "fork", sideChat: true },
  }));
  const hidden = [shell("settled", { settledOverride: "settled" }), shell("settled-at", { settledAt: newer })];
  for (const source of ["tasks", "pinned-projects"]) {
    const feed = taskFeed([...sideChats, ...working, ...hidden, ...inbox], new Map(), "env", source);
    assert.deepEqual(feed.map(item => item.title), ["done", "read-1", "read-2", "read-3", "working-1", "working-2"]);
  }
  assert.deepEqual([...inbox, ...working].map(threadStatus), ["done", "idle", "idle", "idle", "working", "working"]);
  const fork = shell("regular-fork", { lineage: { relationshipToParent: "fork", sideChat: false } });
  assert.equal(taskFeed([fork], new Map(), "env", "tasks").length, 1, "regular forks remain independent sidebar threads");
});

test("T3 inbox returns precede working threads regardless of old send and manual order", () => {
  const items = [
    shell("working-new", { status: "running", latestUserAuthoredMessageAt: newer, activeOrderKey: "a" }),
    shell("done-old", { latestRunCompletedAt: older, latestUserAuthoredMessageAt: newer, activeOrderKey: "b" }),
    shell("done-new", { latestUserAuthoredMessageAt: older, activeOrderKey: "z" }),
    shell("working-old", { status: "running", latestUserAuthoredMessageAt: older, latestRunStartedAt: newer }),
    shell("pinned", { pinnedAt: newer }),
  ];
  const titles = (source: string) => taskFeed(items, new Map(), "env", source).map(item => item.title);
  assert.deepEqual(titles("pinned-projects"), ["pinned", "done-new", "done-old", "working-new", "working-old"]);
  assert.deepEqual(titles("tasks"), ["done-new", "done-old", "working-new", "working-old"]);
});

test("T3 read inbox threads and requests remain above Working, with returns sorted by time", () => {
  const items = [
    shell("working", { status: "running" }),
    shell("read", { lastVisitedAt: newer }),
    shell("approval", { status: "running", latestRunCompletedAt: null, latestRunRequestedAt: older,
      pendingRuntimeRequest: { kind: "command" } }),
    shell("returned", { lastVisitedAt: newer, unsettledAt: "2026-10-28T14:00:00.000Z" }),
  ];
  assert.deepEqual(taskFeed(items, new Map(), "env", "tasks").map(item => item.title),
    ["returned", "read", "approval", "working"]);
});

test("model options are provider scoped and unsupported old options are dropped", () => {
  const models = modelsFromConfig(config);
  const model = models[0]!;
  assert.equal(model.instanceId, "codex-local");
  assert.deepEqual(modelOptions(model, [{ id: "serviceTier", value: "priority" }, { id: "other", value: true },
    { id: "reasoningEffort", value: "low" }], "high"), [{ id: "serviceTier", value: "priority" }, { id: "reasoningEffort", value: "high" }]);
});

test("pairing exchanges a bootstrap link without redirects and requests only orchestration scopes", async () => {
  const request = (async (url, init) => {
    if (String(url).endsWith("/.well-known/t3/environment")) return Response.json({ orchestrationProtocolVersion: 2 });
    assert.equal(url, "http://127.0.0.1:3773/oauth/token");
    assert.equal(init?.redirect, "error");
    const body = init?.body as URLSearchParams;
    assert.equal(body.get("subject_token"), "test-only");
    assert.equal(body.get("scope"), "orchestration:read orchestration:operate");
    return Response.json({ access_token: "session-only", token_type: "Bearer" });
  }) as typeof fetch;
  assert.deepEqual(await pairT3("http://127.0.0.1:3773/pair#token=test-only", request), { origin: "http://127.0.0.1:3773", token: "session-only" });
  assert.throws(() => serverOrigin("http://remote.example.com"));
  assert.throws(() => serverOrigin("https://user:password@example.com"));
  await assert.rejects(pairT3("http://127.0.0.1:3773/pair", request), /pairing link/);
});

test("desktop pairing links use the explicit local server and never the app origin", async () => {
  let calls = 0;
  const request = (async (url, init) => {
    if (String(url).endsWith("/.well-known/t3/environment")) return Response.json({ orchestrationProtocolVersion: 2 });
    calls++;
    assert.equal(url, "http://127.0.0.1:3774/oauth/token");
    assert.equal((init?.body as URLSearchParams).get("subject_token"), "test-only");
    return Response.json({ access_token: "session-only", token_type: "Bearer" });
  }) as typeof fetch;
  const link = "t3code://app/pair#token=test-only";
  await assert.rejects(pairT3(link, request), /server address/i);
  assert.equal(calls, 0);
  assert.deepEqual(await pairT3(link, request, "http://127.0.0.1:3774/"), {
    origin: "http://127.0.0.1:3774", token: "session-only",
  });
  await assert.rejects(pairT3(link, request, "http://remote.example.com"), /HTTPS/);
  await assert.rejects(pairT3("t3code://app/other#token=test-only", request, "http://127.0.0.1:3774"), /pairing link/i);
  assert.equal(calls, 1);
});

class Socket extends EventTarget {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  constructor() { super(); queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); }); }
  send(value: string) { this.sent.push(JSON.parse(value)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.dispatchEvent(new Event("close")); }
  receive(value: unknown) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) })); }
}
test("Effect RPC handles stream acknowledgements, unary success/failure and disconnect cleanup", async (t) => {
  let socket!: Socket;
  let disconnected = 0;
  const request = (async (url, init) => {
    assert.equal(record(init?.headers).Authorization, "Bearer private-test-session");
    if (String(url).includes("/api/orchestration/")) assert.equal(record(init?.headers)["x-t3-orchestration-protocol"], "2");
    return Response.json(String(url).endsWith("/rpc") ? { ticket: "short-ticket" }
      : { environmentId: "env", orchestrationProtocolVersion: 2, capabilities: { shellThreadFamilies: true } });
  }) as typeof fetch;
  const client = new T3Client({ origin: "http://127.0.0.1:3773", token: "private-test-session" }, () => { disconnected++; }, request, (url) => {
    assert.equal(new URL(url).searchParams.get("wsTicket"), "short-ticket");
    assert.equal(url.includes("private-test-session"), false);
    assert.equal(new URL(url).searchParams.get("orchestrationProtocol"), "2");
    socket = new Socket(); return socket as unknown as WebSocket;
  });
  t.after(() => client.close());
  await client.connect();
  assert.equal(client.shellThreadFamilies, true);
  await client.http("/api/orchestration/threads/test/bounded");
  const values: unknown[] = [];
  client.subscribe("orchestration.subscribeShell", {}, (value) => values.push(value));
  const subscription = socket.sent.at(-1)!;
  socket.receive({ _tag: "Chunk", requestId: subscription.id, values: [{ kind: "snapshot" }] });
  assert.equal(values.length, 1);
  assert.deepEqual(socket.sent.at(-1), { _tag: "Ack", requestId: subscription.id });
  const success = client.rpc("server.getConfig", {});
  socket.receive({ _tag: "Exit", requestId: socket.sent.at(-1)!.id, exit: { _tag: "Success", value: config } });
  assert.deepEqual(await success, config);
  const failure = client.rpc("orchestration.dispatchCommand", {});
  socket.receive({ _tag: "Exit", requestId: socket.sent.at(-1)!.id, exit: { _tag: "Failure", cause: [] } });
  await assert.rejects(failure, /rejected/);
  const pending = client.rpc("server.getConfig", {});
  socket.close();
  await assert.rejects(pending, /disconnected/);
  assert.equal(disconnected, 1);
});

test("current T3 links and copied codes select the backend before spending a credential", async () => {
  const origin = "http://127.0.0.1:3773";
  const code = "ABCDEFGH2345";
  const urls: string[] = [];
  const request: typeof fetch = async (target, init) => {
    urls.push(String(target));
    if (init?.method !== "POST") return Response.json({ orchestrationProtocolVersion: 2 });
    assert.equal((init.body as URLSearchParams).get("subject_token"), code);
    return Response.json({ access_token: "paired", token_type: "Bearer" });
  };
  const hosted = "https://app.t3.codes/pair?" + new URLSearchParams({ host: origin }) + "#token=" + code;
  const wrapped = "t3code-beta://pair?" + new URLSearchParams({ pairingUrl: hosted });
  for (const [link, address] of [[wrapped], [hosted], [code.toLowerCase(), origin]] as const) {
    await pairT3(link, request, address);
  }
  assert.deepEqual(urls, Array(3).fill([origin + "/.well-known/t3/environment", origin + "/oauth/token"]).flat());
  await assert.rejects(pairT3(code, request), /server address/);
  await assert.rejects(pairT3("t3code://pair?pairingUrl=file%3A%2F%2F%2Fprivate%23token%3Dtest", request), /HTTPS/);
  assert.equal(urls.length, 6);
});

test("renewable pairing binds HTTP to the access token and the socket upgrade to its one-time ticket", async t => {
  const origin = "http://127.0.0.1:3773";
  const signatures = new Set<string>();
  const check = (proof: string, method: string, url: string, token?: string) => {
    const [header, payload, signature] = proof.split(".") as [string, string, string];
    const { jwk } = JSON.parse(Buffer.from(header, "base64url").toString());
    assert.equal(jwk.d, undefined);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.htm, method);
    assert.equal(claims.htu, url);
    assert.equal(claims.ath, token && createHash("sha256").update(token).digest("base64url"));
    assert.ok(!signatures.has(claims.jti));
    signatures.add(claims.jti);
    assert.ok(verify("sha256", Buffer.from(header + "." + payload), {
      key: createPublicKey({ format: "jwk", key: jwk }), dsaEncoding: "ieee-p1363",
    }, Buffer.from(signature, "base64url")));
  };
  const request: typeof fetch = async (target, init) => {
    const url = String(target);
    const headers = new Headers(init?.headers);
    if (url.endsWith("/oauth/token")) {
      check(headers.get("dpop")!, "POST", url);
      return Response.json({ access_token: "access", token_type: "DPoP", expires_in: 3600 });
    }
    if (headers.has("authorization")) {
      assert.equal(headers.get("authorization"), "DPoP access");
      check(headers.get("dpop")!, init?.method ?? "GET", url, "access");
    }
    return Response.json(url.endsWith("/rpc") ? { ticket: "ticket" }
      : { environmentId: "env", orchestrationProtocolVersion: 2, capabilities: { accessTokenRenewal: true } });
  };
  const credentials = await pairT3(origin + "/pair#token=bootstrap", request);
  const client = new T3Client(credentials, () => {}, request, target => {
    const url = new URL(target);
    check(url.searchParams.get("dpop")!, "GET", origin + "/ws", "ticket");
    return new Socket() as unknown as WebSocket;
  });
  t.after(() => client.close());
  await client.connect();
  assert.equal(signatures.size, 4);
  const expired = { ...credentials, dpop: { ...credentials.dpop!, expiresAt: 0 } };
  const rejected = new T3Client(expired, () => {}, async (target, init) => {
    assert.equal(target, origin + "/oauth/token");
    assert.equal((init?.body as URLSearchParams).get("subject_token_type"), "urn:ietf:params:oauth:token-type:access_token");
    return new Response(null, { status: 401 });
  });
  await assert.rejects(rejected.connect(), T3PairingRequired);
});

const notifier: TaskNotifier = { notify() {}, async importCustomSound() { return false; }, async customSoundAvailable() { return false; } };
test("T3 project icon changes repaint the same task on the key and in the inspector", async t => {
  let receive!: (event: unknown) => void;
  let image = "";
  let preview = "";
  const runtime = new T3Runtime(async value => {
    const state = record(value);
    if (state.type === "fingertip-state") preview = String(state.preview);
  }, notifier, {
    async loadCredentials() { return { origin: "http://localhost", token: "test" }; },
    async readSidebarScope() { return null; },
    createClient: () => ({
      environmentId: "env", version: "", async connect() {}, close() {},
      async rpc() { return config; }, async http() { return {}; },
      subscribe(tag, _payload, listener) { if (tag === "orchestration.subscribeShell") receive = listener; },
    }),
  });
  t.after(() => runtime.shutdown());
  runtime.updateAppearance({ projectColorEnabled: true, projectColorOpacity: 100 });
  runtime.attachAction({ id: "key", async setImage(value) { image = value; }, async showAlert() {} },
    normalizeTaskKeySettings({ backend: "t3", taskSource: "tasks" }));
  runtime.propertyInspectorDidAppear("key");
  await new Promise(resolve => setImmediate(resolve));

  const project = { id: "project", title: "Demo", projectIcon: { kind: "monogram", text: "D", color: "orange" } };
  receive({ kind: "snapshot", snapshot: { threads: [shell("task", { lastVisitedAt: newer })], projects: [project] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(decodeURIComponent(image), /height="22" fill="#ff6900"/);
  assert.equal(preview, image);

  receive({ kind: "project.updated", project: { ...project, projectIcon: { kind: "lucide", name: "bot", color: "rose" } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(decodeURIComponent(image), /height="22" fill="#ff2056"/);
  assert.match(decodeURIComponent(image), /fill="#000000">Demo<\/text>/);
  assert.equal(preview, image);
});

test("T3 notifications distinguish marking unread from completed work", async (t) => {
  let receive!: (event: unknown) => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const notifications: string[] = [];
  let preview = "";
  const client: T3RuntimeClient = {
    environmentId: "env", version: "test", async connect() {}, close() {},
    subscribe(tag, _payload, listener) { if (tag === "orchestration.subscribeShell") { receive = listener; ready(); } },
    async rpc() { return config; }, async http() { return {}; },
  };
  const runtime = new T3Runtime(async value => {
    const state = record(value);
    if (state.type === "fingertip-state") preview = decodeURIComponent(String(state.preview).split(",")[1]!);
  }, { ...notifier, notify(value) { notifications.push(value.status); } }, {
    async loadCredentials() { return { origin: "http://localhost", token: "test" }; }, createClient() { return client; },
  });
  t.after(() => runtime.shutdown());
  runtime.updateAppearance({ doneNotification: "both", confirmationNotification: "both" });
  runtime.attachAction({ id: "task", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({ backend: "t3" }));
  runtime.propertyInspectorDidAppear("task");
  await started;
  const completed = shell("live");
  const read = { ...completed, lastVisitedAt: newer };
  const update = (item: typeof completed) => receive({ kind: "thread.updated", location: "active", thread: item });
  const scenarios = [
    { label: "manual unread", before: read,
      after: { ...read, lastVisitedAt: "2026-10-28T12:59:59.999Z" }, expected: [] },
    { label: "new completion without an observed running event", before: read,
      after: { ...read, latestRunCompletedAt: "2026-10-28T14:00:00.000Z" }, expected: ["done"] },
    { label: "running completion", before: { ...completed, status: "running", latestRunCompletedAt: null },
      after: completed, expected: ["done"] },
    { label: "background work finished without a new completion timestamp",
      before: { ...completed, pendingBackgroundTasks: [{ kind: "subagent" }] }, after: completed, expected: ["done"] },
    { label: "approval request", before: read,
      after: { ...read, pendingRuntimeRequest: { kind: "command" } }, expected: ["confirmation"] },
  ];
  for (const scenario of scenarios) {
    notifications.length = 0;
    receive({ kind: "snapshot", snapshot: { threads: [scenario.before], projects: [] } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(notifications, [], "snapshot must stay silent");
    update(scenario.after);
    assert.deepEqual(notifications, scenario.expected, scenario.label);
    if (scenario.label === "manual unread") assert.match(preview, /Task 1: live, done/);
    update(scenario.after);
    assert.deepEqual(notifications, scenario.expected, "duplicate update must stay silent");
  }
});

test("T3 completion moves the green task from key 2 to key 1 on the live event", async (t) => {
  let receive!: (event: unknown) => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const previews = new Map<string, string>();
  const client: T3RuntimeClient = {
    environmentId: "env", version: "test", async connect() {}, close() {},
    subscribe(tag, _payload, listener) { if (tag === "orchestration.subscribeShell") { receive = listener; ready(); } },
    async rpc() { return config; }, async http() { return {}; },
  };
  const runtime = new T3Runtime(async value => {
    const state = record(value);
    if (state.type === "fingertip-state") {
      const preview = String(state.preview);
      previews.set(String(state.actionId), decodeURIComponent(preview.slice(preview.indexOf(",") + 1)));
    }
  }, notifier, { async loadCredentials() { return { origin: "http://localhost", token: "test" }; }, createClient() { return client; } });
  t.after(() => runtime.shutdown());
  for (const taskPosition of [1, 2]) {
    const id = String(taskPosition);
    runtime.attachAction({ id, async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({ backend: "t3", taskPosition }));
    runtime.propertyInspectorDidAppear(id);
  }
  await started;
  const working = shell("Recent", { status: "running", latestRunCompletedAt: null, latestUserAuthoredMessageAt: newer });
  const finishing = shell("Finishing", { status: "running", latestRunCompletedAt: null, latestUserAuthoredMessageAt: older });
  receive({ kind: "snapshot", snapshot: { threads: [working, finishing], projects: [] } });
  assert.match(previews.get("1")!, /Recent/);
  assert.match(previews.get("2")!, /Finishing/);
  const completed = { ...finishing, status: "completed", latestRunCompletedAt: newer };
  receive({ kind: "thread.updated", location: "active", thread: completed });
  for (const moveActiveUnreadThreadsToTop of [false, true]) {
    runtime.updateAppearance({ moveActiveUnreadThreadsToTop });
    assert.match(previews.get("1")!, /Finishing/);
    assert.match(previews.get("1")!, /Task 1: Finishing, done/);
    assert.match(previews.get("1")!, /#9bf396/);
    assert.match(previews.get("2")!, /Recent/);
    assert.match(previews.get("2")!, /#9cd5fe/);
  }
  receive({ kind: "thread.updated", location: "active", thread: { ...completed, lastVisitedAt: newer } });
  assert.match(previews.get("1")!, /Recent/, "prioritization keeps running work ahead of the read inbox task");
  runtime.updateAppearance({ moveActiveUnreadThreadsToTop: false });
  assert.match(previews.get("1")!, /Recent/, "T3 prioritization is independent of the Codex preference");
  receive({ kind: "thread.updated", location: "active", thread: { ...completed, settledOverride: "settled" } });
  assert.match(previews.get("1")!, /Recent/);
  assert.match(previews.get("2")!, /No Task/);
});

test("model key captures lastVisitedAt target, preserves options and requires server readback", async (t) => {
  const streams = new Map<string, (value: unknown) => void>();
  const commands: Record<string, unknown>[] = [];
  let confirmed: unknown = selection;
  let ready!: () => void;
  const started = new Promise<void>((resolve) => { ready = resolve; });
  const client: T3RuntimeClient = {
    environmentId: "env", version: "test", async connect() {}, close() {},
    subscribe(tag, _payload, receive) {
      streams.set(tag, receive);
      if (tag === "orchestration.subscribeShell") receive({ kind: "snapshot", snapshot: { projects: [], threads: [
        shell("first", { modelSelection: selection }), shell("last-visited", { lastVisitedAt: newer, modelSelection: selection }),
      ] } });
    },
    async rpc(tag, payload) {
      if (tag === "server.getConfig") return config;
      commands.push(record(payload)); return {};
    },
    async http() { return { projection: { thread: { modelSelection: confirmed } } }; },
  };
  const runtime = new T3Runtime(async (value) => {
    const payload = record(value);
    if (payload.type === "fingertip-model-state" && Array.isArray(payload.models) && payload.models.length && payload.activeThreadId) ready();
  }, notifier, { async loadCredentials() { return { origin: "http://localhost", token: "test" }; }, createClient() { return client; } });
  t.after(() => { runtime.detachModelKeyAction("key"); runtime.shutdown(); });
  const settings = normalizeModelKeySettings({ backend: "t3", model: JSON.stringify(["codex-local", "model-a"]), effort: "high" });
  runtime.attachModelKeyAction({ id: "key", async setImage() {}, async showAlert() {} }, settings);
  runtime.modelPropertyInspectorDidAppear("key");
  await started;
  assert.equal(await runtime.pressModelKey("key"), false, "command acknowledgement alone is not success");
  assert.equal(commands[0]?.threadId, "last-visited");
  confirmed = { ...selection, options: [{ id: "reasoningEffort", value: "high" }] };
  assert.equal(await runtime.pressModelKey("key"), true);
  streams.get("orchestration.subscribeShell")!({ kind: "thread.updated", location: "active", thread: shell("first", { lastVisitedAt: "2026-10-28T14:00:00.000Z", modelSelection: selection }) });
  await runtime.pressModelKey("key");
  assert.equal(commands.at(-1)?.threadId, "first");
  runtime.shutdown();
  assert.equal(await runtime.pressModelKey("key"), false);
});

test("repository enrichment preserves running threads, projects and later status transitions", async (t) => {
  let receive!: (event: unknown) => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  let preview = "";
  const client: T3RuntimeClient = {
    environmentId: "env", version: "test", async connect() {}, close() {},
    subscribe(tag, _payload, listener) { if (tag === "orchestration.subscribeShell") { receive = listener; ready(); } },
    async rpc() { return config; }, async http() { return {}; },
  };
  const runtime = new T3Runtime(async value => {
    const state = record(value);
    if (state.type === "fingertip-state") preview = String(state.preview);
  }, notifier, { async loadCredentials() { return { origin: "http://localhost", token: "test" }; }, createClient() { return client; } });
  t.after(() => runtime.shutdown());
  runtime.attachAction({ id: "task", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({ backend: "t3" }));
  runtime.propertyInspectorDidAppear("task");
  await started;
  const working = shell("live", { status: "running", latestRunCompletedAt: null });
  receive({ kind: "snapshot", snapshot: { threads: [working], projects: [{ id: "project", title: "Fingertip" }] } });
  const blue = preview;
  assert.match(decodeURIComponent(blue.slice(blue.indexOf(",") + 1)), /#9cd5fe/);
  for (const status of ["queued", "waiting"]) {
    receive({ kind: "thread.updated", location: "active", thread: { ...working, status, goal: { status: "active" } } });
    assert.match(decodeURIComponent(preview.slice(preview.indexOf(",") + 1)), /#9cd5fe/,
      `${status} during an active goal must keep the blue working render`);
  }
  receive({ kind: "thread.updated", location: "active", thread: { ...working, status: "completed",
    pendingBackgroundTasks: [{ taskId: "watch", kind: "monitor", awaited: true }] } });
  assert.match(decodeURIComponent(preview.slice(preview.indexOf(",") + 1)), /#9cd5fe/,
    "waiting on background work must keep the blue working render");
  receive({ kind: "thread.updated", location: "active", thread: working });
  receive({ kind: "snapshot", resolvedRepositoryIdentityRoots: [], snapshot: { threads: [], projects: [] } });
  assert.equal(preview, blue, "an enrichment snapshot cannot empty the thread list");
  receive({ kind: "snapshot", resolvedRepositoryIdentityRoots: ["/project"], snapshot: { threads: [], projects: [{ id: "other", title: "Other" }] } });
  receive({ kind: "thread.updated", location: "active", thread: { ...working, status: "completed", lastVisitedAt: newer } });
  const idle = decodeURIComponent(preview.slice(preview.indexOf(",") + 1));
  assert.match(idle, /Fingertip/);
  assert.notEqual(preview, blue);
  receive({ kind: "thread.updated", location: "active", thread: working });
  assert.equal(preview, blue, "a new running event must restore the blue working render");
  receive({ kind: "snapshot", snapshot: { threads: [], projects: [] } });
  assert.match(decodeURIComponent(preview.slice(preview.indexOf(",") + 1)), /No Task/);
});


test("T3 prioritization exposes running threads beyond seven keys while preserving pins and unread returns", () => {
  const items = [shell("pin-1", { pinnedAt: newer, lastVisitedAt: newer }),
    shell("pin-2", { pinnedAt: newer, lastVisitedAt: newer }),
    shell("unread"),
    ...Array.from({ length: 8 }, (_, i) => shell(`read-${i}`, { lastVisitedAt: newer })),
    shell("running", { status: "running" }),
    shell("goal", { status: "waiting", goal: { status: "active" } })];
  for (const taskSource of ["tasks", "pinned-projects"]) {
    const feed = taskFeed(items, new Map(), "env", taskSource);
    const context = { catalogState: "fresh" as const, desktopState: "online" as const,
      liveByTaskId: new Map(items.map(item => [`t3:env:${item.id}`, { freshness: "fresh" as const, status: threadStatus(item) }])) };
    const titles = (enabled: boolean) => feed.map((_, i) => taskAtPositionForKey(feed,
      normalizeTaskKeySettings({ backend: "t3", taskSource, taskPosition: i + 1, moveActiveUnreadThreadsToTop: enabled }), context)?.title);
    const pins = taskSource === "tasks" ? [] : ["pin-1", "pin-2"];
    assert.deepEqual(titles(false), titles(true), "T3 always prioritizes active and unread threads");
    assert.deepEqual(titles(true), [...pins, "unread", "goal", "running", ...Array.from({ length: 8 }, (_, i) => `read-${i}`)]);
  }
});

test("T3 drops subagents at intake but keeps settled threads and regular forks", async t => {
  for (const supported of [false, true]) {
    let receive!: (event: unknown) => void;
    let subscription: unknown;
    let active: unknown;
    let previews = 0;
    let preview = "";
    const runtime = new T3Runtime(async value => {
      const state = record(value);
      if (state.type === "fingertip-model-state") active = state.activeThreadId;
      if (state.type === "fingertip-state") {
        previews++;
        preview = decodeURIComponent(String(state.preview));
      }
    }, notifier, {
      async loadCredentials() { return { origin: "http://localhost", token: "test" }; },
      async readSidebarScope() { return null; },
      createClient: () => ({
        environmentId: "env", version: "", shellThreadFamilies: supported, async connect() {}, close() {},
        async rpc() { return config; }, async http() { return {}; },
        subscribe(tag, options, listener) {
          if (tag === "orchestration.subscribeShell") { subscription = options; receive = listener; }
        },
      }),
    });
    t.after(() => runtime.shutdown());
    runtime.attachAction({ id: "task", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({ backend: "t3" }));
    runtime.propertyInspectorDidAppear("task");
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(subscription, supported ? { omitIdleSubagents: true } : {});
    const child = shell("child", { status: "running", lineage: { relationshipToParent: "subagent" } });
    const settled = shell("settled", { settledAt: newer, lastVisitedAt: newer });
    const fork = shell("fork", { lineage: { relationshipToParent: "fork" } });
    let childReads = 0;
    let visitedReads = 0;
    Object.defineProperty(child, "id", { get() { childReads++; return "child"; } });
    Object.defineProperty(settled, "lastVisitedAt", { get() { visitedReads++; return newer; } });
    receive({ kind: "snapshot", snapshot: { threads: [child, settled, fork], projects: [] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.match(preview, /Task 1: fork, done/);
    assert.equal(visitedReads, 0, "task-only layouts need no Fast Mode lookup");
    const before = previews;
    receive({ kind: "thread.updated", location: "active", thread: child });
    receive({ kind: "thread.removed", threadId: "child" });
    assert.equal(previews, before, "ignored child events never trigger a render");
    receive({ kind: "thread.updated", location: "active", thread: child });
    childReads = 0;
    runtime.attachModelKeyAction({ id: "model", async setImage() {}, async showAlert() {} },
      normalizeModelKeySettings({ backend: "t3" }));
    runtime.modelPropertyInspectorDidAppear("model");
    assert.equal(active, "settled", "the most recently visited regular thread remains selectable");
    assert.equal(childReads, 0, "no retained subagent in subsequent projections");
    receive({ kind: "thread.updated", location: "active", thread: { ...child, id: "fork" } });
    assert.match(preview, /No Task/, "reclassified children evict a previously visible row");
    receive({ kind: "thread.updated", location: "active", thread: shell("settled") });
    assert.match(preview, /Task 1: settled, done/);
    runtime.shutdown();
  }
});

test("T3 projects a large settled history once per render across keys and inspectors", async (t) => {
  let receive!: (event: unknown) => void;
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const previews = new Map<string, string>();
  const client: T3RuntimeClient = {
    environmentId: "env", version: "test", async connect() {}, close() {},
    subscribe(tag, _payload, listener) { if (tag === "orchestration.subscribeShell") { receive = listener; ready(); } },
    async rpc() { return config; }, async http() { return {}; },
  };
  const runtime = new T3Runtime(async value => {
    const state = record(value);
    if (state.type === "fingertip-state") previews.set(String(state.actionId), decodeURIComponent(String(state.preview)));
  }, notifier, { async loadCredentials() { return { origin: "http://localhost", token: "test" }; }, createClient() { return client; } });
  t.after(() => runtime.shutdown());
  for (let position = 1; position <= 32; position++) {
    const id = String(position);
    runtime.attachAction({ id, async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({
      backend: "t3", taskPosition: position <= 16 ? position : position - 16,
      taskSource: position <= 16 ? "pinned-projects" : "tasks",
    }));
    runtime.propertyInspectorDidAppear(id);
  }
  await started;
  // Let the independent model-catalog refresh finish before counting renders.
  await new Promise(resolve => setImmediate(resolve));
  let historyReads = 0;
  let activeReads = 0;
  const history = Array.from({ length: 10_000 }, (_, i) => shell(`settled-${i}`, {
    settledAt: newer, settledOverride: "settled",
  }));
  Object.defineProperty(history[0], "goal", { get() { historyReads++; return null; } });
  const pin = shell("Pinned", { pinnedAt: newer });
  const live = shell("Running", { status: "running" });
  Object.defineProperty(pin, "goal", { get() { activeReads++; return null; } });
  receive({ kind: "snapshot", snapshot: { threads: [...history, pin, live], projects: [] } });
  assert.equal(historyReads, 0, "settled goal state is never projected");
  assert.equal(activeReads, 1, "32 keys and their inspectors share one projection");
  assert.match(previews.get("1")!, /Task 1: Pinned/);
  assert.match(previews.get("2")!, /Task 2: Running, working/);
  assert.match(previews.get("17")!, /Task 1: Running, working/);
  receive({ kind: "thread.updated", location: "active", thread: { ...live, status: "completed" } });
  assert.equal(historyReads, 0);
  assert.equal(activeReads, 2, "a live update invalidates the projection once");
  assert.match(previews.get("17")!, /Task 1: Running, done/);
  receive({ kind: "thread.updated", location: "active", thread: { ...live, settledOverride: "settled" } });
  assert.match(previews.get("17")!, /No Task/);
});

test("revoked sessions open pairing and wait for an explicit retry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let attempts = 0;
  let state: Record<string, unknown> = {};
  const runtime = new T3Runtime(async payload => {
    if (record(payload).type === "fingertip-t3-state") state = record(payload);
  }, notifier, {
    async loadCredentials() { return { origin: "http://localhost", token: "revoked" }; },
    createClient: () => ({ environmentId: "", version: "", async connect() { attempts++; throw new T3PairingRequired(); },
      close() {}, subscribe() {}, async rpc() {}, async http() {} }),
  });
  t.after(() => runtime.shutdown());
  runtime.attachAction({ id: "key", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings({ backend: "t3" }));
  runtime.propertyInspectorDidAppear("key");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.needsPairing, true);
  t.mock.timers.tick(30_000);
  runtime.propertyInspectorDidAppear("key");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  runtime.retryNow();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
});

test("changing the desktop project filter renumbers keys during a live connection", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const selected = { keys: ["env:/visible"], mode: "separate", overrides: {} };
  let scope: typeof selected | null = selected;
  let connections = 0;
  const images = new Map<string, string>();
  const runtime = new T3Runtime(async () => {}, notifier, {
    async loadCredentials() { return { origin: "http://localhost", token: "test" }; },
    async readSidebarScope() { return scope; },
    createClient: () => ({ environmentId: "env", version: "", async connect() { connections++; }, close() {},
      subscribe(tag, _payload, receive) {
        if (tag === "orchestration.subscribeShell") receive({ kind: "snapshot", snapshot: {
          projects: [{ id: "show", workspaceRoot: "/visible" }, { id: "hide", workspaceRoot: "/hidden" }],
          threads: [shell("Krönner", { projectId: "hide", pinnedAt: newer }), shell("Visible", { projectId: "show" })],
        } });
      }, async http() {}, async rpc() { return config; } }),
  });
  t.after(() => runtime.shutdown());
  for (const pos of [1, 2]) {
    const id = String(pos);
    runtime.attachAction({ id, async setImage(image) { images.set(id, decodeURIComponent(image)); }, async showAlert() {} },
      normalizeTaskKeySettings({ backend: "t3", taskPosition: pos }));
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.match(images.get("1")!, /Task 1: Visible/);
  assert.match(images.get("2")!, /No Task/);
  scope = null;
  t.mock.timers.tick(3_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(images.get("1")!, /Task 1: Krönner/);
  assert.match(images.get("2")!, /Task 2: Visible/);
  scope = selected;
  t.mock.timers.tick(3_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(images.get("1")!, /Task 1: Visible/);
  assert.match(images.get("2")!, /No Task/);
  assert.equal(connections, 1);
});
