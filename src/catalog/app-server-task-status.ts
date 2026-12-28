import { lstat } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { deriveTaskStatus, projectStatusSnapshot, toTaskLiveFacts, type TaskStatus } from "../status/task-status-projector.ts";
import type { TaskId } from "./catalog-projection.ts";

export interface AppServerTaskStatus {
  readonly taskId: TaskId;
  readonly readRevision: string;
  readonly status: TaskStatus;
  readonly freshness: "fresh";
  readonly needsTurnStatus: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnreadPosition(value: unknown): boolean {
  return isRecord(value) && (value.type === "threadStart"
    || (value.type === "turn" && typeof value.turnId === "string" && value.turnId.length > 0));
}

export function confirmsUnread(value: unknown): boolean {
  return isRecord(value) && isRecord(value.readState) && isUnreadPosition(value.readState.firstUnread);
}

// Only the app server's per-thread receipt is authoritative here. Missing
// receipts (including older servers) must not turn a disconnected key green.
export function projectAppServerStatus(
  taskId: TaskId, runtime: unknown, readStates: unknown,
): AppServerTaskStatus | undefined {
  if (!isRecord(readStates)) return undefined;
  const receipt = readStates[taskId];
  if (!isRecord(receipt) || typeof receipt.revision !== "string"
    || receipt.revision.length === 0 || receipt.revision.length > 256
    || (receipt.firstUnread !== null && !isUnreadPosition(receipt.firstUnread))) return undefined;
  try {
    const projection = projectStatusSnapshot({
      threadRuntimeStatus: runtime, hasUnreadTurn: receipt.firstUnread !== null, requests: [],
    });
    return Object.freeze({
      taskId, readRevision: receipt.revision, freshness: "fresh",
      status: deriveTaskStatus(toTaskLiveFacts(projection)),
      needsTurnStatus: projection.runtime.type === "notLoaded",
    });
  } catch {
    // Unknown optional status data shouldn't invalidate the navigable catalog.
    return undefined;
  }
}

// A second app server reports desktop threads as notLoaded. In 26.1218 even
// thread/turns/list maps another process's running turn to "interrupted".
// The paginated history index retains the actual inProgress state.
export async function readTurnActivity(
  codexDirectory: string, ids: readonly TaskId[],
): Promise<ReadonlyMap<TaskId, boolean>> {
  const activity = new Map<TaskId, boolean>();
  if (ids.length === 0) return activity;
  const file = path.join(codexDirectory, "thread_history_1.sqlite");
  const [directory, index] = await Promise.all([lstat(codexDirectory), lstat(file)]);
  const uid = process.getuid?.();
  if (!directory.isDirectory() || directory.uid !== uid || !index.isFile() || index.uid !== uid
    || (directory.mode & 0o022) !== 0 || (index.mode & 0o022) !== 0) {
    throw new Error("untrusted turn index");
  }

  const db = new DatabaseSync(file, { readOnly: true });
  try {
    // At most 500 catalog ids. One indexed lookup per id in a single snapshot,
    // with no conversation items, prompts or replies in the result.
    const rows = db.prepare(`
      SELECT ids.value AS id, (
        SELECT status FROM thread_turns WHERE thread_id = ids.value
        ORDER BY rollout_ordinal DESC LIMIT 1
      ) AS status FROM json_each(?) AS ids
    `).all(JSON.stringify(ids));
    for (const { id, status } of rows) {
      if (typeof id !== "string") continue;
      if (status === "inProgress") activity.set(id as TaskId, true);
      if (status === "completed" || status === "interrupted" || status === "failed") activity.set(id as TaskId, false);
    }
    return activity;
  } finally {
    db.close();
  }
}
