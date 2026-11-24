import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  resumeSeekSeconds,
  streamMonitorService,
} from "./stream-monitor-service";
import { streamRecoveryService } from "./stream-recovery-service";

/**
 * 24/7 stutter: every mid-program FFmpeg respawn (encoder step-down, copy
 * failure, stderr-triggered recovery) re-seeked to the offset the FIRST spawn
 * started at. The show jumped back by however long it had been playing, then
 * played on behind the schedule on a fresh MPEG-TS timeline.
 */
describe("live respawn resumes at the live position", () => {
  it("advances a live seek by the wall-clock time since it was anchored", () => {
    const base = { seekSeconds: 100, seekAnchorMs: 1_000_000, sharedLive: true };
    assert.equal(resumeSeekSeconds(base, 1_000_000), 100);
    assert.equal(resumeSeekSeconds(base, 1_000_000 + 30_900), 130);
    assert.equal(resumeSeekSeconds(base, 1_000_000 - 5_000), 100);
  });

  it("advances a catchup seek too (it is read at 1x, so 60 s played = 60 s on)", () => {
    const base = { seekSeconds: 100, seekAnchorMs: 1_000_000, sharedLive: false };
    assert.equal(resumeSeekSeconds(base, 1_000_000 + 60_000), 160);
  });

  it("recovery seeks where the route says the viewer is now, and re-anchors there", async () => {
    const id = streamMonitorService.createSession(79, { ratingKey: "rk-c" }, undefined, {
      sharedLive: true,
    });
    streamMonitorService.updateSessionMetadata(id, { streamUrl: "http://plex.invalid/x", seekSeconds: 98 });
    let seen = -1;
    let resolved = 0;
    await streamRecoveryService.attemptRecovery(
      id,
      "FFmpeg exited with code 1",
      async (_u, seek) => {
        seen = seek;
        throw new Error("stop before spawn");
      },
      async () => {
        resolved++;
        return { streamUrl: "http://plex.invalid/x", seekSeconds: 173 };
      },
    );
    assert.equal(resolved, 1, "position worked out once, right before the respawn");
    assert.equal(seen, 173);
    assert.equal(streamMonitorService.getSession(id)!.seekSeconds, 173, "later respawns advance from here");
    streamMonitorService.removeSession?.(id);
  });

  it("re-anchors when the seek is replaced (program handoff)", () => {
    const id = streamMonitorService.createSession(77, { ratingKey: "rk-a" }, undefined, {
      sharedLive: true,
    });
    streamMonitorService.updateSessionMetadata(id, { seekSeconds: 600 });
    const s = streamMonitorService.getSession(id)!;
    s.seekAnchorMs -= 45_000; // pretend 45 s of playback
    assert.equal(resumeSeekSeconds(s), 645);
    streamMonitorService.updateSessionMetadata(id, { seekSeconds: 0 });
    assert.equal(resumeSeekSeconds(streamMonitorService.getSession(id)!), 0);
    streamMonitorService.removeSession?.(id);
  });

  it("recovery respawns at the live position, not the original offset", async () => {
    const id = streamMonitorService.createSession(78, { ratingKey: "rk-b" }, undefined, {
      sharedLive: true,
    });
    streamMonitorService.updateSessionMetadata(id, {
      streamUrl: "http://plex.invalid/x",
      seekSeconds: 600,
    });
    streamMonitorService.getSession(id)!.seekAnchorMs -= 90_000;
    let seen = -1;
    await streamRecoveryService.attemptRecovery(id, "ECONNRESET timeout", async (_u, seek) => {
      seen = seek;
      throw new Error("stop before spawn");
    });
    assert.ok(seen >= 690 && seen <= 692, `expected ~690, got ${seen}`);
    streamMonitorService.removeSession?.(id);
  });
});
