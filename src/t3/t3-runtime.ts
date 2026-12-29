import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { JsonValue } from "@elgato/utils";
import type { TaskId } from "../catalog/catalog-projection.ts";
import type { LiveTaskRecord } from "../desktop-ipc/chatgpt-desktop-ipc-adapter.ts";
import { taskTransitionNotification } from "../notifications/task-transition-notification.ts";
import type { TaskNotifier } from "../notifications/mac-task-notifier.ts";
import { modelKeyPreviews, type ModelKeyRenderInput } from "../rendering/model-key-renderer.ts";
import { createKeySnapshot } from "../runtime/key-snapshot.ts";
import { TaskKeyRegistry, type TaskKeyActionPort } from "../runtime/task-key-registry.ts";
import { renderSnapshotDataUrl } from "../runtime/task-key-render-queue.ts";
import { FastModeKeyAnimator } from "../runtime/fast-mode-key-animator.ts";
import { ModelKeyAnimator } from "../runtime/model-key-animator.ts";
import { DEFAULT_TASK_KEY_APPEARANCE, normalizeTaskKeyAppearanceSettings, type TaskKeySettings } from "../settings/task-key-settings.ts";
import type { ModelKeySettings } from "../settings/model-key-settings.ts";
import { record, records, T3Client } from "./t3-client.ts";
import { loadCredentials, pairT3, saveCredentials, T3PairingRequired, type T3Credentials } from "./t3-session.ts";
import { localSidebarScopeReader, scopedProjectIds, type T3SidebarScope } from "./t3-sidebar-scope.ts";
import type { T3WindowReader, T3WindowTarget } from "./t3-window.ts";
import { activeThread, eligible, isSubagent, modelOptions, modelsFromConfig, savedModelSlug, selections, taskFeed, taskKey, thread, threadLink, threadStatus, timestamp, type T3Model, type T3Thread } from "./t3-projection.ts";

interface KeyPort { id: string; setImage(image: string): Promise<void>; showAlert(): Promise<void> }
interface ModelEntry { settings: ModelKeySettings; animator: ModelKeyAnimator }
interface Gesture { taskId: TaskId | null; timer: ReturnType<typeof setTimeout>; held: boolean; double: boolean }
export type T3RuntimeClient = Pick<T3Client, "environmentId" | "version" | "connect" | "close" | "rpc" | "http" | "subscribe">
  & { readonly shellThreadFamilies?: boolean };
interface T3RuntimeOptions {
  readWindow?: T3WindowReader;
  loadCredentials(): Promise<T3Credentials | null>;
  readSidebarScope(environmentId: string): Promise<T3SidebarScope | null>;
  createClient(credentials: T3Credentials, disconnected: () => void): T3RuntimeClient;
  openThread(url: string): Promise<unknown>;
}
export class T3Runtime {
  #registry = new TaskKeyRegistry(() => this.#sendInspectors());
  #models = new Map<string, ModelEntry>();
  #fast = new Map<string, FastModeKeyAnimator>();
  #inspectors = new Set<string>();
  #threads = new Map<string, T3Thread>();
  #window: T3WindowTarget = { kind: "unavailable" };
  #windowPoll: ReturnType<typeof setInterval> | null = null;
  #windowRequest: Promise<T3WindowTarget> | null = null;
  #recent: T3Thread | null | undefined;
  #projects = new Map<string, Record<string, unknown>>();
  #projection: {
    feed: ReturnType<typeof taskFeed>;
    live: Map<TaskId, { freshness: "fresh" | "stale"; status: ReturnType<typeof threadStatus> }>;
    goals: Map<TaskId, boolean>;
  } | null = null;
  #catalog: T3Model[] = [];
  #appearance = DEFAULT_TASK_KEY_APPEARANCE;
  #client: T3RuntimeClient | null = null;
  #environmentId = "offline";
  #sidebarScope: T3SidebarScope | null = null;
  #scopePoll: ReturnType<typeof setInterval> | null = null;
  #scratchRoot: string | null = null;
  #hydration: ReturnType<typeof setTimeout> | null = null;
  #generation = 0;
  #connecting = false;
  #online = false;
  #hasSnapshot = false;
  #error = "Connect T3 Code with a pairing link in General.";
  #retry: ReturnType<typeof setTimeout> | null = null;
  #tick: ReturnType<typeof setInterval> | null = null;
  #gestures = new Map<string, Gesture>();
  #taps = new Map<string, { taskId: TaskId | null; timer: ReturnType<typeof setTimeout> }>();
  #highlighted = new Map<string, number>();
  #pairing = false;
  #pairError = "";
  #needsPairing = false;
  #serverAddress = "";
  #customSounds = { done: false, confirmation: false };
  readonly #options: T3RuntimeOptions;
  readonly send: (value: JsonValue) => Promise<void>;
  readonly notifier: TaskNotifier;
  constructor(send: (value: JsonValue) => Promise<void>, notifier: TaskNotifier, options: Partial<T3RuntimeOptions> = {}) {
    this.send = send; this.notifier = notifier;
    this.#options = { loadCredentials, readSidebarScope: localSidebarScopeReader(), createClient: (credentials, disconnected) => new T3Client(credentials, disconnected),
      openThread: (url) => promisify(execFile)("/usr/bin/open", [url]), ...options };
  }
  updateAppearance(value: unknown): void { this.#appearance = normalizeTaskKeyAppearanceSettings(value); this.#render(); }
  attachAction(action: TaskKeyActionPort, settings: TaskKeySettings): void {
    this.#registry.upsert(action, settings); this.#start(); this.#render();
  }
  updateSettings(action: TaskKeyActionPort, settings: TaskKeySettings): void { this.attachAction(action, settings); }
  detachAction(id: string): void {
    this.#clearGesture(id); this.#registry.remove(id); this.#inspectors.delete(id); this.#stopIfUnused();
  }
  attachModelKeyAction(action: KeyPort, settings: ModelKeySettings): void {
    const existing = this.#models.get(action.id);
    if (existing) existing.settings = settings;
    else this.#models.set(action.id, { settings, animator: new ModelKeyAnimator(action) });
    this.#start(); this.#render();
  }
  updateModelKeySettings(action: KeyPort, settings: ModelKeySettings): void { this.attachModelKeyAction(action, settings); }
  detachModelKeyAction(id: string): void {
    this.#models.get(id)?.animator.dispose();
    this.#models.delete(id); this.#inspectors.delete(id); this.#stopIfUnused();
  }
  attachFastModeAction(action: KeyPort): void {
    if (!this.#fast.has(action.id)) this.#fast.set(action.id, new FastModeKeyAnimator(action));
    this.#start(); this.#render();
  }
  detachFastModeAction(id: string): void { this.#fast.get(id)?.dispose(); this.#fast.delete(id); this.#stopIfUnused(); }
  propertyInspectorDidAppear(id: string): void { this.#inspectors.add(id); this.#start(); void this.refreshCustomSounds(); this.#sendInspectors(); }
  propertyInspectorDidDisappear(id: string): void { this.#inspectors.delete(id); }
  modelPropertyInspectorDidAppear(id: string): void { this.propertyInspectorDidAppear(id); }
  modelPropertyInspectorDidDisappear(id: string): void { this.propertyInspectorDidDisappear(id); }
  async refreshCustomSounds(): Promise<void> {
    const [done, confirmation] = await Promise.all([this.notifier.customSoundAvailable("done"), this.notifier.customSoundAvailable("confirmation")]);
    this.#customSounds = { done, confirmation }; this.#sendInspectors();
  }
  #start(): void {
    if (!this.#tick) this.#tick = setInterval(() => this.#render(), 15_000);
    if (!this.#client && !this.#connecting && !this.#retry && !this.#needsPairing) void this.#connect();
  }
  #stopIfUnused(): void {
    if (!this.#models.size && !this.#fast.size) this.#stopWindowPoll();
    if (!this.#registry.size && !this.#models.size && !this.#fast.size) this.shutdown();
  }
  #stopWindowPoll(): void {
    if (this.#windowPoll) clearInterval(this.#windowPoll);
    this.#windowPoll = null;
    this.#windowRequest = null;
    this.#window = { kind: "unavailable" };
    this.#recent = undefined;
  }

  #target(): T3Thread | null {
    if (!this.#online) return null;
    if (!this.#options.readWindow || this.#window.kind === "no-desktop") {
      if (this.#recent === undefined) this.#recent = activeThread(this.#threads.values());
      return this.#recent;
    }
    // A draft, a modal or another server must never redirect a press to a
    // previously visited thread on this server.
    if (this.#window.kind !== "thread" || this.#window.environmentId !== this.#environmentId) return null;
    const item = this.#threads.get(this.#window.threadId);
    return item && eligible(item) ? item : null;
  }

  async #refreshWindow(press = false): Promise<T3Thread | null> {
    if (!this.#online || (!this.#models.size && !this.#fast.size)) return null;
    if (!this.#options.readWindow) return this.#target();
    if (this.#windowRequest && !press) return null;
    // A press supersedes an in-flight passive read. The identity check also
    // discards replies from a previous connection or removed profile.
    const request = this.#options.readWindow().catch(() => ({ kind: "unavailable" } as const));
    this.#windowRequest = request;
    const window = await request;
    if (request !== this.#windowRequest) return null;
    this.#windowRequest = null;
    const previous = this.#target();
    const previousKind = this.#window.kind;
    this.#window = window;
    const item = this.#target();
    if (previous !== item || previousKind !== window.kind) this.#renderModelControls();
    return item;
  }
  #stopScopePoll(): void {
    if (this.#scopePoll) clearInterval(this.#scopePoll);
    this.#scopePoll = null;
  }
  #disconnect(): void {
    this.#stopWindowPoll();
    this.#stopScopePoll();
    if (this.#hydration) clearTimeout(this.#hydration); this.#hydration = null;
    ++this.#generation; this.#connecting = false; this.#online = false;
    this.#client?.close(); this.#client = null;
    if (this.#retry) clearTimeout(this.#retry); this.#retry = null;
    if (this.#tick) clearInterval(this.#tick); this.#tick = null;
    for (const id of new Set([...this.#gestures.keys(), ...this.#taps.keys()])) this.#clearGesture(id);
  }
  shutdown(): void {
    for (const entry of this.#models.values()) entry.animator.dispose();
    this.#disconnect(); this.#registry.clear(); this.#models.clear(); this.#inspectors.clear();
    for (const animator of this.#fast.values()) animator.dispose();
    this.#fast.clear();
  }
  retryNow(): void { this.#needsPairing = false; this.#disconnect(); if (this.#registry.size || this.#models.size || this.#fast.size) this.#start(); this.#render(); }
  async pair(link: string, serverAddress?: string): Promise<void> {
    if (this.#pairing) return;
    this.#pairing = true; this.#pairError = ""; this.#sendInspectors();
    try {
      const credentials = await pairT3(link, fetch, serverAddress);
      await saveCredentials(credentials);
      this.#threads.clear(); this.#projects.clear(); this.#catalog = []; this.#hasSnapshot = false;
      this.retryNow();
    } catch (error) { this.#pairError = error instanceof Error ? error.message : "T3 pairing failed."; }
    finally { this.#pairing = false; this.#sendInspectors(); }
  }
  async #connect(): Promise<void> {
    this.#connecting = true;
    const generation = ++this.#generation;
    try {
      const credentials = await this.#options.loadCredentials();
      if (generation !== this.#generation) return;
      this.#serverAddress = credentials?.origin ?? "";
      if (!credentials) { this.#error = "Connect T3 Code with a pairing link in General."; return; }
      const client = this.#options.createClient(credentials, () => {
        if (this.#client !== client) return;
        if (this.#hydration) clearTimeout(this.#hydration); this.#hydration = null;
        this.#stopScopePoll();
        this.#client = null; this.#online = false; this.#error = "T3 disconnected. Reconnecting…";
        this.#scheduleRetry(); this.#render();
      });
      this.#client = client;
      await client.connect();
      if (generation !== this.#generation || this.#client !== client) { client.close(); return; }
      if (this.#environmentId !== client.environmentId) { this.#sidebarScope = null; this.#scratchRoot = null; }
      this.#environmentId = client.environmentId;
      let readingScope = false;
      const refreshScope = async () => {
        if (readingScope) return;
        readingScope = true;
        try {
          const scope = await this.#options.readSidebarScope(client.environmentId);
          if (client === this.#client && scope !== this.#sidebarScope) {
            this.#sidebarScope = scope; this.#render();
          }
        } catch { /* A concurrent profile write can be retried on the next poll. */ }
        finally { readingScope = false; }
      };
      await refreshScope();
      if (this.#client !== client) return;
      this.#stopScopePoll();
      this.#scopePoll = setInterval(() => { void refreshScope(); }, 3_000);
      this.#hydration = setTimeout(() => {
        if (this.#client !== client) return;
        this.#stopScopePoll(); client.close(); this.#client = null; this.#online = false;
        this.#error = "T3 snapshot timed out. Reconnecting…"; this.#scheduleRetry(); this.#render();
      }, 10_000);
      // Always resubscribe from a full snapshot: no stale sequence or deleted thread survives reconnect.
      const shellOptions = client.shellThreadFamilies ? { omitIdleSubagents: true } : {};
      client.subscribe("orchestration.subscribeShell", shellOptions, (value) => {
        if (this.#client === client) this.#accept(value);
      });
      client.subscribe("subscribeServerConfig", {}, (value) => {
        if (this.#client !== client) return;
        const event = record(value);
        const config = event.config ?? event.payload ?? event;
        if (Array.isArray(record(config).providers)) { this.#catalog = modelsFromConfig(config); this.#render(); }
      });
      await this.refreshModelCatalog();
    } catch (error) {
      if (generation !== this.#generation) return;
      this.#stopScopePoll(); this.#client?.close(); this.#client = null; this.#online = false;
      this.#error = error instanceof Error ? error.message : "T3 connection failed.";
      this.#needsPairing = error instanceof T3PairingRequired;
      if (!this.#needsPairing) this.#scheduleRetry();
    } finally {
      if (generation === this.#generation) { this.#connecting = false; this.#render(); }
    }
  }
  #scheduleRetry(): void {
    if (!this.#retry && (this.#registry.size || this.#models.size || this.#fast.size)) {
      this.#retry = setTimeout(() => { this.#retry = null; void this.#connect(); }, 5_000);
    }
  }
  #accept(value: unknown): void {
    const event = record(value);
    if (event.kind === "snapshot") {
      const snapshot = record(event.snapshot);
      if (event.resolvedRepositoryIdentityRoots !== undefined) {
        // Enrichment updates a subset of projects, never the authoritative thread list.
        for (const project of records(snapshot.projects)) {
          const previous = this.#projects.get(String(project.id));
          if (previous && "repositoryIdentity" in project) previous.repositoryIdentity = project.repositoryIdentity;
        }
        if (this.#sidebarScope) this.#render();
        return;
      }
      if (!Array.isArray(snapshot.threads) || !Array.isArray(snapshot.projects)) throw new Error("Invalid T3 snapshot.");
      // Older servers send all children. Newer ones still send live subagents.
      // Keep regular threads regardless of settlement for model selection and later updates.
      const threads = new Map<string, T3Thread>();
      for (const value of snapshot.threads) {
        const item = thread(value);
        if (!isSubagent(item)) threads.set(item.id, item);
      }
      this.#threads = threads;
      this.#projects = new Map(records(snapshot.projects).map((item) => [String(item.id), item]));
      if (this.#hydration) clearTimeout(this.#hydration); this.#hydration = null;
      this.#hasSnapshot = true; this.#online = true; this.#error = "";
    } else if (event.kind === "thread.updated") {
      const item = thread(event.thread);
      if (event.location === "archive" || item.deletedAt || isSubagent(item)) {
        if (!this.#threads.delete(item.id)) return;
      } else {
        const previous = this.#threads.get(item.id);
        this.#threads.set(item.id, item);
        this.#notify(previous, item);
        if (record(previous?.opens).openedAt !== record(item.opens).openedAt) void this.#refreshWindow();
      }
    } else if (event.kind === "thread.removed") {
      if (!this.#threads.delete(String(event.threadId))) return;
    } else if (event.kind === "project.updated") { const item = record(event.project); this.#projects.set(String(item.id), item); }
    else if (event.kind === "project.removed") this.#projects.delete(String(event.projectId));
    this.#render();
  }
  #notify(previous: T3Thread | undefined, item: T3Thread): void {
    if (!this.#online || !previous || !eligible(item) || record(item.goal).status === "active") return;
    const key = taskKey(this.#client!.environmentId, item.id);
    if (!this.#registry.entries().some((entry) => this.#registry.displayedTaskId(entry.action.id) === key)) return;
    const live = (item: T3Thread): LiveTaskRecord => ({ taskId: key, ownerClientId: "t3", revision: 0,
      status: threadStatus(item), freshness: "fresh", facts: { isActive: false, waitingOnApproval: false, waitingOnUserInput: false, hasUnreadTurn: false } });
    const notification = taskTransitionNotification(live(previous), live(item), this.#appearance, item.title);
    // Marking a read completion unread only rewinds lastVisitedAt. Keep its
    // unread appearance, but do not announce the same completion again.
    if (notification?.status === "done" && threadStatus(previous) === "idle"
      && timestamp(item.latestRunCompletedAt) <= timestamp(previous.latestRunCompletedAt)) return;
    if (notification) this.notifier.notify(notification);
  }
  #snapshot(settings: TaskKeySettings) {
    const environment = this.#environmentId;
    // Share the full-history projection across every key and inspector until
    // the next render. Settled history must not be scanned once per key.
    if (!this.#projection) {
      const visible = scopedProjectIds(this.#sidebarScope, this.#projects, environment, this.#scratchRoot);
      const feed = taskFeed(this.#threads.values(), this.#projects, environment, "pinned-projects", visible);
      const listed = new Set(feed.map((item) => item.id));
      const live = new Map<TaskId, { freshness: "fresh" | "stale"; status: ReturnType<typeof threadStatus> }>();
      const goals = new Map<TaskId, boolean>();
      for (const item of this.#threads.values()) {
        const key = taskKey(environment, item.id);
        if (!listed.has(key)) continue;
        live.set(key, { freshness: this.#online ? "fresh" : "stale", status: threadStatus(item) });
        goals.set(key, record(item.goal).status === "active");
      }
      this.#projection = { feed, live, goals };
    }
    const { live, goals } = this.#projection;
    const feed = settings.taskSource === "tasks"
      ? this.#projection.feed.filter((item) => !item.pinned).map((item) => ({ ...item, source: "tasks" as const }))
      : this.#projection.feed;
    return createKeySnapshot({ settings: { ...settings, moveActiveUnreadThreadsToTop: this.#appearance.moveActiveUnreadThreadsToTop }, appearance: this.#appearance,
      catalog: this.#hasSnapshot ? { state: this.#online ? "fresh" : "stale", feed } : { state: this.#connecting ? "cold" : "unavailable", feed: null },
      desktopState: this.#online ? "online" : "offline", liveByTaskId: live, now: Date.now(),
      ongoingGoalByTaskId: goals,
      highlightedTaskIds: new Set([...this.#highlighted].filter(([, until]) => until > Date.now()).map(([key]) => key)),
    });
  }
  #modelInput(entry: ModelEntry): ModelKeyRenderInput {
    const active = this.#target();
    const selection = record(active?.modelSelection);
    const model = this.#catalog.find((model) => model.model === entry.settings.model);
    return { settings: entry.settings, modelLabel: model?.slug ?? savedModelSlug(entry.settings.model),
      offline: !this.#online, active: this.#online && !!model && selection.instanceId === model.instanceId && selection.model === model.slug
        && String(selections(selection.options).find((item) => item.id === model.effortId)?.value ?? model.defaultReasoningEffort) === entry.settings.effort };
  }
  #render(): void {
    this.#projection = null;
    this.#recent = undefined;
    this.#registry.render((settings) => this.#snapshot(settings));
    if (!this.#online) this.#stopWindowPoll();
    else if (this.#options.readWindow && !this.#windowPoll && (this.#models.size || this.#fast.size)) {
      this.#windowPoll = setInterval(() => { void this.#refreshWindow(); }, 1_500);
      void this.#refreshWindow();
    }
    this.#renderModelControls();
  }
  #renderModelControls(): void {
    for (const entry of this.#models.values()) entry.animator.render(this.#modelInput(entry));
    if (this.#fast.size) {
      const fast = this.#fastOption();
      const state = fast ? fast.enabled ? "fast" : "standard" : "unknown";
      for (const animator of this.#fast.values()) animator.render({ state, offline: !this.#online, signature: `${state}:${this.#online}` });
    }
    this.#sendInspectors();
  }
  #sendInspectors(): void {
    for (const id of this.#inspectors) {
      const model = this.#models.get(id);
      if (model) void this.send({ type: "fingertip-model-state", actionId: id, models: this.#catalog.map((entry) => ({ model: entry.model, displayName: entry.displayName, defaultReasoningEffort: entry.defaultReasoningEffort, isDefault: entry.isDefault, supportedReasoningEfforts: entry.supportedReasoningEfforts.map((effort) => ({ ...effort })) })),
        loading: this.#connecting, error: this.#error || null, ...modelKeyPreviews(this.#modelInput(model)), activeThreadId: this.#target()?.id ?? null,
        ...(this.#options.readWindow && this.#online ? { t3Target: this.#window.kind } : {}) }).catch(() => undefined);
      const task = this.#registry.get(id);
      if (task) void this.send({ type: "fingertip-state", actionId: id, preview: renderSnapshotDataUrl(this.#snapshot(task.settings)), appearance: this.#appearance,
        customSounds: this.#customSounds, connection: { code: this.#online ? "ready" : "offline", label: this.#error || "T3 Code connected", appVersion: this.#client?.version ?? "", codexVersion: "", retrySeconds: this.#retry ? 5 : 0 },
      }).catch(() => undefined);
      void this.send({ type: "fingertip-t3-state", actionId: id, connected: this.#online,
        needsPairing: this.#needsPairing, pairingError: this.#pairError, configured: !!this.#serverAddress, serverAddress: this.#serverAddress, pairing: this.#pairing,
        message: this.#pairing ? "Connecting…" : this.#error || "T3 Code connected" }).catch(() => undefined);
    }
  }
  #threadForKey(key: TaskId | null): T3Thread | undefined {
    if (!key || !this.#client) return undefined;
    return [...this.#threads.values()].find((item) => taskKey(this.#client!.environmentId, item.id) === key);
  }
  #clearGesture(id: string): void {
    const gesture = this.#gestures.get(id); if (gesture) clearTimeout(gesture.timer);
    const tap = this.#taps.get(id); if (tap) clearTimeout(tap.timer);
    this.#gestures.delete(id); this.#taps.delete(id);
  }
  keyDown(id: string): void {
    const tap = this.#taps.get(id);
    const taskId = tap?.taskId ?? this.#registry.displayedTaskId(id);
    this.#clearGesture(id);
    const gesture: Gesture = { taskId, double: !!tap, held: false, timer: setTimeout(() => {
      gesture.held = true;
      void this.#operateKey(id, taskId, true);
    }, 600) };
    this.#gestures.set(id, gesture);
  }
  async keyUp(id: string): Promise<void> {
    const gesture = this.#gestures.get(id); if (!gesture) return;
    clearTimeout(gesture.timer); this.#gestures.delete(id);
    if (gesture.held) return;
    if (gesture.double && gesture.taskId) {
      if (this.#highlighted.has(gesture.taskId)) this.#highlighted.delete(gesture.taskId);
      else this.#highlighted.set(gesture.taskId, Date.now() + 15 * 60_000);
      this.#render(); return;
    }
    this.#taps.set(id, { taskId: gesture.taskId, timer: setTimeout(() => {
      this.#taps.delete(id); void this.#operateKey(id, gesture.taskId, false);
    }, 300) });
  }
  async #operateKey(id: string, key: TaskId | null, unread: boolean): Promise<void> {
    try {
      const item = this.#threadForKey(key);
      if (!item || !this.#online || !this.#client) throw new Error("Unavailable thread.");
      if (unread) await this.#client.rpc("orchestration.dispatchCommand", { type: "thread.mark-unread", commandId: randomUUID(), threadId: item.id });
      else await this.#options.openThread(threadLink(this.#client.environmentId, item.id));
    } catch { await this.#registry.get(id)?.action.showAlert().catch(() => undefined); }
  }
  async refreshModelCatalog(): Promise<void> {
    const client = this.#client; if (!client) return;
    try {
      const config = await client.rpc("server.getConfig", {});
      if (client === this.#client) {
        const scratchRoot = record(config).scratchWorkspaceRoot;
        this.#scratchRoot = typeof scratchRoot === "string" ? scratchRoot : null;
        this.#catalog = modelsFromConfig(config); this.#render();
      }
    } catch { if (client === this.#client) { this.#catalog = []; this.#error = "Could not load T3 models. Check access or reconnect."; this.#render(); } }
  }
  async #setSelection(item: T3Thread, model: T3Model, options: { id: string; value: string | boolean }[]): Promise<boolean> {
    const client = this.#client; if (!client || !this.#online) return false;
    await client.rpc("orchestration.dispatchCommand", { type: "thread.model-selection.set", commandId: randomUUID(), threadId: item.id,
      modelSelection: { instanceId: model.instanceId, model: model.slug, options } });
    if (client !== this.#client || !this.#online) return false;
    let confirmed: Record<string, unknown> | undefined;
    if (client.shellThreadFamilies) {
      // Read back just the shell, without downloading a long transcript.
      const family = record(await client.rpc("orchestration.getThreadFamily", { threadId: item.id }));
      confirmed = records(family.threads).find((row) => row.id === item.id);
    } else {
      const snapshot = record(await client.http(`/api/orchestration/threads/${encodeURIComponent(item.id)}/bounded`));
      confirmed = record(record(snapshot.projection).thread);
    }
    if (client !== this.#client || !this.#online || !confirmed || (confirmed.id !== undefined && confirmed.id !== item.id)) return false;
    const selected = record(confirmed.modelSelection);
    if (selected.instanceId !== model.instanceId || selected.model !== model.slug
      || !options.every((option) => selections(selected.options).some((current) => current.id === option.id && current.value === option.value))) return false;
    // The shell notification may follow the readback. Never overwrite an
    // intervening update or resurrect a thread that has since been removed.
    if (this.#threads.get(item.id) === item) {
      this.#threads.set(item.id, { ...item, modelSelection: selected });
      this.#recent = undefined;
      this.#renderModelControls();
    }
    return true;
  }
  async pressModelKey(id: string): Promise<boolean> {
    const entry = this.#models.get(id);
    if (!entry || !this.#online) return false;
    const { model: key, effort } = entry.settings;
    const item = await this.#refreshWindow(true);
    if (!item || this.#models.get(id) !== entry || this.#target() !== item) return false;
    const model = this.#catalog.find((candidate) => candidate.model === key);
    if (!model || (model.supportedReasoningEfforts.length ? !model.supportedReasoningEfforts.some((value) => value.reasoningEffort === effort) : effort !== "")) return false;
    const success = await this.#setSelection(item, model, modelOptions(model, record(item.modelSelection).options, effort));
    if (success && this.#target()?.id === item.id && entry.settings.model === key && entry.settings.effort === effort) {
      entry.animator.confirm();
    }
    return success;
  }
  #fastOption() {
    const item = this.#target(); if (!item) return null;
    const selection = record(item.modelSelection);
    const model = this.#catalog.find((model) => model.instanceId === selection.instanceId && model.slug === selection.model);
    if (!model) return null;
    const descriptor = model.descriptors.find((option) => option.id === "fastMode" && option.type === "boolean")
      ?? model.descriptors.find((option) => option.id === "serviceTier" && records(option.options).some((choice) => choice.id === "priority")
        && records(option.options).some((choice) => choice.id === "default"));
    if (!descriptor) return null;
    const id = String(descriptor.id);
    const value = selections(selection.options).find((option) => option.id === id)?.value ?? descriptor.currentValue;
    return { item, model, id, enabled: id === "fastMode" ? value === true : value === "priority" };
  }
  async pressFastMode(): Promise<boolean> {
    const item = await this.#refreshWindow(true);
    const fast = this.#fastOption(); if (!fast || fast.item !== item || !this.#online) return false;
    const options = selections(record(fast.item.modelSelection).options).filter((option) => option.id !== fast.id);
    options.push({ id: fast.id, value: fast.id === "fastMode" ? !fast.enabled : fast.enabled ? "default" : "priority" });
    try { return await this.#setSelection(fast.item, fast.model, options); } catch { return false; }
  }
}
