import path from "node:path";
import { IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, isSkippedDir } from "./parse";

/**
 * Pure rules for the folder watcher: which changes matter, when a file counts
 * as finished, and how to turn a burst of events into one scan. No filesystem
 * access here, so all of it is unit-tested.
 */

/** Extensions downloaders and copiers use while a file is still arriving. */
const PARTIAL_EXTENSIONS = new Set([
  ".part", ".ytdl", ".tmp", ".temp", ".crdownload", ".download", ".partial", ".aria2",
  ".filepart", ".opdownload", ".unfinished", ".!qb", ".!ut", ".bc!", ".dtapart", ".swp", ".lock",
]);

/** yt-dlp working files: "title.f137.mp4" (one stream before merging), "title.mp4.part-Frag12". */
const PARTIAL_NAME = /(\.f\d+(-[\w-]+)?\.[a-z0-9]{2,4}$)|(\.part(-frag\d+)?$)|(\.temp\.[a-z0-9]{2,4}$)|(~$)/i;

/** Files the scanner reads besides video: artwork, .nfo, and yt-dlp's .info.json. */
const METADATA_EXTENSIONS = new Set([".nfo", ".json"]);

export function isPartialName(name: string): boolean {
  const lower = name.toLowerCase();
  return PARTIAL_EXTENSIONS.has(path.extname(lower)) || PARTIAL_NAME.test(lower);
}

/**
 * Path relative to a watched folder. Ignored when any part is a dot-folder,
 * a recycle/extras/@eaDir style folder the scanner skips, or a partial file.
 */
export function isIgnoredPath(rel: string): boolean {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.some((p) => isSkippedDir(p))) return true;
  return isPartialName(parts[parts.length - 1]);
}

/** A file name the scanner would read (video, artwork, .nfo, .info.json). Folders are judged by the caller. */
export function isRelevantFileName(name: string): boolean {
  if (isPartialName(name)) return false;
  const ext = path.extname(name).toLowerCase();
  return VIDEO_EXTENSIONS.has(ext) || IMAGE_EXTENSIONS.has(ext) || METADATA_EXTENSIONS.has(ext);
}

/** Files still being written: changed within the last `settleMs`. A future mtime (clock skew) counts as settled. */
export function unsettledFiles(files: Array<{ path: string; mtimeMs: number }>, nowMs: number, settleMs: number): string[] {
  return files.filter((f) => nowMs - f.mtimeMs >= 0 && nowMs - f.mtimeMs < settleMs).map((f) => f.path);
}

/** True when a directory listing snapshot (path -> mtimeMs) differs from the previous one. */
export function snapshotChanged(prev: Map<string, number> | null, next: Map<string, number>): boolean {
  if (!prev) return false;
  if (prev.size !== next.size) return true;
  for (const [p, m] of next) if (prev.get(p) !== m) return true;
  return false;
}

export type Timers = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const realTimers: Timers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
};

/**
 * Turns a burst of events into one callback: fires after `quietMs` without a
 * new event, or after `maxWaitMs` since the first event of the burst, whichever
 * comes first. `fire` may return a number of ms to ask for a later retry (files
 * still being written); the burst stays open until it returns nothing.
 */
export class Coalescer {
  private firstAt: number | null = null;
  private handle: unknown = null;
  private waiting = false;

  constructor(
    private readonly opts: { quietMs: number; maxWaitMs: number; fire: () => number | void },
    private readonly timers: Timers = realTimers,
  ) {}

  get pending(): boolean {
    return this.waiting;
  }

  touch(): void {
    const now = this.timers.now();
    if (this.firstAt === null) this.firstAt = now;
    this.waiting = true;
    const delay = Math.max(0, Math.min(this.opts.quietMs, this.firstAt + this.opts.maxWaitMs - now));
    this.arm(delay);
  }

  cancel(): void {
    if (this.handle !== null) this.timers.clearTimeout(this.handle);
    this.handle = null;
    this.firstAt = null;
    this.waiting = false;
  }

  private arm(ms: number): void {
    if (this.handle !== null) this.timers.clearTimeout(this.handle);
    this.handle = this.timers.setTimeout(() => this.run(), ms);
  }

  private run(): void {
    this.handle = null;
    const again = this.opts.fire();
    if (typeof again === "number" && again > 0) {
      this.arm(again);
      return;
    }
    this.firstAt = null;
    this.waiting = false;
  }
}

export type WatchSettings = { enabled: boolean; quietMs: number; maxWaitMs: number; settleMs: number; pollMs: number; maxDirs: number };

export function watchSettings(env: Record<string, string | undefined> = process.env): WatchSettings {
  const off = /^(0|false|no|off)$/i.test((env.LOCAL_WATCH ?? "").trim());
  const num = (v: string | undefined, def: number, min: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min ? n : def;
  };
  return {
    enabled: !off,
    quietMs: num(env.LOCAL_WATCH_QUIET_SECONDS, 30, 5) * 1000,
    maxWaitMs: num(env.LOCAL_WATCH_MAX_WAIT_SECONDS, 300, 30) * 1000,
    settleMs: num(env.LOCAL_WATCH_SETTLE_SECONDS, 10, 2) * 1000,
    // 0 turns the folder-time check off.
    pollMs: (env.LOCAL_WATCH_POLL_MINUTES ?? "").trim() === "0" ? 0 : num(env.LOCAL_WATCH_POLL_MINUTES, 5, 1) * 60_000,
    maxDirs: num(env.LOCAL_WATCH_MAX_DIRS, 4000, 100),
  };
}

