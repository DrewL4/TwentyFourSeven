import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  catchupRespawnSeekSeconds,
  classifyStderr,
  exitAction,
  isStdoutStalled,
  respawnSeekSeconds,
  stderrAction,
  type StderrKind,
} from "./live-respawn";

const seen = (...k: StderrKind[]) => new Set<StderrKind>(k);

describe("respawn seek", () => {
  it("never goes back to the first spawn's offset or 00:00", () => {
    // Started at 98 s, 75 s played, guide says 173 s now.
    assert.equal(respawnSeekSeconds({ scheduleActive: true, scheduleSeek: 173, playedSeek: 173 }), 173);
    // Playback fell behind (paused by backpressure): catch up to the live point.
    assert.equal(respawnSeekSeconds({ scheduleActive: true, scheduleSeek: 173, playedSeek: 150 }), 173);
    // Program started early after the previous file ended: don't replay.
    assert.equal(respawnSeekSeconds({ scheduleActive: true, scheduleSeek: 20, playedSeek: 95 }), 95);
    // Window not started yet (started early): position played.
    assert.equal(respawnSeekSeconds({ scheduleActive: false, scheduleSeek: 0, playedSeek: 61.9 }), 61);
  });

  it("catchup resumes at start seek + time played, capped at the program end", () => {
    const base = { initialSeekSeconds: 600, playbackStartedAtMs: 1_000_000 };
    assert.equal(catchupRespawnSeekSeconds({ ...base, nowMs: 1_000_000 }), 600);
    assert.equal(catchupRespawnSeekSeconds({ ...base, nowMs: 1_000_000 + 150_900 }), 750);
    assert.equal(catchupRespawnSeekSeconds({ ...base, nowMs: 1_000_000 + 9_999_000, maxSeekSeconds: 1800 }), 1800);
  });
});

describe("stderr is not a kill switch once media flows", () => {
  it("classifies the lines FFmpeg prints", () => {
    assert.equal(classifyStderr("Unknown encoder 'hevc_nvenc'"), "encoder-missing");
    assert.equal(classifyStderr("[h264_cuvid] cuInit failed"), "gpu");
    assert.equal(classifyStderr("[http] Stream ends prematurely at 7672144, should be 34569115"), "network");
    assert.equal(classifyStderr("Connection timed out"), "network");
    assert.equal(classifyStderr("[h264] Invalid data found when processing input"), "codec");
    assert.equal(classifyStderr("frame=  120 fps= 25"), null);
  });

  it("only kills on an init failure, before any bytes", () => {
    const tx = { encodeMode: "hardware" as const, copy: false };
    assert.equal(stderrAction("gpu", { ...tx, bytesOut: 0 }), "step-down");
    assert.equal(stderrAction("encoder-missing", { ...tx, bytesOut: 0 }), "fallback-software");
    // Same lines after media reached the viewer: note them, keep FFmpeg.
    for (const kind of ["gpu", "codec", "network", "encoder-missing"] as const) {
      assert.equal(stderrAction(kind, { ...tx, bytesOut: 188 * 7 }), "log", kind);
    }
    // copy=1: a decode warning mid-stream must not end the stream either.
    assert.equal(stderrAction("codec", { encodeMode: "hardware", copy: true, bytesOut: 1_000_000 }), "log");
    assert.equal(stderrAction("codec", { encodeMode: "hardware", copy: true, bytesOut: 0 }), "copy-failure");
    assert.equal(stderrAction("network", { encodeMode: "software", copy: false, bytesOut: 0 }), "log");
  });
});

describe("what an FFmpeg exit means", () => {
  it("chains the next program only on a clean end of file", () => {
    assert.equal(exitAction({ code: 0, copy: true, encodeMode: "hardware", bytesOut: 5e6, seen: seen() }), "next-program");
    // Plex dropped the input mid-file: FFmpeg still exits 0.
    assert.equal(exitAction({ code: 0, copy: true, encodeMode: "hardware", bytesOut: 5e6, seen: seen("network") }), "recover");
  });

  it("software encode crash recovers the same program instead of skipping ahead", () => {
    assert.equal(exitAction({ code: 1, copy: false, encodeMode: "software", bytesOut: 5e6, seen: seen() }), "recover");
    assert.equal(exitAction({ code: null, copy: false, encodeMode: "software", bytesOut: 5e6, seen: seen() }), "recover");
    assert.equal(exitAction({ code: 1, copy: false, encodeMode: "hardware", bytesOut: 5e6, seen: seen() }), "step-down");
  });

  it("a pass-through that ran stays direct; one that never started transcodes", () => {
    assert.equal(exitAction({ code: null, copy: true, encodeMode: "hardware", bytesOut: 5e6, seen: seen() }), "recover");
    assert.equal(exitAction({ code: 1, copy: true, encodeMode: "hardware", bytesOut: 0, seen: seen() }), "copy-failure");
    assert.equal(exitAction({ code: 1, copy: true, encodeMode: "hardware", bytesOut: 5e6, seen: seen("codec") }), "copy-failure");
  });
});

describe("stdout stall", () => {
  const base = { bytesOut: 1000, lastOutputAtMs: 0, alive: true, paused: false };
  it("is a stall only when alive, flowing before, and not backpressured", () => {
    assert.equal(isStdoutStalled({ ...base, nowMs: 11_000 }), false);
    assert.equal(isStdoutStalled({ ...base, nowMs: 12_500 }), true);
    assert.equal(isStdoutStalled({ ...base, nowMs: 60_000, paused: true }), false);
    assert.equal(isStdoutStalled({ ...base, nowMs: 60_000, alive: false }), false);
    assert.equal(isStdoutStalled({ ...base, nowMs: 60_000, bytesOut: 0 }), false);
  });
});
