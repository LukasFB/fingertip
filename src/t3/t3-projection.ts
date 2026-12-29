import type { TaskId } from "../catalog/catalog-projection.ts";
import type { CatalogTask } from "../catalog/task-feed.ts";
import type { ModelCatalogEntry } from "../models/model-catalog.ts";
import type { TaskStatus } from "../status/task-status-projector.ts";
import { record, records } from "./t3-client.ts";
import { t3ProjectColor } from "./t3-project-color.ts";

export interface T3Thread extends Record<string, unknown> { id: string; title: string; projectId: string }
export function thread(value: unknown): T3Thread {
  const item = record(value);
  if (typeof item.id !== "string" || !item.id || item.id.length > 4096
    || typeof item.title !== "string" || typeof item.projectId !== "string") throw new Error("Invalid T3 thread.");
  return item as T3Thread;
}
export function timestamp(value: unknown): number { return typeof value === "string" ? Date.parse(value) || 0 : 0; }
export function isSubagent(item: T3Thread): boolean {
  return record(item.lineage).relationshipToParent === "subagent";
}
export function eligible(item: T3Thread): boolean {
  return !item.deletedAt && !item.archivedAt && !isSubagent(item);
}
export function activeThread(threads: Iterable<T3Thread>): T3Thread | null {
  // Server-only clients report a separate open clock. lastVisitedAt is
  // the read watermark and can even go backwards on "mark unread".
  let opened: T3Thread | null = null;
  let visited: T3Thread | null = null;
  let latestOpen = 0;
  let latestVisit = 0;
  let hasOpens = false;
  for (const item of threads) {
    if (!eligible(item)) continue;
    const time = record(item.opens).openedAt;
    if (item.opens !== undefined) hasOpens = true;
    if (typeof time === "number" && Number.isFinite(time) && time > 0) {
      if (time > latestOpen) { opened = item; latestOpen = time; }
      else if (time === latestOpen) opened = null;
    }
    if (!hasOpens) {
      const read = timestamp(item.lastVisitedAt);
      if (read > latestVisit) { visited = item; latestVisit = read; }
      else if (read === latestVisit) visited = null;
    }
  }
  return hasOpens ? opened : visited;
}
export function threadStatus(item: T3Thread): TaskStatus {
  const request = record(item.pendingRuntimeRequest);
  if (request.kind) return ["command", "file-read", "file-change", "file", "permission", "command_execution", "file_change", "permissions"].includes(String(request.kind))
    || String(request.kind).includes("approval") ? "confirmation" : "waiting";
  // Runtime waits and completion-holding background work belong to Working;
  // only an explicit runtime request above means the user needs to respond.
  if (inWorkingShelf(item)) return "working";
  if (item.status === "failed") return "waiting";
  if (item.status === "completed" && timestamp(item.latestRunCompletedAt) > timestamp(item.lastVisitedAt)) return "done";
  return "idle";
}
export function taskKey(environmentId: string, id: string): TaskId {
  return `t3:${encodeURIComponent(environmentId)}:${encodeURIComponent(id)}` as TaskId;
}
export function threadLink(environmentId: string, id: string): string {
  return `t3code://threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(id)}`;
}
function inWorkingShelf(item: T3Thread): boolean {
  return !record(item.pendingRuntimeRequest).kind
    && (["preparing", "queued", "starting", "running", "waiting"].includes(String(item.status))
      || records(item.pendingBackgroundTasks).some((task) => task.awaited === true
        || task.kind === "subagent" || task.kind === "background_task"));
}
function sidebarTime(item: T3Thread): number {
  return inWorkingShelf(item)
    ? Math.max(timestamp(item.createdAt), timestamp(item.latestUserAuthoredMessageAt === undefined
      ? item.latestRunRequestedAt : item.latestUserAuthoredMessageAt))
    : Math.max(timestamp(item.createdAt), timestamp(item.unsettledAt),
      timestamp(item.latestRunRequestedAt), timestamp(item.latestRunCompletedAt));
}
export function taskFeed(threads: Iterable<T3Thread>, projects: Map<string, Record<string, unknown>>, environmentId: string, source: string, visibleProjects: ReadonlySet<string> | null = null): CatalogTask[] {
  // Side chats live inside their parent in T3, even when they are unsettled.
  // Listing them here consumes key slots before the Working shelf.
  const items = [...threads].filter((item) => (!visibleProjects || visibleProjects.has(item.projectId)) && eligible(item) && record(item.lineage).sideChat !== true
    && !item.settledAt && item.settledOverride !== "settled"
    && timestamp(item.snoozedUntil) <= Date.now());
  items.sort((a, b) => {
    const pinned = Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt));
    if (pinned) return pinned;
    if (a.pinnedAt) {
      if (a.pinOrderKey && b.pinOrderKey && a.pinOrderKey !== b.pinOrderKey) return String(a.pinOrderKey).localeCompare(String(b.pinOrderKey));
      return timestamp(b.latestUserAuthoredMessageAt ?? b.createdAt) - timestamp(a.latestUserAuthoredMessageAt ?? a.createdAt)
        || a.id.localeCompare(b.id);
    }
    // T3's inbox comes before its Working shelf. Inbox returns use completion
    // time, while the Working shelf keeps send order, not run activity order.
    return Number(inWorkingShelf(a)) - Number(inWorkingShelf(b)) || sidebarTime(b) - sidebarTime(a)
      || a.id.localeCompare(b.id);
  });
  return items.filter((item) => source !== "tasks" || !item.pinnedAt).map((item) => {
    const project = projects.get(item.projectId);
    const projectColor = t3ProjectColor(project);
    return {
      id: taskKey(environmentId, item.id), title: item.title, createdAt: timestamp(item.createdAt),
      activityAt: timestamp(item.latestRunCompletedAt ?? item.latestRunStartedAt ?? item.updatedAt),
      source: source === "tasks" ? "tasks" : "pinned-projects",
      ...(item.pinnedAt ? { pinned: true as const } : {}),
      projectLabel: String(project?.title ?? project?.name ?? "T3 Code"),
      ...(projectColor === undefined ? {} : { projectColor }),
    };
  });
}
export function selections(value: unknown): { id: string; value: string | boolean }[] {
  if (Array.isArray(value)) return records(value).filter((item) => typeof item.id === "string"
    && (typeof item.value === "string" || typeof item.value === "boolean")) as { id: string; value: string | boolean }[];
  return Object.entries(record(value)).filter((entry): entry is [string, string | boolean] =>
    typeof entry[1] === "string" || typeof entry[1] === "boolean").map(([id, value]) => ({ id, value }));
}
export interface T3Model extends ModelCatalogEntry {
  instanceId: string; slug: string; descriptors: Record<string, unknown>[]; effortId: string;
}

// Before the catalog arrives, the saved [instanceId, slug] still identifies the model.
export function savedModelSlug(model: string): string {
  if (!model.startsWith("[")) return model;
  try {
    const saved: unknown = JSON.parse(model);
    if (Array.isArray(saved) && saved.length === 2 && typeof saved[1] === "string") return saved[1];
  } catch { /* Fall back to the original label for non-JSON model names. */ }
  return model;
}

export function modelsFromConfig(value: unknown): T3Model[] {
  return records(record(value).providers).flatMap((provider) => {
    if (typeof provider.instanceId !== "string" || provider.status === "disabled" || provider.availability === "unavailable") return [];
    return records(provider.models).flatMap((model) => {
      if (typeof model.slug !== "string") return [];
      const descriptors = records(record(model.capabilities).optionDescriptors);
      const reasoning = descriptors.find((option) => ["reasoningEffort", "reasoning_effort", "reasoning"].includes(String(option.id)) && option.type === "select");
      const choices = records(reasoning?.options).filter((choice) => typeof choice.id === "string");
      return [{
        model: JSON.stringify([provider.instanceId, model.slug]), instanceId: String(provider.instanceId), slug: model.slug,
        displayName: `${provider.displayName ?? provider.instanceId} · ${model.name ?? model.slug}`,
        defaultReasoningEffort: String(reasoning?.currentValue ?? choices.find((choice) => choice.isDefault)?.id ?? choices[0]?.id ?? ""),
        supportedReasoningEfforts: choices.map((choice) => ({ reasoningEffort: String(choice.id), description: String(choice.description ?? choice.label ?? "") })),
        isDefault: model.isDefault === true, descriptors, effortId: String(reasoning?.id ?? "reasoningEffort"),
      }];
    });
  });
}
export function modelOptions(model: T3Model, current: unknown, effort: string): { id: string; value: string | boolean }[] {
  const options = selections(current).filter((option) => model.descriptors.some((descriptor) => descriptor.id === option.id
    && (descriptor.type === "boolean" ? typeof option.value === "boolean" : records(descriptor.options).some((choice) => choice.id === option.value))));
  return [...options.filter((option) => option.id !== model.effortId), ...(effort ? [{ id: model.effortId, value: effort }] : [])];
}
