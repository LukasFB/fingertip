import { fileURLToPath } from "node:url";

import streamDeck from "@elgato/streamdeck";

import { FastModeKeyAction } from "./actions/fast-mode-key-action.ts";
import { LegacyModelBackAction, LegacyModelOptionAction } from "./actions/legacy-model-actions.ts";
import { ModelKeyAction } from "./actions/model-key-action.ts";
import { TaskKeyAction } from "./actions/task-key-action.ts";
import { macChatGptComposer } from "./chatgpt/chatgpt-composer.ts";
import { MacTaskNotifier } from "./notifications/mac-task-notifier.ts";
import { lockProductionLogLevel } from "./production-logging.ts";
import { RuntimeRouter } from "./runtime/runtime-router.ts";
import { FingertipRuntime } from "./runtime/fingertip-runtime.ts";
import { AppearanceSettingsController } from "./settings/appearance-settings-controller.ts";
import type { TaskKeyAppearanceSettings } from "./settings/task-key-settings.ts";
import { macT3WindowReader } from "./t3/t3-window.ts";

lockProductionLogLevel(streamDeck.logger);

const notifier = new MacTaskNotifier({
  audioHelperPath: fileURLToPath(new URL("./audio-notifier", import.meta.url)),
});
const codex = new FingertipRuntime({
  composer: macChatGptComposer(fileURLToPath(new URL("./chatgpt-composer", import.meta.url))),
  propertyInspector: {
    send: (payload) => streamDeck.ui.sendToPropertyInspector(payload),
  },
  notifier,
});

const runtime = new RuntimeRouter(codex, (payload) => streamDeck.ui.sendToPropertyInspector(payload), notifier,
  macT3WindowReader(fileURLToPath(new URL("./t3-window", import.meta.url))));

const appearance = new AppearanceSettingsController({
  apply: (settings) => runtime.updateAppearance(settings),
  write: (settings) => streamDeck.settings.setGlobalSettings(settings),
});

streamDeck.actions.registerAction(new TaskKeyAction(runtime, (settings) => {
  void appearance.offerLegacy(settings);
  void appearance.offerLegacyBadges(settings);
  void appearance.offerLegacyOrdering(settings);
}));
streamDeck.actions.registerAction(new ModelKeyAction(runtime));
streamDeck.actions.registerAction(new FastModeKeyAction(runtime));
streamDeck.actions.registerAction(new LegacyModelOptionAction(codex));
streamDeck.actions.registerAction(new LegacyModelBackAction());
streamDeck.settings.onDidReceiveGlobalSettings<TaskKeyAppearanceSettings>((event) => {
  void appearance.receive(event.settings);
});
streamDeck.system.onApplicationDidLaunch(() => runtime.applicationDidLaunch());
streamDeck.system.onApplicationDidTerminate(() => runtime.applicationDidTerminate());
streamDeck.system.onSystemDidWakeUp(() => runtime.systemDidWake());

process.once("SIGINT", () => runtime.shutdown());
process.once("SIGTERM", () => runtime.shutdown());
process.once("beforeExit", () => runtime.shutdown());

await streamDeck.connect();
await appearance.load(await streamDeck.settings.getGlobalSettings());
