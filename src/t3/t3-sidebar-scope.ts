import { readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Database } from "@jsprismarine/leveldb";

export interface T3SidebarScope {
  keys: string[];
  mode: string;
  overrides: Record<string, string>;
}

function decodeScope(value: Buffer | null, settings: Record<string, unknown>): T3SidebarScope | null {
  if (!value) return null;
  if (value[0] !== 0 && value[0] !== 1) throw new Error("Unsupported T3 sidebar setting.");
  const ui = JSON.parse(value.subarray(1).toString(value[0] === 0 ? "utf16le" : "latin1"));
  const keys = ui.sidebarProjectScopeKeys ?? [ui.sidebarProjectScopeKey];
  if (!Array.isArray(keys)) throw new Error("Invalid T3 project filter.");
  const selected = keys.filter((key): key is string => typeof key === "string" && key.length > 0);
  return selected.length ? { keys: selected, mode: String(settings.sidebarProjectGroupingMode ?? "repository"),
    overrides: (settings.sidebarProjectGroupingOverrides ?? {}) as Record<string, string> } : null;
}

// T3's project selection belongs to its desktop profile, outside the server's shell snapshot.
// Read just its UI preference, without locking or writing to the running Chromium database.
export function localSidebarScopeReader(home = os.homedir(), base = process.env.T3CODE_HOME || path.join(home, ".t3")) {
  const localHome = path.join(home, ".t3");
  const profile = path.resolve(base) === localHome ? path.join(home, "Library/Application Support/t3code-v2")
    : path.join(base, "electron-profile");
  const directory = path.join(profile, "Local Storage/leveldb");
  const settingsFile = path.join(base, "userdata/client-settings.json");
  const uiKey = Buffer.from("_t3code://app\0\x01t3code:ui-state:v1", "latin1");
  let signature = "";
  let cached: T3SidebarScope | null = null;
  return async (environmentId: string): Promise<T3SidebarScope | null> => {
    const localId = await readFile(path.join(base, "userdata/environment-id"), "utf8").catch(() => "");
    if (localId.trim() !== environmentId) return null;
    const files = (await readdir(directory)).filter(name => /^\d+\.log$|^MANIFEST-|^CURRENT$/.test(name)).sort();
    const settingsStat = await stat(settingsFile).catch(() => null);
    const versions = await Promise.all(files.map(async name => {
      const file = await stat(path.join(directory, name));
      return [name, file.size, file.mtimeMs];
    }));
    const current = JSON.stringify([environmentId, settingsStat?.mtimeMs, versions]);
    if (signature === current) return cached;
    const settings = settingsStat ? JSON.parse(await readFile(settingsFile, "utf8")) : {};
    const db = await Database.open(directory, { readOnly: true, createIfMissing: false,
      onCorruption() { throw new Error("T3 sidebar settings are being updated."); } });
    try {
      const scope = decodeScope(db.get(uiKey), settings);
      if (JSON.stringify(scope) !== JSON.stringify(cached)) cached = scope;
      signature = current;
      return cached;
    } finally { await db.close(); }
  };
}

function normalizedPath(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(trimmed)) {
    const windows = trimmed.replaceAll("/", "\\").toLowerCase();
    return /^[a-z]:\\$/.test(windows) ? windows : windows.replace(/\\+$/, "");
  }
  return trimmed.replace(/\/+$/, "") || trimmed;
}

export function scopedProjectIds(scope: T3SidebarScope | null, projects: Map<string, Record<string, unknown>>,
  environmentId: string, scratchRoot: string | null): Set<string> | null {
  if (!scope) return null;
  const selected = new Set(scope.keys);
  const matching = new Map<string, { ids: string[]; active: boolean }>();
  const archivedKeys = new Set<string>();
  const scratchPath = normalizedPath(scratchRoot);
  for (const [id, project] of projects) {
    const cwd = normalizedPath(project.workspaceRoot);
    const physical = environmentId + ":" + cwd;
    const mode = scope.overrides[physical] ?? scope.mode;
    const identity = project.repositoryIdentity as { canonicalKey?: string; origin?: { canonicalKey?: string }; rootPath?: string } | null;
    const repo = identity?.origin?.canonicalKey ?? identity?.canonicalKey;
    let group = mode === "separate" || !repo ? physical : repo;
    if (mode === "repository_path" && repo && identity?.rootPath) {
      const root = normalizedPath(identity.rootPath);
      const separator = cwd.includes("\\") ? "\\" : "/";
      const prefix = root.endsWith(separator) ? root : root + separator;
      if (cwd.startsWith(prefix) && cwd !== root) group = repo + "::" + cwd.slice(prefix.length).replaceAll("\\", "/");
    }
    const scratch = project.isScratch === true || (!!scratchPath && cwd === scratchPath);
    const key = scratch ? "\0no-project" : group;
    const aliases = scratch ? [key, group, physical] : [key];
    if (!aliases.some(alias => selected.has(alias))) continue;
    const match = matching.get(key) ?? { ids: [], active: false };
    match.ids.push(id);
    if (!project.archivedAt) match.active = true;
    matching.set(key, match);
    if (project.archivedAt) for (const alias of aliases) archivedKeys.add(alias);
  }
  const visible = new Set([...matching.values()].filter(group => group.active).flatMap(group => group.ids));
  // T3 treats a selection consisting solely of archived project groups as All projects.
  if (!visible.size && scope.keys.every(key => archivedKeys.has(key))) return null;
  return visible;
}
