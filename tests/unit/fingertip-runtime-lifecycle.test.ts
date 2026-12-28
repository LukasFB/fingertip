import assert from "node:assert/strict";
import test from "node:test";

import type {
  ChatGptBundleResolver,
  ResolvedChatGptBundle,
} from "../../src/chatgpt/chatgpt-bundle-resolver.ts";
import type { ChatGptNavigationPort } from "../../src/chatgpt/chatgpt-navigation-port.ts";
import type {
  ChatGptDesktopIpcAdapter,
} from "../../src/desktop-ipc/chatgpt-desktop-ipc-adapter.ts";
import {
  computeRetryDelayMs,
  FingertipRuntime,
  KEY_DOUBLE_TAP_WINDOW_MS,
  KEY_HOLD_THRESHOLD_MS,
  TASK_HIGHLIGHT_DURATION_MS,
  UNREAD_NAVIGATION_TIMEOUT_MS,
  type CatalogClientLifecyclePort,
} from "../../src/runtime/fingertip-runtime.ts";
import { projectWorkspaceMetadata } from "../../src/catalog/project-label-resolver.ts";
import { normalizeTaskKeySettings } from "../../src/settings/task-key-settings.ts";

test("IPC and catalog reconnect backoff is 1/2/5/10 seconds with bounded jitter", () => {
  assert.deepEqual(Array.from({ length: 6 }, (_, attempt) => computeRetryDelayMs(attempt, () => 0.5)), [
    1_000, 2_000, 5_000, 10_000, 10_000, 10_000,
  ]);
  assert.equal(computeRetryDelayMs(0, () => 0), 900);
  assert.equal(computeRetryDelayMs(0, () => 1), 1_100);
});

test("IPC reconnects use short bounded backoff without duplicate timers", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  let starts = 0;
  const healthListeners = new Set<(state: "connecting" | "online" | "offline" | "incompatible") => void>();
  const runtime = new FingertipRuntime({
    desktopIpc: {
      onHealth(listener: (state: "connecting" | "online" | "offline" | "incompatible") => void) {
        healthListeners.add(listener);
        return () => healthListeners.delete(listener);
      },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      start() { starts += 1; return Promise.reject(new Error("socket unavailable")); },
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    propertyInspector: { async send() {} },
    random: () => 0.5,
    setTimer,
    clearTimer,
  });

  runtime.attachAction({ id: "one", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings(undefined));
  await Promise.resolve();
  assert.equal(starts, 1);
  const retry = timers.find((timer) => timer.delay === 1_000 && !timer.cleared);
  assert.ok(retry);
  for (const listener of healthListeners) listener("offline");
  assert.equal(timers.filter((timer) => timer.delay === 1_000 && !timer.cleared).length, 1);

  retry.callback();
  await Promise.resolve();
  assert.equal(starts, 2);
  assert.ok(timers.some((timer) => timer.delay === 2_000 && !timer.cleared));
  runtime.shutdown();
});

test("an IPC recovery cancels a pending retry and resets its backoff", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const healthListeners = new Set<(state: "connecting" | "online" | "offline" | "incompatible") => void>();
  const runtime = new FingertipRuntime({
    desktopIpc: {
      onHealth(listener: (state: "connecting" | "online" | "offline" | "incompatible") => void) {
        healthListeners.add(listener);
        return () => healthListeners.delete(listener);
      },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      start() { return Promise.reject(new Error("socket unavailable")); },
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    propertyInspector: { async send() {} },
    random: () => 0.5,
    setTimer,
    clearTimer,
  });

  runtime.attachAction({ id: "one", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings(undefined));
  await Promise.resolve();
  const pendingRetry = timers.find((timer) => timer.delay === 1_000 && !timer.cleared);
  assert.ok(pendingRetry);

  for (const listener of healthListeners) listener("online");
  assert.equal(pendingRetry.cleared, true);

  for (const listener of healthListeners) listener("offline");
  assert.ok(timers.findLast((timer) => timer.delay === 1_000 && !timer.cleared));
  runtime.shutdown();
});

test("routine desktop IPC reconnects retain the online key image while a real outage still warns", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const healthListeners = new Set<(state: "connecting" | "online" | "offline" | "incompatible") => void>();
  const desktopIpc = {
    onHealth(listener: (state: "connecting" | "online" | "offline" | "incompatible") => void) {
      healthListeners.add(listener);
      return () => healthListeners.delete(listener);
    },
    onTaskRecord() { return () => undefined; },
    onCatalogHint() { return () => undefined; },
    async start() {},
    stop() {},
  } as unknown as ChatGptDesktopIpcAdapter;
  const runtime = new FingertipRuntime({
    desktopIpc,
    bundleResolver: { resolve: () => new Promise<never>(() => undefined) } as unknown as ChatGptBundleResolver,
    propertyInspector: { async send() {} },
    setTimer,
    clearTimer,
  });
  runtime.propertyInspectorDidAppear("task");

  for (const listener of healthListeners) listener("online");
  for (const listener of healthListeners) listener("offline");
  const firstWarning = timers.find((timer) => timer.delay === 10_000 && !timer.cleared);
  assert.ok(firstWarning);
  for (const listener of healthListeners) listener("online");
  assert.equal(firstWarning.cleared, true);

  for (const listener of healthListeners) listener("offline");
  const lastingWarning = timers.findLast((timer) => timer.delay === 10_000 && !timer.cleared);
  assert.ok(lastingWarning);
  lastingWarning.callback();
  await Promise.resolve();
  runtime.shutdown();
});

test("shared services start once, PI counts as a consumer, grace cancels, and final shutdown disposes", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const index = Number(timer) - 1;
    const entry = timers[index];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  let bundleStarts = 0;
  const bundleResolver = {
    resolve() {
      bundleStarts += 1;
      return new Promise<never>(() => undefined);
    },
  } as unknown as ChatGptBundleResolver;
  let ipcStarts = 0;
  let ipcStops = 0;
  const desktopIpc = {
    state: "offline",
    onHealth() { return () => undefined; },
    onTaskRecord() { return () => undefined; },
    onCatalogHint() { return () => undefined; },
    setCatalogTaskIds() {},
    setCompatibilityFingerprint() {},
    clearCompatibilityLatch() {},
    start() { ipcStarts += 1; return new Promise<void>(() => undefined); },
    stop() { ipcStops += 1; },
  } as unknown as ChatGptDesktopIpcAdapter;
  const runtime = new FingertipRuntime({
    bundleResolver,
    desktopIpc,
    navigation: { async openTask() { return true; } } as unknown as ChatGptNavigationPort,
    propertyInspector: { async send() {} },
    setTimer,
    clearTimer,
    now: () => 1_000,
  });
  const images: string[] = [];
  const action = (id: string) => ({ id, async setImage(image: string) { images.push(image); }, async showAlert() {} });
  const settings = normalizeTaskKeySettings(undefined);

  runtime.attachAction(action("one"), settings);
  runtime.attachAction(action("two"), settings);
  assert.equal(bundleStarts, 1);
  assert.equal(ipcStarts, 1);

  runtime.propertyInspectorDidAppear("one");
  runtime.detachAction("one");
  runtime.detachAction("two");
  assert.equal(timers.some((timer) => timer.delay === 30_000 && !timer.cleared), false);

  runtime.propertyInspectorDidDisappear("one");
  const firstGrace = timers.find((timer) => timer.delay === 30_000 && !timer.cleared);
  assert.ok(firstGrace);
  runtime.attachAction(action("three"), settings);
  assert.equal(firstGrace.cleared, true);
  assert.equal(bundleStarts, 1);
  assert.equal(ipcStarts, 1);

  runtime.detachAction("three");
  const finalGrace = timers.findLast((timer) => timer.delay === 30_000 && !timer.cleared);
  assert.ok(finalGrace);
  finalGrace.callback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ipcStops, 1);

  images.length = 0;
  runtime.attachAction(action("four"), settings);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(bundleStarts, 2);
  assert.equal(ipcStarts, 2);
  assert.equal(decodeURIComponent(images.at(-1) ?? "").includes("Loading…"), true);
  runtime.shutdown();
});

test("visible Task Change footers are read from their own App Server thread", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const taskId = "00000000-0000-4000-8000-000000000001";
  const threadReads: string[] = [];
  const unreadTaskIds: string[] = [];
  const navigatedTaskIds: string[] = [];
  let newChatRequests = 0;
  const inactiveWaits: Array<{ taskId: string; timeoutMs: number }> = [];
  const images: string[] = [];
  const runtime = new FingertipRuntime({
    bundleResolver: {
      async resolve() {
        return {
          bundlePath: "/validated/ChatGPT.app",
          binaryPath: "/validated/codex",
          appVersion: "1",
          appBuild: "2",
          codexVersion: "codex 3",
          fingerprint: "bundle-a",
        };
      },
    } as ChatGptBundleResolver,
    desktopIpc: {
      state: "offline",
      activeTaskId: taskId,
      onHealth() { return () => undefined; },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      setCatalogTaskIds() {},
      setCompatibilityFingerprint() {},
      clearCompatibilityLatch() {},
      markTaskUnread(id: string) { unreadTaskIds.push(id); return true; },
      async waitUntilTaskInactive(id: string, timeoutMs: number) {
        inactiveWaits.push({ taskId: id, timeoutMs });
        return true;
      },
      selectActiveTask() {},
      async start() {},
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    catalogClientFactory: () => ({
      async start() {},
      async stop() {},
      async listThreads() {
        return {
          data: [{
            id: taskId,
            name: "Task-owned changes",
            cwd: "/work/project",
            createdAt: 1,
            updatedAt: 1,
            recencyAt: 1,
            ephemeral: false,
            parentThreadId: null,
          }],
          nextCursor: null,
        };
      },
      async readThread(input: { readonly threadId: string }) {
        threadReads.push(input.threadId);
        return {
          thread: {
            turns: [{
              items: [{
                type: "fileChange",
                changes: [{ path: "src/owned.ts", diff: "@@ -0,0 +1 @@\n+owned\n" }],
              }],
            }],
          },
        };
      },
    }),
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({}),
    navigation: {
      async openTask(id: string) { navigatedTaskIds.push(id); return true; },
      async openNewChat() { newChatRequests += 1; return true; },
    } as unknown as ChatGptNavigationPort,
    propertyInspector: { async send() {} },
    setTimer,
    clearTimer,
  });

  runtime.updateAppearance({ showGitDiffStats: true });
  runtime.attachAction(
    { id: "one", async setImage(image: string) { images.push(image); }, async showAlert() {} },
    normalizeTaskKeySettings({ taskSource: "tasks" }),
  );
  for (let iteration = 0; iteration < 5; iteration += 1) await new Promise((resolve) => setImmediate(resolve));
  const taskChangeRefresh = timers.find((timer) => timer.delay === 0 && !timer.cleared);
  assert.ok(taskChangeRefresh);
  taskChangeRefresh.callback();
  for (let iteration = 0; iteration < 5; iteration += 1) await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(threadReads, [taskId]);

  runtime.keyDown("one");
  const tapTimer = timers.findLast((timer) => timer.delay === KEY_HOLD_THRESHOLD_MS && !timer.cleared);
  assert.ok(tapTimer);
  await runtime.keyUp("one");
  assert.equal(tapTimer.cleared, true);
  assert.deepEqual(navigatedTaskIds, []);
  const singleTapTimer = timers.findLast((timer) =>
    timer.delay === KEY_DOUBLE_TAP_WINDOW_MS && !timer.cleared);
  assert.ok(singleTapTimer);
  singleTapTimer.callback();
  await Promise.resolve();
  assert.deepEqual(navigatedTaskIds, [taskId]);
  assert.deepEqual(unreadTaskIds, []);

  runtime.keyDown("one");
  await runtime.keyUp("one");
  const doubleTapWindow = timers.findLast((timer) =>
    timer.delay === KEY_DOUBLE_TAP_WINDOW_MS && !timer.cleared);
  assert.ok(doubleTapWindow);
  runtime.keyDown("one");
  assert.equal(doubleTapWindow.cleared, true);
  await runtime.keyUp("one");
  assert.deepEqual(navigatedTaskIds, [taskId]);
  assert.deepEqual(unreadTaskIds, []);
  const highlightExpiry = timers.findLast((timer) =>
    timer.delay === TASK_HIGHLIGHT_DURATION_MS && !timer.cleared);
  assert.ok(highlightExpiry);
  for (let iteration = 0; iteration < 3; iteration += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(decodeURIComponent(images.at(-1) ?? "").includes('data-highlighted="true"'), true);

  runtime.keyDown("one");
  await runtime.keyUp("one");
  runtime.keyDown("one");
  await runtime.keyUp("one");
  assert.equal(highlightExpiry.cleared, true);
  for (let iteration = 0; iteration < 3; iteration += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(decodeURIComponent(images.at(-1) ?? "").includes('data-highlighted="true"'), false);

  runtime.keyDown("one");
  const holdTimer = timers.findLast((timer) => timer.delay === KEY_HOLD_THRESHOLD_MS && !timer.cleared);
  assert.ok(holdTimer);
  holdTimer.callback();
  await Promise.resolve();
  await runtime.keyUp("one");
  await Promise.resolve();
  assert.equal(newChatRequests, 1);
  assert.deepEqual(inactiveWaits, [{ taskId, timeoutMs: UNREAD_NAVIGATION_TIMEOUT_MS }]);
  assert.deepEqual(navigatedTaskIds, [taskId]);
  assert.deepEqual(unreadTaskIds, [taskId]);
  runtime.shutdown();
});

test("ongoing Goals are queried for every visible key when the shared Goal badge is enabled", async () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const taskId = "00000000-0000-4000-8000-000000000001";
  const goalReads: string[] = [];
  const images: string[] = [];
  const runtime = new FingertipRuntime({
    bundleResolver: {
      async resolve() {
        return {
          bundlePath: "/validated/ChatGPT.app",
          binaryPath: "/validated/codex",
          appVersion: "1",
          appBuild: "2",
          codexVersion: "codex 3",
          fingerprint: "bundle-a",
        };
      },
    } as ChatGptBundleResolver,
    desktopIpc: {
      state: "offline",
      onHealth() { return () => undefined; },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      setCatalogTaskIds() {},
      setCompatibilityFingerprint() {},
      clearCompatibilityLatch() {},
      async start() {},
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    catalogClientFactory: () => ({
      async start() {},
      async stop() {},
      async listThreads() {
        return {
          data: [{
            id: taskId,
            name: "Goal Task",
            cwd: "/work/project",
            createdAt: 1,
            updatedAt: 1,
            recencyAt: 1,
            ephemeral: false,
            parentThreadId: null,
          }],
          nextCursor: null,
        };
      },
      async readThreadGoal(input: { readonly threadId: string }) {
        goalReads.push(input.threadId);
        return { goal: { status: "usageLimited", objective: "must-not-cross" } };
      },
    }),
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({}),
    navigation: { async openTask() { return true; } } as unknown as ChatGptNavigationPort,
    propertyInspector: { async send() {} },
    setTimer,
    clearTimer,
  });

  runtime.updateAppearance({ showGoalBadge: true });

  runtime.attachAction(
    { id: "hidden", async setImage() {}, async showAlert() {} },
    normalizeTaskKeySettings({ taskSource: "tasks" }),
  );
  runtime.attachAction(
    { id: "visible", async setImage(image: string) { images.push(image); }, async showAlert() {} },
    normalizeTaskKeySettings({ taskSource: "tasks" }),
  );
  for (let iteration = 0; iteration < 8; iteration += 1) await new Promise((resolve) => setImmediate(resolve));

  const svg = decodeURIComponent(images.at(-1) ?? "");
  assert.deepEqual(goalReads, [taskId]);
  assert.equal(svg.includes('data-badge="goal"'), true);
  assert.equal(svg.includes("must-not-cross"), false);
  runtime.shutdown();
});

test("global-state changes request an immediate catalog refresh and the watcher is disposed", () => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const metadataWatcher: { notify: (() => void) | null } = { notify: null };
  let watcherStops = 0;
  const runtime = new FingertipRuntime({
    bundleResolver: {
      resolve() { return new Promise<never>(() => undefined); },
    } as unknown as ChatGptBundleResolver,
    desktopIpc: {
      state: "offline",
      onHealth() { return () => undefined; },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      setCatalogTaskIds() {},
      setCompatibilityFingerprint() {},
      clearCompatibilityLatch() {},
      start() { return new Promise<void>(() => undefined); },
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    watchWorkspaceMetadata(onChange) {
      metadataWatcher.notify = onChange;
      return () => { watcherStops += 1; };
    },
    navigation: { async openTask() { return true; } } as unknown as ChatGptNavigationPort,
    propertyInspector: { async send() {} },
    setTimer,
    clearTimer,
  });

  runtime.attachAction(
    { id: "one", async setImage() {}, async showAlert() {} },
    normalizeTaskKeySettings(undefined),
  );
  assert.ok(metadataWatcher.notify);
  metadataWatcher.notify();
  assert.equal(timers.findLast((timer) => !timer.cleared)?.delay, 100);

  runtime.shutdown();
  assert.equal(watcherStops, 1);
});

test("three identical catalog schema failures expose an incompatible diagnosis", { timeout: 2_000 }, async (t) => {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  const setTimer = ((callback: () => void, delay = 0) => {
    timers.push({ callback, delay, cleared: false });
    return timers.length as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  const clearTimer = ((timer: ReturnType<typeof setTimeout>) => {
    const entry = timers[Number(timer) - 1];
    if (entry !== undefined) entry.cleared = true;
  }) as typeof clearTimeout;
  const desktopIpc = {
    state: "offline",
    onHealth() { return () => undefined; },
    onTaskRecord() { return () => undefined; },
    onCatalogHint() { return () => undefined; },
    setCatalogTaskIds() {},
    setCompatibilityFingerprint() {},
    clearCompatibilityLatch() {},
    start() { return new Promise<void>(() => undefined); },
    stop() {},
  } as unknown as ChatGptDesktopIpcAdapter;
  let starts = 0;
  const catalogClientFactory = (): CatalogClientLifecyclePort => ({
    async start() { starts += 1; },
    async listThreads() { return { data: "PRIVATE TASK CONTENT", nextCursor: null }; },
    async stop() {},
  });
  const propertyInspectorMessages: unknown[] = [];
  const incompatibleReported = deferredCatalogLifecycle<void>();
  const runtime = new FingertipRuntime({
    bundleResolver: {
      async resolve() {
        return {
          bundlePath: "/validated/ChatGPT.app",
          binaryPath: "/validated/codex",
          appVersion: "1",
          appBuild: "2",
          codexVersion: "codex 3",
          fingerprint: "bundle-a",
        };
      },
    } as ChatGptBundleResolver,
    desktopIpc,
    catalogClientFactory,
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({}),
    navigation: { async openTask() { return true; } } as unknown as ChatGptNavigationPort,
    propertyInspector: {
      async send(payload) {
        propertyInspectorMessages.push(payload);
        const message = payload as { connection?: { code?: string } };
        if (message.connection?.code === "CATALOG_INCOMPATIBLE") incompatibleReported.resolve(undefined);
      },
    },
    random: () => 0.5,
    setTimer,
    clearTimer,
    now: () => 1_000,
  });
  t.after(() => runtime.shutdown());
  const action = { id: "one", async setImage() {}, async showAlert() {} };
  runtime.attachAction(action, normalizeTaskKeySettings(undefined));
  runtime.propertyInspectorDidAppear(action.id);
  const flush = async (): Promise<void> => {
    for (let iteration = 0; iteration < 5; iteration += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  await flush();
  for (let attempt = 1; attempt < 3; attempt += 1) {
    const retry = timers.findLast((timer) => !timer.cleared && timer.delay < 10_000);
    assert.ok(retry);
    retry.cleared = true;
    retry.callback();
    await flush();
  }

  await incompatibleReported.promise;
  const lastMessage = propertyInspectorMessages.at(-1) as { connection?: { code?: string } } | undefined;
  assert.equal(starts, 3);
  assert.equal(lastMessage?.connection?.code, "CATALOG_INCOMPATIBLE");
  assert.equal(timers.some((timer) => !timer.cleared && timer.delay === 10_000), true);
  assert.equal(JSON.stringify(propertyInspectorMessages).includes("PRIVATE TASK CONTENT"), false);
  runtime.shutdown();
});

test("wake and app lifecycle reconnect without clearing compatibility latches, while manual retry does", () => {
  let clears = 0;
  const desktopIpc = {
    state: "incompatible",
    onHealth() { return () => undefined; },
    onTaskRecord() { return () => undefined; },
    onCatalogHint() { return () => undefined; },
    setCatalogTaskIds() {},
    setCompatibilityFingerprint() {},
    clearCompatibilityLatch() { clears += 1; },
    start() { return Promise.reject(new Error("latched")); },
    stop() {},
  } as unknown as ChatGptDesktopIpcAdapter;
  const runtime = new FingertipRuntime({
    desktopIpc,
    propertyInspector: { async send() {} },
  });

  runtime.systemDidWake();
  runtime.applicationDidLaunch();
  assert.equal(clears, 0);

  runtime.attachAction({ id: "one", async setImage() {}, async showAlert() {} }, normalizeTaskKeySettings(undefined));
  runtime.retryNow();
  assert.equal(clears, 1);
  runtime.shutdown();
});

test("wake starts a fresh catalog refresh even when the previous generation was still querying", async () => {
  const desktopIpc = {
    state: "offline",
    onHealth() { return () => undefined; },
    onTaskRecord() { return () => undefined; },
    onCatalogHint() { return () => undefined; },
    setCatalogTaskIds() {},
    setCompatibilityFingerprint() {},
    clearCompatibilityLatch() {},
    async start() {},
    stop() {},
  } as unknown as ChatGptDesktopIpcAdapter;
  let clientNumber = 0;
  const listCalls: number[] = [];
  const firstQuery = new Promise<never>(() => undefined);
  const runtime = new FingertipRuntime({
    bundleResolver: {
      async resolve() {
        return {
          bundlePath: "/validated/ChatGPT.app",
          binaryPath: "/validated/codex",
          appVersion: "1",
          appBuild: "2",
          codexVersion: "codex 3",
          fingerprint: "bundle-a",
        };
      },
    } as ChatGptBundleResolver,
    desktopIpc,
    catalogClientFactory: () => {
      const number = ++clientNumber;
      return {
        async start() {},
        async listThreads() {
          listCalls.push(number);
          return number === 1 ? firstQuery : { data: [], nextCursor: null };
        },
        async stop() {},
      };
    },
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({}),
    navigation: { async openTask() { return true; } } as unknown as ChatGptNavigationPort,
    propertyInspector: { async send() {} },
  });
  runtime.attachAction(
    { id: "one", async setImage() {}, async showAlert() {} },
    normalizeTaskKeySettings(undefined),
  );
  for (let iteration = 0; iteration < 5; iteration += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(listCalls, [1]);

  runtime.systemDidWake();
  for (let iteration = 0; iteration < 5; iteration += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(listCalls, [1, 2]);
  runtime.shutdown();
});

const lifecycleBundle: ResolvedChatGptBundle = {
  bundlePath: "/validated/ChatGPT.app",
  binaryPath: "/validated/codex",
  appVersion: "1",
  appBuild: "2",
  codexVersion: "codex 3",
  fingerprint: "bundle-a",
};

function catalogLifecycleHarness(options: Partial<ConstructorParameters<typeof FingertipRuntime>[0]>) {
  const timers: { callback: () => void; delay: number; cleared: boolean }[] = [];
  let notifyMetadataChange: (() => void) | null = null;
  const runtime = new FingertipRuntime({
    bundleResolver: { async resolve() { return lifecycleBundle; } } as ChatGptBundleResolver,
    desktopIpc: {
      state: "offline",
      onHealth() { return () => undefined; },
      onTaskRecord() { return () => undefined; },
      onCatalogHint() { return () => undefined; },
      setCatalogTaskIds() {},
      setCompatibilityFingerprint() {},
      clearCompatibilityLatch() {},
      async start() {},
      stop() {},
    } as unknown as ChatGptDesktopIpcAdapter,
    watchWorkspaceMetadata(onChange) {
      notifyMetadataChange = onChange;
      return () => undefined;
    },
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({}),
    propertyInspector: { async send() {} },
    random: () => 0.5,
    setTimer: ((callback: () => void, delay = 0) => {
      timers.push({ callback, delay, cleared: false });
      return timers.length as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    clearTimer: ((timer: ReturnType<typeof setTimeout>) => {
      const entry = timers[Number(timer) - 1];
      if (entry !== undefined) entry.cleared = true;
    }) as typeof clearTimeout,
    ...options,
  });
  return {
    runtime,
    timers,
    start() {
      runtime.attachAction(
        { id: "one", async setImage() {}, async showAlert() {} },
        normalizeTaskKeySettings(undefined),
      );
    },
    metadataChanged() {
      assert.ok(notifyMetadataChange);
      notifyMetadataChange();
    },
    runTimer(delay: number) {
      const timer = timers.findLast((entry) => !entry.cleared && entry.delay === delay);
      assert.ok(timer, `expected an active ${delay}ms timer`);
      timer.cleared = true;
      timer.callback();
    },
  };
}

async function flushCatalogLifecycle(): Promise<void> {
  for (let iteration = 0; iteration < 5; iteration += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function deferredCatalogLifecycle<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

test("metadata refresh requests share one catalog startup during bundle resolution and initialization", async (t) => {
  const resolvingBundle = deferredCatalogLifecycle<ResolvedChatGptBundle>();
  const initializingClient = deferredCatalogLifecycle<void>();
  let resolutions = 0;
  let clients = 0;
  let queries = 0;
  let stops = 0;
  const harness = catalogLifecycleHarness({
    bundleResolver: {
      resolve() { resolutions += 1; return resolvingBundle.promise; },
    } as unknown as ChatGptBundleResolver,
    catalogClientFactory: () => {
      clients += 1;
      return {
        start() { return initializingClient.promise; },
        async listThreads() { queries += 1; return { data: [], nextCursor: null }; },
        async stop() { stops += 1; },
      };
    },
  });
  t.after(() => harness.runtime.shutdown());
  harness.start();
  await flushCatalogLifecycle();
  for (let change = 0; change < 3; change += 1) {
    harness.metadataChanged();
    harness.runTimer(100);
    await flushCatalogLifecycle();
  }
  assert.equal(resolutions, 1);

  resolvingBundle.resolve(lifecycleBundle);
  await flushCatalogLifecycle();
  for (let change = 0; change < 3; change += 1) {
    harness.metadataChanged();
    harness.runTimer(100);
    await flushCatalogLifecycle();
  }
  assert.equal(clients, 1);
  initializingClient.resolve(undefined);
  await flushCatalogLifecycle();
  assert.equal(queries, 1);
  harness.runtime.shutdown();
  assert.equal(stops, 1);
});

test("catalog retry waits for the failed client's process retirement despite metadata changes", async (t) => {
  const retiringClient = deferredCatalogLifecycle<void>();
  let clients = 0;
  let liveClients = 0;
  let maximumLiveClients = 0;
  const harness = catalogLifecycleHarness({
    catalogClientFactory: () => {
      const number = ++clients;
      return {
        async start() {
          liveClients += 1;
          maximumLiveClients = Math.max(maximumLiveClients, liveClients);
          if (number === 1) throw new Error("initialize failed");
        },
        async listThreads() { return { data: [], nextCursor: null }; },
        async stop() {
          if (number === 1) await retiringClient.promise;
          liveClients -= 1;
        },
      };
    },
  });
  t.after(() => harness.runtime.shutdown());
  harness.start();
  await flushCatalogLifecycle();
  for (let change = 0; change < 3; change += 1) {
    harness.metadataChanged();
    harness.runTimer(100);
    await flushCatalogLifecycle();
  }
  assert.equal(clients, 1);
  retiringClient.resolve(undefined);
  await flushCatalogLifecycle();
  harness.runTimer(1_000);
  await flushCatalogLifecycle();
  assert.equal(clients, 2);
  assert.equal(maximumLiveClients, 1);
});

test("a catalog failure finishing after wake cannot remove the replacement client", async (t) => {
  const retiringClient = deferredCatalogLifecycle<void>();
  const queries = [0, 0];
  const stops = [0, 0];
  let clients = 0;
  const harness = catalogLifecycleHarness({
    catalogClientFactory: () => {
      const index = clients++;
      return {
        async start() {},
        async listThreads() {
          queries[index] = (queries[index] ?? 0) + 1;
          if (index === 0 && queries[index] === 2) throw new Error("query failed");
          return { data: [], nextCursor: null };
        },
        async stop() {
          stops[index] = (stops[index] ?? 0) + 1;
          if (index === 0) await retiringClient.promise;
        },
      };
    },
  });
  t.after(() => harness.runtime.shutdown());
  harness.start();
  await flushCatalogLifecycle();
  harness.runTimer(2_000);
  await flushCatalogLifecycle();
  assert.equal(stops[0], 1);

  harness.runtime.systemDidWake();
  harness.metadataChanged();
  harness.runTimer(100);
  await flushCatalogLifecycle();
  assert.equal(clients, 1);
  retiringClient.resolve(undefined);
  await flushCatalogLifecycle();
  assert.equal(clients, 2);
  assert.deepEqual(stops, [1, 0]);
  harness.metadataChanged();
  harness.runTimer(100);
  await flushCatalogLifecycle();
  assert.deepEqual(queries, [2, 2]);
  assert.equal(clients, 2);
});

test("shutdown during catalog initialization stops the client once and suppresses late retries", async () => {
  const initializingClient = deferredCatalogLifecycle<void>();
  let clients = 0;
  let stops = 0;
  const harness = catalogLifecycleHarness({
    catalogClientFactory: () => {
      clients += 1;
      return {
        start() { return initializingClient.promise; },
        async listThreads() { return { data: [], nextCursor: null }; },
        async stop() { stops += 1; },
      };
    },
  });
  harness.start();
  await flushCatalogLifecycle();
  assert.equal(clients, 1);
  harness.runtime.shutdown();
  initializingClient.reject(new Error("client stopped during initialize"));
  await flushCatalogLifecycle();
  assert.equal(stops, 1);
  assert.equal(harness.timers.some((timer) => !timer.cleared), false);
});

test("a delayed property inspector send reads the latest catalog diagnosis after sound checks", async (t) => {
  const resolvingBundle = deferredCatalogLifecycle<ResolvedChatGptBundle>();
  const soundCheck = deferredCatalogLifecycle<boolean>();
  const messages: { connection?: { code?: string } }[] = [];
  let soundChecks = 0;
  const harness = catalogLifecycleHarness({
    bundleResolver: { resolve() { return resolvingBundle.promise; } } as unknown as ChatGptBundleResolver,
    catalogClientFactory: () => ({
      async start() {},
      async listThreads() { throw new Error("catalog unavailable"); },
      async stop() {},
    }),
    notifier: {
      notify() {},
      async importCustomSound() { return false; },
      customSoundAvailable() {
        soundChecks += 1;
        return soundChecks <= 2 ? soundCheck.promise : Promise.resolve(false);
      },
    },
    propertyInspector: {
      async send(payload) { messages.push(payload as { connection?: { code?: string } }); },
    },
  });
  t.after(() => harness.runtime.shutdown());
  harness.start();
  harness.runtime.propertyInspectorDidAppear("one");
  await flushCatalogLifecycle();

  resolvingBundle.resolve(lifecycleBundle);
  await flushCatalogLifecycle();
  assert.equal(messages.at(-1)?.connection?.code, "CATALOG_UNAVAILABLE");

  soundCheck.resolve(false);
  await flushCatalogLifecycle();
  assert.equal(messages.at(-1)?.connection?.code, "CATALOG_UNAVAILABLE");
});

test("task keys poll a running ChatGPT without IPC, reconnect and invalidate on app exit", async (t) => {
  const id = "00000000-0000-4000-8000-000000000001";
  const updates: Array<{ connection: { code: string; retrySeconds: number }; preview: string }> = [];
  const notifications: string[] = [];
  let active = true;
  let unread = false;
  let starts = 0;
  let stops = 0;
  let unavailable = false;
  let running = true;
  let marks = 0;
  const harness = catalogLifecycleHarness({
    bundleResolver: { async resolve() { return { ...lifecycleBundle, running }; } } as ChatGptBundleResolver,
    catalogClientFactory: () => ({
      async start() { starts += 1; },
      async stop() { stops += 1; },
      async listThreads() {
        return {
          data: [{
            id, ephemeral: false, parentThreadId: null, name: "Pinned", cwd: "/test",
            status: { type: "notLoaded" }, createdAt: 1,
          }],
          readStates: { [id]: { revision: "opaque", firstUnread: unread ? { type: "threadStart" } : null } },
          nextCursor: null,
        };
      },
      async markThreadUnread(input) {
        assert.deepEqual(input, { threadId: id, expectedRevision: "opaque" });
        marks += 1;
        return { readState: { firstUnread: { type: "threadStart" } } };
      },
    }),
    async readTurnActivity(ids) {
      if (unavailable) throw new Error("index missing");
      return new Map(ids.map((taskId) => [taskId, active]));
    },
    readWorkspaceMetadata: async () => projectWorkspaceMetadata({ "pinned-thread-ids": [id] }),
    propertyInspector: { async send(payload) { updates.push(payload as unknown as typeof updates[number]); } },
    notifier: {
      notify(notification) { notifications.push(notification.status); },
      async importCustomSound() { return false; },
      async customSoundAvailable() { return false; },
    },
  });
  const { runtime } = harness;
  t.after(() => runtime.shutdown());
  runtime.updateAppearance({ doneNotification: "toast" });
  harness.start();
  runtime.propertyInspectorDidAppear("one");
  const check = async (status: string, code = "POLLING") => {
    await flushCatalogLifecycle();
    const update = updates.at(-1);
    assert.ok(update);
    assert.equal(update.connection.code, code);
    assert.equal(update.connection.retrySeconds, 0);
    assert.ok(decodeURIComponent(update.preview).includes(`Pinned, ${status}"`));
    assert.equal(JSON.stringify(update).includes("opaque"), false);
  };
  await check("working");
  assert.deepEqual(notifications, []);
  active = false;
  unread = true;
  harness.runTimer(2_000);
  await check("done");
  assert.deepEqual(notifications, ["done"]);
  runtime.retryNow();
  await check("done");
  assert.equal(starts, 2);
  assert.equal(stops, 1);
  assert.deepEqual(notifications, ["done"]);
  unread = false;
  harness.runTimer(2_000);
  await check("idle");
  runtime.keyDown("one");
  harness.runTimer(KEY_HOLD_THRESHOLD_MS);
  await runtime.keyUp("one");
  await flushCatalogLifecycle();
  assert.equal(marks, 1);
  unavailable = true;
  harness.runTimer(100);
  await flushCatalogLifecycle();
  assert.match(decodeURIComponent(updates.at(-1)?.preview ?? ""), /OFFLINE/);
  unavailable = false;
  harness.runTimer(2_000);
  await check("idle");
  runtime.applicationDidTerminate();
  harness.runTimer(2_000);
  await check("idle, offline", "CHATGPT_NOT_RUNNING");
  running = false;
  runtime.retryNow();
  await check("idle, offline", "CHATGPT_NOT_RUNNING");
  running = true;
  runtime.applicationDidLaunch();
  await check("idle");
});
