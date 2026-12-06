import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { localSidebarScopeReader, scopedProjectIds } from "../../src/t3/t3-sidebar-scope.ts";
import { taskFeed, thread } from "../../src/t3/t3-projection.ts";

test("the paired desktop filter follows current Chromium values, including clearing a legacy selection", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "fingertip-scope-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const base = path.join(home, ".t3");
  const config = path.join(base, "userdata");
  await mkdir(config, { recursive: true });
  await writeFile(path.join(config, "environment-id"), "local\n");
  const read = localSidebarScopeReader(home, base);
  const dir = path.join(home, "Library/Application Support/t3code-v2/Local Storage/leveldb");
  // Keep the fixture writer in its own Node process like the Electron profile owner.
  const put = (state: unknown, utf16 = false) => {
    const value = Buffer.concat([Buffer.from([utf16 ? 0 : 1]), Buffer.from(JSON.stringify(state), utf16 ? "utf16le" : "latin1")]);
    execFileSync(process.execPath, ["-", dir, value.toString("base64")], { input: `
      import { Database } from "@jsprismarine/leveldb";
      const db = await Database.open(process.argv[2]);
      db.put(Buffer.from("_t3code://app\\0\\x01t3code:ui-state:v1", "latin1"), Buffer.from(process.argv[3], "base64"));
      await db.close();
    ` });
  };
  put({ sidebarProjectScopeKey: "repo-a" });
  assert.deepEqual((await read("local"))?.keys, ["repo-a"]);
  assert.equal(await read("unrelated"), null);
  put({ sidebarProjectScopeKeys: ["Krönner", "repo-b"] }, true);
  assert.deepEqual((await read("local"))?.keys, ["Krönner", "repo-b"]);
  await writeFile(path.join(config, "client-settings.json"), JSON.stringify({ sidebarProjectGroupingMode: "separate" }));
  assert.equal((await read("local"))?.mode, "separate");
  put({ sidebarProjectScopeKeys: [], sidebarProjectScopeKey: "repo-a" });
  assert.equal(await read("local"), null);
});

test("project filtering precedes pinned and unpinned positions, with repository paths and scratch groups", () => {
  const projects = new Map<string, Record<string, unknown>>([
    ["skip", { workspaceRoot: "/hide", repositoryIdentity: { canonicalKey: "hidden" } }],
    ["checkout", { workspaceRoot: "/work", repositoryIdentity: { canonicalKey: "fork", origin: { canonicalKey: "repo" } } }],
    ["nested", { workspaceRoot: "/other/frontend", repositoryIdentity: { canonicalKey: "repo", rootPath: "/other" } }],
    ["local", { workspaceRoot: "/local" }],
    ["scratch", { workspaceRoot: "/scratch" }],
  ]);
  const scope = { keys: ["repo", "repo::frontend", "env:/local", "\0no-project"], mode: "repository",
    overrides: { "env:/other/frontend": "repository_path" } };
  const threads = [...projects.keys()].map(projectId => thread({ id: projectId, title: projectId, projectId,
    pinnedAt: ["skip", "checkout"].includes(projectId) ? "2026-10-01" : null }));
  const ids = scopedProjectIds(scope, projects, "env", "/scratch");
  const ranked = (source: string) => taskFeed(threads, projects, "env", source, ids).map(item => item.title);
  assert.deepEqual(ranked("pinned-projects"), ["checkout", "local", "nested", "scratch"]);
  assert.deepEqual(ranked("tasks"), ["local", "nested", "scratch"]);
  assert.deepEqual(scopedProjectIds({ ...scope, keys: ["another-env:/only"] }, projects, "env", null), new Set());
  assert.equal(scopedProjectIds(null, projects, "env", null), null);
});
