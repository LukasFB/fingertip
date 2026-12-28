import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { projectAppServerStatus, readTurnActivity } from "../../src/catalog/app-server-task-status.ts";
import { parseTaskId } from "../../src/catalog/catalog-projection.ts";

const first = parseTaskId("00000000-0000-4000-8000-000000000001");
const second = parseTaskId("00000000-0000-4000-8000-000000000002");
const third = parseTaskId("00000000-0000-4000-8000-000000000003");

test("turn activity reads only the newest header of requested threads, including changes in the WAL", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fingertip-turns-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(directory, "thread_history_1.sqlite"));
  try {
    db.exec(`PRAGMA journal_mode = WAL;
      CREATE TABLE thread_turns (thread_id TEXT, rollout_ordinal INTEGER, status TEXT);
      CREATE UNIQUE INDEX turn_order ON thread_turns (thread_id, rollout_ordinal);`);
    const insert = db.prepare("INSERT INTO thread_turns VALUES (?, ?, ?)");
    insert.run(first, 9, "inProgress");
    insert.run(first, 1, "completed");
    insert.run(second, 2, "interrupted");
    insert.run(second, 1, "inProgress");
    insert.run(third, 1, "completed");
    assert.deepEqual(await readTurnActivity(directory, [first, second]), new Map([[first, true], [second, false]]));
    insert.run(first, 10, "completed");
    insert.run(second, 3, "unknown");
    assert.deepEqual(await readTurnActivity(directory, [first, second]), new Map([[first, false]]));
  } finally {
    db.close();
  }
});

test("turn activity refuses symlinks and never creates a missing index", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "fingertip-turns-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await assert.rejects(readTurnActivity(directory, [first]), { code: "ENOENT" });
  await symlink("other.sqlite", path.join(directory, "thread_history_1.sqlite"));
  await assert.rejects(readTurnActivity(directory, [first]), /untrusted turn index/);
});

test("only valid task-specific receipts are used and explicit runtime flags take precedence", () => {
  const receipt = { revision: "opaque", firstUnread: { type: "turn", turnId: "turn-1" } };
  const idle = { type: "idle" };
  for (const invalid of [null, {}, { [second]: receipt }, { [first]: { revision: "opaque" } },
    { [first]: { ...receipt, revision: "" } }, { [first]: { ...receipt, firstUnread: { type: "future" } } }]) {
    assert.equal(projectAppServerStatus(first, idle, invalid), undefined);
  }
  assert.equal(projectAppServerStatus(first, idle, { [first]: receipt })?.status, "done");
  assert.equal(projectAppServerStatus(first, { type: "active", activeFlags: ["waitingOnApproval"] },
    { [first]: receipt })?.status, "confirmation");
  assert.equal(projectAppServerStatus(first, { type: "active", activeFlags: ["waitingOnUserInput"] },
    { [first]: receipt })?.status, "waiting");
});
