import { watch, type FSWatcher, promises as fs } from "node:fs";
import path from "node:path";
import { currentScanRoots, getLocalScanState, scanLocalMedia } from "./scanner";
import { isSkippedDir } from "./parse";
import { Coalescer, isIgnoredPath, isRelevantFileName, snapshotChanged, unsettledFiles, watchSettings, type WatchSettings } from "./watch-rules";

/**
 * Picks up new, changed and removed files in the local media folders without
 * waiting for the hourly rescan. A change starts a short countdown; when the
 * folder has been quiet (and no file is still being written) the normal local
 * scan runs, which also runs channel automation and refreshes schedules.
 *
 * Two layers, because inotify only sees changes made inside this machine:
 *  1. inotify watchers on the folders that hold media (events arrive at once).
 *  2. A cheap look at folder modified-times every few minutes. A folder's own
 *     modified-time changes when something is added or removed in it, even
 *     when the change came over SMB or from another computer.
 * The scheduled rescan (LOCAL_MEDIA_SCAN_MINUTES) stays on as a last resort.
 *
 * Set LOCAL_WATCH=false to turn the watcher off and use only the scheduled rescan.
 */

const TAG = "[LocalMedia]";
/** Folders watched below each library root: root(0) / show or channel(1) / season or video(2) / extra(3). */
const WATCH_DEPTH = 3;

type Holder = {
  started: boolean;
  settings: WatchSettings;
  watchers: Map<string, { root: string; w: FSWatcher }>;
  snapshot: Map<string, number> | null;
  roots: string[];
  coalescer: Coalescer | null;
  pollTimer: NodeJS.Timeout | null;
  pending: Map<string, string>;
  events: number;
  reason: string;
  running: boolean;
  dirty: boolean;
  deferrals: number;
  limitWarned: boolean;
  chain: Promise<unknown>;
};

/* Same pattern as the scanner: the custom server and the Next route bundle load this file separately. */
const g = globalThis as unknown as { __tfsLocalWatch?: Holder };
const h: Holder = (g.__tfsLocalWatch ??= {
  started: false,
  settings: watchSettings(),
  watchers: new Map(),
  snapshot: null,
  roots: [],
  coalescer: null,
  pollTimer: null,
  pending: new Map(),
  events: 0,
  reason: "",
  running: false,
  dirty: false,
  deferrals: 0,
  limitWarned: false,
  chain: Promise.resolve(),
});

export function getLocalWatchState() {
  return { enabled: h.settings.enabled, folders: [...h.roots], watchedDirs: h.watchers.size, scanPending: Boolean(h.coalescer?.pending), scanning: h.running };
}

function note(rel: string, root: string) {
  if (h.pending.size < 500) h.pending.set(rel, root);
}

function trigger(why: string) {
  h.events++;
  if (!h.reason) h.reason = why;
  h.coalescer?.touch();
}

function inotifyLimit(code: string | undefined): boolean {
  return code === "ENOSPC" || code === "EMFILE" || code === "ENFILE";
}

function warnLimit(code: string | undefined) {
  if (h.limitWarned) return;
  h.limitWarned = true;
  console.warn(
    `${TAG} Folder watching ran out of ${code === "ENOSPC" ? "inotify watches (fs.inotify.max_user_watches)" : "open file handles"} after ${h.watchers.size} folders. ` +
      `Folders already being watched keep working; for the rest TwentyFourSeven checks folder times every ${Math.round(h.settings.pollMs / 60_000) || "(disabled)"} min and rescans every LOCAL_MEDIA_SCAN_MINUTES. ` +
      `To fix it, raise fs.inotify.max_user_watches on the Unraid host.`,
  );
}

function closeWatcher(dir: string) {
  const e = h.watchers.get(dir);
  if (!e) return;
  try {
    e.w.close();
  } catch {
    // already closed
  }
  h.watchers.delete(dir);
}

function watchDir(root: string, dir: string, depth: number): void {
  if (h.watchers.has(dir) || h.watchers.size >= h.settings.maxDirs) {
    if (h.watchers.size >= h.settings.maxDirs && !h.limitWarned) {
      h.limitWarned = true;
      console.warn(`${TAG} Watching the first ${h.settings.maxDirs} folders only (LOCAL_WATCH_MAX_DIRS); the rest are covered by the folder-time check and the scheduled rescan.`);
    }
    return;
  }
  let w: FSWatcher;
  try {
    w = watch(dir, { persistent: false }, (event, filename) => void onEvent(root, dir, depth, event, filename));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (inotifyLimit(code)) warnLimit(code);
    return;
  }
  w.on("error", (e) => {
    const code = (e as NodeJS.ErrnoException).code;
    closeWatcher(dir);
    if (inotifyLimit(code)) warnLimit(code);
    // Anything else (folder removed or unmounted): the next folder-time check re-arms it.
  });
  h.watchers.set(dir, { root, w });
}

async function onEvent(root: string, dir: string, depth: number, event: string, filename: string | Buffer | null) {
  try {
    const name = filename ? filename.toString() : "";
    if (!name) return trigger("change");
    const full = path.join(dir, name);
    const rel = path.relative(root, full);
    if (isIgnoredPath(rel)) return;
    let st: Awaited<ReturnType<typeof fs.stat>> | null = null;
    try {
      st = await fs.stat(full);
    } catch {
      // removed or renamed away: still a change worth a scan
    }
    if (st?.isDirectory()) {
      if (event === "rename" && depth < WATCH_DEPTH) await addTree(root, full, depth + 1);
    } else if (st && !isRelevantFileName(name)) {
      return;
    } else if (st) {
      note(full, root);
    } else if (path.extname(name) && !isRelevantFileName(name)) {
      return;
    }
    trigger(rel);
  } catch {
    // never let a watcher callback throw
  }
}

async function readSubdirs(dir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !isSkippedDir(e.name)).map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

async function addTree(root: string, dir: string, depth: number): Promise<void> {
  watchDir(root, dir, depth);
  if (depth >= WATCH_DEPTH) return;
  for (const sub of await readSubdirs(dir)) await addTree(root, sub, depth + 1);
}

/** Folder -> modified time for every folder the watcher cares about, plus whether it could be read. */
async function takeSnapshot(roots: string[]): Promise<Map<string, number>> {
  const snap = new Map<string, number>();
  const visit = async (dir: string, depth: number) => {
    try {
      snap.set(dir, (await fs.stat(dir)).mtimeMs);
    } catch {
      return;
    }
    if (depth >= WATCH_DEPTH) return;
    for (const sub of await readSubdirs(dir)) await visit(sub, depth + 1);
  };
  for (const r of roots) await visit(r, 0);
  return snap;
}

/**
 * Line the watchers up with the folders that are configured right now, and look
 * for changes the watchers missed. Safe to call any time (after a scan, after
 * Settings change, from the poll timer); calls run one after another.
 */
export function syncLocalWatch(opts: { detect?: boolean } = {}): Promise<void> {
  const run = async () => {
    if (!h.started) return;
    const roots = h.settings.enabled ? await currentScanRoots() : [];
    const changedRoots = roots.join("\n") !== h.roots.join("\n");
    if (roots.length === 0) {
      for (const d of [...h.watchers.keys()]) closeWatcher(d);
      h.roots = [];
      h.snapshot = null;
      return;
    }
    const snap = await takeSnapshot(roots);
    // Forget folders that no longer exist or are no longer configured.
    for (const [dir, e] of [...h.watchers]) if (!snap.has(dir) || !roots.includes(e.root)) closeWatcher(dir);
    for (const root of roots) await addTree(root, root, 0);
    const missed = !changedRoots && opts.detect !== false && snapshotChanged(h.snapshot, snap);
    h.snapshot = snap;
    if (changedRoots) {
      h.roots = roots;
      console.log(
        `${TAG} Watching ${roots.length} folder${roots.length === 1 ? "" : "s"} for new files (${h.watchers.size} directories): ${roots.join(", ")}. ` +
          `Changes are picked up after ${Math.round(h.settings.quietMs / 1000)} s of quiet; the scheduled rescan stays on as a backup.`,
      );
    }
    if (missed) trigger("folder listing changed");
  };
  h.chain = h.chain.then(run, run).catch((e) => console.error(`${TAG} watcher sync failed:`, (e as Error).message)) as Promise<unknown>;
  return h.chain as Promise<void>;
}

async function stillWriting(): Promise<boolean> {
  const files: Array<{ path: string; mtimeMs: number }> = [];
  for (const p of h.pending.keys()) {
    try {
      const st = await fs.stat(p);
      if (st.isFile()) files.push({ path: p, mtimeMs: st.mtimeMs });
    } catch {
      // gone again
    }
  }
  return unsettledFiles(files, Date.now(), h.settings.settleMs).length > 0;
}

async function runChangeScan(): Promise<void> {
  const reason = h.reason;
  const events = h.events;
  h.pending.clear();
  h.events = 0;
  h.reason = "";
  h.deferrals = 0;
  h.running = true;
  const t0 = Date.now();
  try {
    console.log(`${TAG} Change detected (${events} event${events === 1 ? "" : "s"}, first: ${reason}). Scanning now.`);
    // A scan that started before the change would not see it; let it finish, then scan again.
    if (getLocalScanState().running) await scanLocalMedia();
    await syncLocalWatch({ detect: false });
    await scanLocalMedia();
    const s = getLocalScanState();
    if (s.lastError) console.warn(`${TAG} Scan after folder change had a problem: ${s.lastError}`);
    else console.log(`${TAG} Scan after folder change finished in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${s.probed} new or changed file(s) read, ${s.removed} removed.`);
  } catch (e) {
    console.error(`${TAG} Scan after folder change failed:`, (e as Error).message);
  } finally {
    h.running = false;
    if (h.dirty) {
      h.dirty = false;
      h.coalescer?.touch();
    }
  }
}

function onQuiet(): number | void {
  if (h.running) {
    h.dirty = true;
    return;
  }
  // Fire-and-forget; check for half-written files first.
  void (async () => {
    if (h.deferrals < 120 && (await stillWriting())) {
      h.deferrals++;
      if (h.deferrals === 1) console.log(`${TAG} A file is still being written; waiting until it stops growing.`);
      h.coalescer?.touch();
      return;
    }
    await runChangeScan();
  })();
}

export function startLocalWatch(): void {
  if (h.started) return;
  h.settings = watchSettings();
  if (!h.settings.enabled) {
    console.log(`${TAG} Folder watching is off (LOCAL_WATCH=false). New files are found by the scheduled rescan only.`);
    return;
  }
  h.started = true;
  h.coalescer = new Coalescer({ quietMs: h.settings.quietMs, maxWaitMs: h.settings.maxWaitMs, fire: onQuiet });
  void syncLocalWatch({ detect: false });
  if (h.settings.pollMs > 0) {
    h.pollTimer = setInterval(() => void syncLocalWatch(), h.settings.pollMs);
    h.pollTimer.unref?.();
  }
}

/** For scans and Settings changes: re-arm watchers on the current folder list. No-op when the watcher is off. */
export function rearmLocalWatch(): void {
  if (h.started) void syncLocalWatch();
}
