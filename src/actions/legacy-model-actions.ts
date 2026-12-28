import streamDeck, {
  action, type KeyDownEvent, SingletonAction, type WillAppearEvent, type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonObject } from "@elgato/utils";

import type { FingertipRuntime } from "../runtime/fingertip-runtime.ts";
import { normalizeModelKeySettings } from "../settings/model-key-settings.ts";

// Older read-only XL profiles stored a family and effort, without a model ID.
// Resolve those against the current catalog without modifying the installed profile.
@action({ UUID: "com.lukas-bhm.fingertip.model-option" })
export class LegacyModelOptionAction extends SingletonAction<JsonObject> {
  constructor(readonly runtime: FingertipRuntime) { super(); }

  override onWillAppear(event: WillAppearEvent<JsonObject>): void {
    const { family, effort } = event.payload.settings;
    if (!event.action.isKey() || typeof family !== "string" || !["astra", "sol", "terra", "luna"].includes(family)) return;
    this.runtime.attachModelKeyAction(event.action, normalizeModelKeySettings({ effort }), family);
  }

  override onWillDisappear(event: WillDisappearEvent<JsonObject>): void {
    this.runtime.detachModelKeyAction(event.action.id);
  }

  override async onKeyDown(event: KeyDownEvent<JsonObject>): Promise<void> {
    if (!await this.runtime.pressModelKey(event.action.id).catch(() => false)) {
      await event.action.showAlert().catch(() => undefined);
      return;
    }
    await returnToProfile(event);
  }
}

@action({ UUID: "com.lukas-bhm.fingertip.model-selector-back" })
export class LegacyModelBackAction extends SingletonAction<JsonObject> {
  override async onKeyDown(event: KeyDownEvent<JsonObject>): Promise<void> {
    await returnToProfile(event);
  }
}

async function returnToProfile(event: KeyDownEvent<JsonObject>): Promise<void> {
  await streamDeck.profiles.switchToProfile(event.action.device.id)
    .catch(() => event.action.showAlert().catch(() => undefined));
}
