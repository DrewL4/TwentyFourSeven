import test from "node:test";
import assert from "node:assert/strict";
import { Coalescer, isIgnoredPath, isPartialName, isRelevantFileName, snapshotChanged, unsettledFiles, watchSettings, type Timers } from "./watch-rules";

/** A clock the test moves by hand; timers fire when the clock passes them. */
function fakeClock() {
  let now = 1_000_000;
  let nextId = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const t: Timers = {
    now: () => now,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (h) => void timers.delete(h as number),
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = Math.max(now, due[1].at);
      due[1].fn();
    }
    now = end;
  };
  return { t, advance };
}

test("partial downloads are ignored, finished files are not", () => {
  for (const n of ["video.mp4.part", "video.mkv.ytdl", "a.tmp", "a.temp", "a.crdownload", "Show - S01E01.f137.mp4", "x.mp4.part-Frag12", "x.temp.mkv", "a.mkv~", "x.!qB"]) {
    assert.equal(isPartialName(n), true, n);
    assert.equal(isRelevantFileName(n), false, n);
  }
  for (const n of ["Movie (2020).mkv", "Channel - Title - abcdefghijk.mp4", "poster.jpg", "tvshow.nfo", "Channel - Title - abcdefghijk.info.json", "a.f.mp4"]) {
    assert.equal(isRelevantFileName(n), true, n);
  }
  assert.equal(isRelevantFileName("notes.txt"), false);
  assert.equal(isRelevantFileName("movie.srt"), false);
});

test("dot-folders, recycle bins and extras folders are ignored by path", () => {
  assert.equal(isIgnoredPath(".hidden/ep.mkv"), true);
  assert.equal(isIgnoredPath("Show/.stfolder/x.mkv"), true);
  assert.equal(isIgnoredPath("@eaDir/thumb.jpg"), true);
  assert.equal(isIgnoredPath("#recycle/old.mkv"), true);
  assert.equal(isIgnoredPath("Show/Extras/behind.mkv"), true);
  assert.equal(isIgnoredPath("Show/Season 1/ep.mkv.part"), true);
  assert.equal(isIgnoredPath("Show/Season 1/ep.mkv"), false);
  assert.equal(isIgnoredPath("Chan/Chan - T - abcdefghijk/Chan - T - abcdefghijk.mp4"), false);
});

test("files modified within the settle window count as still being written", () => {
  const now = 100_000;
  const out = unsettledFiles(
    [
      { path: "growing", mtimeMs: now - 2_000 },
      { path: "done", mtimeMs: now - 60_000 },
      { path: "skewed-future", mtimeMs: now + 5_000 },
    ],
    now,
    10_000,
  );
  assert.deepEqual(out, ["growing"]);
});

test("folder snapshots: first look is not a change, an added or touched folder is", () => {
  const a = new Map([["/tv", 1], ["/tv/Show", 2]]);
  assert.equal(snapshotChanged(null, a), false);
  assert.equal(snapshotChanged(a, new Map(a)), false);
  assert.equal(snapshotChanged(a, new Map([["/tv", 1], ["/tv/Show", 3]])), true);
  assert.equal(snapshotChanged(a, new Map([...a, ["/tv/New", 4]])), true);
  assert.equal(snapshotChanged(a, new Map([["/tv", 1]])), true);
});

test("a burst of events fires once, after the quiet period", () => {
  const { t, advance } = fakeClock();
  let fired = 0;
  const c = new Coalescer({ quietMs: 30_000, maxWaitMs: 300_000, fire: () => void fired++ }, t);
  for (let i = 0; i < 10; i++) {
    c.touch();
    advance(5_000);
  }
  assert.equal(fired, 0);
  assert.equal(c.pending, true);
  advance(24_000);
  assert.equal(fired, 0);
  advance(2_000);
  assert.equal(fired, 1);
  assert.equal(c.pending, false);
  advance(600_000);
  assert.equal(fired, 1);
});

test("a steady stream of events still fires after the max wait", () => {
  const { t, advance } = fakeClock();
  let fired = 0;
  const c = new Coalescer({ quietMs: 30_000, maxWaitMs: 120_000, fire: () => void fired++ }, t);
  for (let i = 0; i < 40; i++) {
    c.touch();
    advance(10_000);
  }
  assert.ok(fired >= 3 && fired <= 4, `fired ${fired}`);
});

test("fire can ask to be retried later (file still being written)", () => {
  const { t, advance } = fakeClock();
  let calls = 0;
  const c = new Coalescer({ quietMs: 30_000, maxWaitMs: 300_000, fire: () => (++calls < 3 ? 15_000 : undefined) }, t);
  c.touch();
  advance(30_000);
  assert.equal(calls, 1);
  assert.equal(c.pending, true);
  advance(15_000);
  assert.equal(calls, 2);
  advance(15_000);
  assert.equal(calls, 3);
  assert.equal(c.pending, false);
});

test("cancel drops a waiting burst", () => {
  const { t, advance } = fakeClock();
  let fired = 0;
  const c = new Coalescer({ quietMs: 1_000, maxWaitMs: 5_000, fire: () => void fired++ }, t);
  c.touch();
  c.cancel();
  advance(10_000);
  assert.equal(fired, 0);
});

test("LOCAL_WATCH switches the watcher off; defaults are on with 30 s quiet and a 5 min folder check", () => {
  const d = watchSettings({});
  assert.equal(d.enabled, true);
  assert.equal(d.quietMs, 30_000);
  assert.equal(d.pollMs, 300_000);
  for (const v of ["false", "0", "off", "NO"]) assert.equal(watchSettings({ LOCAL_WATCH: v }).enabled, false, v);
  assert.equal(watchSettings({ LOCAL_WATCH: "true" }).enabled, true);
  assert.equal(watchSettings({ LOCAL_WATCH_POLL_MINUTES: "0" }).pollMs, 0);
  assert.equal(watchSettings({ LOCAL_WATCH_QUIET_SECONDS: "1" }).quietMs, 30_000);
  assert.equal(watchSettings({ LOCAL_WATCH_QUIET_SECONDS: "60" }).quietMs, 60_000);
});
