import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";


test("Property Inspector is fully local and exposes only the approved controls and notice", async () => {
  const html = await readFile("com.lukas-bhm.fingertip.sdPlugin/ui/task-key.html", "utf8");
  const bridge = await readFile("com.lukas-bhm.fingertip.sdPlugin/ui/sdpi-components.js", "utf8");

  assert.equal(html.includes('src="sdpi-components.js"'), true);
  assert.equal(html.includes('id="task-source"'), true);
  assert.equal(html.includes('value="pinned-projects"'), true);
  assert.equal(html.includes('value="tasks"'), true);
  assert.equal(html.includes('id="move-active-unread-threads" type="checkbox"'), true);
  assert.equal(html.includes("Move active &amp; unread threads to top"), true);
  assert.equal(html.includes("Active and unread Threads come first"), true);
  assert.equal(html.includes("Pinned threads stay unchanged."), true);
  assert.equal(html.includes('id="window-target"'), true);
  for (const target of ["last-active", "leftmost", "rightmost"]) {
    assert.equal(html.includes(`value="${target}"`), true);
  }
  assert.equal(html.includes("https://"), false);
  assert.match(html, /id="task-position" type="text" inputmode="numeric"/u);
  assert.match(html, /id="title-size" type="range" min="8" max="12" step="1"/u);
  assert.match(html, /id="project-size" type="range" min="6" max="12" step="1"/u);
  assert.match(html, /id="time-size" type="range" min="5" max="10" step="1"/u);
  assert.equal(html.includes("Time / Lines Mod. Size"), true);
  assert.equal(html.includes('id="border-enabled" type="checkbox"'), true);
  assert.equal(html.includes('id="project-color-enabled" type="checkbox"'), true);
  assert.match(html, /id="project-color-opacity" type="range" min="0" max="100"/u);
  assert.equal(html.includes('id="git-diff-stats" type="checkbox"'), true);
  assert.equal(html.includes('id="queue-badge" type="checkbox"'), true);
  assert.equal(html.includes('id="goal-badge" type="checkbox"'), true);
  assert.equal(html.includes('id="badge-position"'), true);
  for (const position of ["top-right", "top-left", "bottom-left", "bottom-right", "bottom-replaces-git"]) {
    assert.equal(html.includes(`value="${position}"`), true);
  }
  assert.equal(html.includes("Task Changes"), true);
  assert.equal(html.includes("Show Lines Modified by Task"), true);
  for (const alignment of ["left", "center", "right"]) {
    assert.equal(html.includes(`data-alignment="${alignment}"`), true);
  }
  assert.equal(html.includes('id="reset-appearance"'), true);
  assert.match(html, /bindTaskPosition\(position, FingertipPI\)/u);
  for (const id of ["idle-color", "working-color", "done-color", "waiting-color", "confirmation-color"]) {
    assert.equal(html.includes(`id="${id}" type="color"`), true);
  }
  assert.equal(html.includes('value="#06090b"'), true);
  assert.equal(html.includes("1 is the first Task within the selected sidebar section."), true);
  assert.equal(html.includes("Dynamic Task status requires this key's custom image to be reset to Default."), true);
  assert.equal(html.includes("Reconnect ChatGPT"), true);
  assert.equal(html.includes("short backoff"), true);
  assert.equal(html.includes("Applies to every Agent Task key."), true);
  assert.equal(html.includes('id="done-notification"'), true);
  assert.equal(html.includes('id="confirmation-notification"'), true);
  assert.equal(html.includes("Notif. Done"), true);
  assert.equal(html.includes("Notif Blocked"), true);
  assert.equal(html.includes('data-notification-mode="toast"'), true);
  assert.equal(html.includes('data-notification-mode="sound"'), true);
  assert.equal(html.includes('data-notification-mode="both"'), true);
  assert.equal(html.includes('data-sound-source="system"'), true);
  assert.equal(html.includes('data-sound-source="custom"'), true);
  assert.equal(html.includes('id="done-play-sound"'), true);
  assert.equal(html.includes('id="confirmation-play-sound"'), true);
  assert.match(html, /id="done-volume" type="range" min="0" max="400"/u);
  assert.match(html, /id="confirmation-volume" type="range" min="0" max="400"/u);
  assert.match(html, /id="done-repeat" type="range" min="1" max="10"/u);
  assert.match(html, /id="confirmation-repeat" type="range" min="1" max="10"/u);
  assert.match(html, /id="done-repeat-delay" type="range" min="25" max="1000"/u);
  assert.match(html, /id="confirmation-repeat-delay" type="range" min="25" max="1000"/u);
  for (const tab of ["general", "appearance", "notifications", "status"]) {
    assert.equal(html.includes(`data-tab-button="${tab}"`), true);
    assert.equal(html.includes(`data-tab="${tab}"`), true);
  }
  assert.equal(html.includes("activateTab"), true);
  assert.equal(html.includes("Choose audio…"), true);
  assert.equal(html.includes("Custom audio"), true);
  assert.equal(bridge.includes("ws://127.0.0.1"), true);
  assert.equal(bridge.includes("fetch("), false);
  assert.equal(bridge.includes("XMLHttpRequest"), false);
  assert.equal(bridge.includes("localStorage"), false);
  assert.equal(bridge.includes("sessionStorage"), false);
});

test("manifest exposes configurable model and fast-mode keys without selector profiles", async () => {
  const manifest = JSON.parse(await readFile("com.lukas-bhm.fingertip.sdPlugin/manifest.json", "utf8")) as {
    Name: string; Category: string; CategoryIcon: string; Profiles?: unknown;
    Actions: Array<{ UUID: string; Name: string; Icon: string; PropertyInspectorPath?: string; VisibleInActionsList?: boolean }>;
  };
  assert.equal(manifest.Name, "Fingertip Agent");
  assert.equal(manifest.Category, "Fingertip Agent");
  assert.equal(manifest.CategoryIcon, "imgs/plugin/category-list");
  assert.equal(manifest.Profiles, undefined);
  const visible = manifest.Actions.filter((entry) => entry.VisibleInActionsList !== false);
  assert.deepEqual(visible.map(({ UUID, Name }) => ({ UUID, Name })), [
    { UUID: "com.lukas-bhm.fingertip.task", Name: "Agent Task" },
    { UUID: "com.lukas-bhm.fingertip.model", Name: "Agent Model" },
    { UUID: "com.lukas-bhm.fingertip.fast-mode", Name: "Fast Mode" },
  ]);
  assert.equal(manifest.Actions[1]?.PropertyInspectorPath, "ui/model-key.html");
  assert.deepEqual(manifest.Actions.filter((entry) => entry.VisibleInActionsList === false).map(({ UUID }) => UUID), [
    "com.lukas-bhm.fingertip.model-option", "com.lukas-bhm.fingertip.model-selector-back",
  ]);
});

test("action-list icons are white SVGs with transparent backgrounds", async () => {
  for (const path of [
    "com.lukas-bhm.fingertip.sdPlugin/imgs/plugin/category-list.svg",
    "com.lukas-bhm.fingertip.sdPlugin/imgs/actions/task/action-list.svg",
    "com.lukas-bhm.fingertip.sdPlugin/imgs/actions/model/action-list.svg",
  ]) {
    const svg = await readFile(path, "utf8");
    assert.match(svg, /stroke="#FFFFFF"/u);
    assert.match(svg, /fill="none"/u);
    assert.doesNotMatch(svg, /<rect[^>]+fill=/u);
  }
});

test("Property Inspector keeps Task Position local and persists appearance globally", async () => {
  const bridge = await readFile("com.lukas-bhm.fingertip.sdPlugin/ui/sdpi-components.js", "utf8");
  const sent: Record<string, unknown>[] = [];

  class FakeWebSocket {
    static readonly OPEN = 1;
    static instance: FakeWebSocket | undefined;
    readonly listeners = new Map<string, (event: { data: string }) => void>();
    readonly readyState = FakeWebSocket.OPEN;

    constructor(_url: string) {
      FakeWebSocket.instance = this;
    }

    addEventListener(type: string, listener: (event: { data: string }) => void): void {
      this.listeners.set(type, listener);
    }

    send(message: string): void {
      sent.push(JSON.parse(message) as Record<string, unknown>);
    }
  }

  const window: Record<string, unknown> = {};
  vm.runInNewContext(bridge, { window, WebSocket: FakeWebSocket });
  const connect = window.connectElgatoStreamDeckSocket as (
    port: number,
    uuid: string,
    registerEvent: string,
    info: string,
    actionInfo: string,
  ) => void;
  connect(1234, "pi-context", "registerPropertyInspector", "{}", JSON.stringify({
    action: "com.lukas-bhm.fingertip.task",
    payload: {
      settings: {
        version: 4,
        taskPosition: 4,
        taskSource: "tasks",
      },
    },
  }));
  FakeWebSocket.instance?.listeners.get("open")?.({ data: "" });

  const api = window.FingertipPI as { setSetting(key: string, value: unknown): void; pairT3(link: string, serverAddress?: string): void };
  assert.equal(sent.some((message) => message.event === "getGlobalSettings"), true);

  FakeWebSocket.instance?.listeners.get("message")?.({ data: JSON.stringify({
    event: "didReceiveGlobalSettings",
    payload: {
      settings: {
        version: 1,
        titleFontSize: 11,
        projectFontSize: 9,
        timeFontSize: 7,
        textAlignment: "center",
        borderEnabled: false,
        idleColor: "#343842",
        workingColor: "#9cd5fe",
        doneColor: "#9bf396",
        waitingColor: "#ffd0b8",
        confirmationColor: "#ff7373",
      },
    },
  }) });
  api.setSetting("idleColor", "#112233");

  const message = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(message?.event, "setGlobalSettings");
  assert.deepEqual(message?.payload, {
    version: 14,
    windowTarget: "last-active",
    moveActiveUnreadThreadsToTop: false,
    titleFontSize: 11,
    projectFontSize: 9,
    timeFontSize: 7,
    textAlignment: "center",
    borderEnabled: false,
    projectColorEnabled: false,
    projectColorOpacity: 60,
    showGitDiffStats: false,
    showQueueBadge: false,
    showGoalBadge: false,
    badgePosition: "top-right",
    badgeFontSize: 15,
    idleColor: "#112233",
    workingColor: "#9cd5fe",
    doneColor: "#9bf396",
    waitingColor: "#ffd0b8",
    confirmationColor: "#ffad28",
    doneNotification: "off",
    doneSoundSource: "system",
    doneSound: "Glass",
    doneVolume: 100,
    doneRepeat: 1,
    doneRepeatDelayMs: 250,
    confirmationNotification: "off",
    confirmationSoundSource: "system",
    confirmationSound: "Basso",
    confirmationVolume: 100,
    confirmationRepeat: 1,
    confirmationRepeatDelayMs: 250,
  });

  api.setSetting("taskPosition", 7);
  const local = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(local?.event, "setSettings");
  assert.deepEqual(local?.payload, {
    version: 9,
    taskPosition: 7,
    taskSource: "tasks",
  });

  api.setSetting("backend", "t3");
  api.setSetting("taskPosition", 8);
  assert.equal((sent.at(-1)?.payload as Record<string, unknown>).backend, "t3");
  api.pairT3("t3code://app/pair#token=test-only", "http://127.0.0.1:3774");
  assert.equal((sent.at(-1)?.payload as Record<string, unknown>).serverAddress, "http://127.0.0.1:3774");
  assert.equal(sent.at(-1)?.event, "sendToPlugin");
  assert.equal(sent.filter((message) => message.event === "setSettings").some((message) => JSON.stringify(message.payload).includes("test-only")), false);
  api.setSetting("backend", "codex");
  api.setSetting("taskPosition", 7);

  api.setSetting("taskSource", "pinned-projects");
  const source = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(source?.event, "setSettings");
  assert.deepEqual(source?.payload, {
    version: 9,
    taskPosition: 7,
    taskSource: "pinned-projects",
  });

  api.setSetting("moveActiveUnreadThreadsToTop", true);
  const moveActive = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(moveActive?.event, "setGlobalSettings");
  assert.equal(moveActive?.payload?.moveActiveUnreadThreadsToTop, true);

  api.setSetting("showQueueBadge", true);
  const queueBadge = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(queueBadge?.event, "setGlobalSettings");
  assert.equal(queueBadge?.payload?.showQueueBadge, true);

  api.setSetting("projectColorEnabled", true);
  const projectColor = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(projectColor?.event, "setGlobalSettings");
  assert.equal(projectColor?.payload?.projectColorEnabled, true);

  api.setSetting("projectColorOpacity", 85);
  const projectOpacity = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(projectOpacity?.event, "setGlobalSettings");
  assert.equal(projectOpacity?.payload?.projectColorOpacity, 85);

  api.setSetting("badgePosition", "bottom-replaces-git");
  const badgePosition = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(badgePosition?.event, "setGlobalSettings");
  assert.equal(badgePosition?.payload?.badgePosition, "bottom-replaces-git");

  api.setSetting("badgeFontSize", 18);
  const badgeSize = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(badgeSize?.event, "setGlobalSettings");
  assert.equal(badgeSize?.payload?.badgeFontSize, 18);

  api.setSetting("windowTarget", "rightmost");
  const target = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(target?.event, "setGlobalSettings");
  assert.equal(target?.payload?.windowTarget, "rightmost");

  api.setSetting("doneNotification", "both");
  api.setSetting("doneSoundSource", "custom");
  api.setSetting("doneSound", "Ping");
  api.setSetting("doneVolume", 35);
  api.setSetting("confirmationNotification", "toast");
  assert.equal((sent.at(-1)?.payload as Record<string, unknown> | undefined)?.confirmationNotification, "toast");

  const resetApi = window.FingertipPI as { resetAppearance(): void };
  resetApi.resetAppearance();
  const reset = sent.at(-1) as { event?: string; payload?: Record<string, unknown> } | undefined;
  assert.equal(reset?.event, "setGlobalSettings");
  assert.deepEqual(reset?.payload, {
    version: 14,
    windowTarget: "rightmost",
    moveActiveUnreadThreadsToTop: true,
    titleFontSize: 10,
    projectFontSize: 8,
    timeFontSize: 6,
    textAlignment: "left",
    borderEnabled: true,
    projectColorEnabled: false,
    projectColorOpacity: 60,
    showGitDiffStats: false,
    showQueueBadge: false,
    showGoalBadge: false,
    badgePosition: "top-right",
    badgeFontSize: 15,
    idleColor: "#06090b",
    workingColor: "#9cd5fe",
    doneColor: "#9bf396",
    waitingColor: "#ffd0b8",
    confirmationColor: "#ffad28",
    doneNotification: "both",
    doneSoundSource: "custom",
    doneSound: "Ping",
    doneVolume: 35,
    doneRepeat: 1,
    doneRepeatDelayMs: 250,
    confirmationNotification: "toast",
    confirmationSoundSource: "system",
    confirmationSound: "Basso",
    confirmationVolume: 100,
    confirmationRepeat: 1,
    confirmationRepeatDelayMs: 250,
  });

  const soundApi = window.FingertipPI as {
    importCustomSound(status: string): void;
    previewSound(status: string): void;
  };
  soundApi.importCustomSound("done");
  assert.deepEqual(sent.at(-1), {
    action: "com.lukas-bhm.fingertip.task",
    event: "sendToPlugin",
    context: "pi-context",
    payload: { command: "import-custom-sound", status: "done" },
  });
  soundApi.previewSound("confirmation");
  assert.deepEqual(sent.at(-1), {
    action: "com.lukas-bhm.fingertip.task",
    event: "sendToPlugin",
    context: "pi-context",
    payload: { command: "preview-sound", status: "confirmation" },
  });
});

test("Task Position accepts typing, preserves drafts across settings echoes, and validates on blur", async () => {
  const listeners = new Map<string, (event?: unknown) => void>();
  let settingsListener!: (settings: { taskPosition: number }) => void;
  const writes: number[] = [];
  const input = { value: "", addEventListener(name: string, listener: (event?: unknown) => void) { listeners.set(name, listener); },
    blur() { listeners.get("blur")!(); } };
  const context = vm.createContext({});
  vm.runInContext(await readFile("com.lukas-bhm.fingertip.sdPlugin/ui/task-position.js", "utf8"), context);
  context.bindTaskPosition(input, {
    onSettings(listener: typeof settingsListener) { settingsListener = listener; listener({ taskPosition: 6 }); },
    setSetting(_key: string, value: number) { writes.push(value); settingsListener({ taskPosition: value }); },
  });
  listeners.get("focus")!();
  input.value = ""; listeners.get("input")!();
  settingsListener({ taskPosition: 6 });
  assert.equal(input.value, "", "clearing the field must survive delayed settings echoes");
  input.value = "1"; listeners.get("input")!();
  input.value = "12"; listeners.get("input")!();
  settingsListener({ taskPosition: 1 });
  assert.equal(input.value, "12", "an older echo must not interrupt multi-digit typing");
  listeners.get("keydown")!({ key: "Enter", preventDefault() {} });
  assert.equal(writes.at(-1), 12);
  for (const value of ["", "0", "100", "-1", "1.5", "1e1", "abc"]) {
    listeners.get("focus")!(); input.value = value; listeners.get("input")!(); input.blur();
    assert.equal(input.value, "12");
    assert.equal(writes.at(-1), 12);
  }
  settingsListener({ taskPosition: 7 });
  assert.equal(input.value, "7", "external changes apply when the field is not being edited");
});
