import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PassThrough } from "stream";
import { streamMonitorService, SESSION_STALE_MS } from "./stream-monitor-service";
import { streamRecoveryService } from "./stream-recovery-service";
import { streamHealthMonitor } from "./stream-health-monitor";
import { SharedLiveTranscodePool } from "./shared-live-transcode";

/**
 * Nothing refreshes lastActivity while a stream plays, so after
 * STREAM_SESSION_TIMEOUT (2 min) an open catchup stream had its FFmpeg
 * SIGKILLed and live sessions were refused recovery as "stale".
 */
describe("an open HTTP stream is never stale", () => {
  const old = () => new Date(Date.now() - SESSION_STALE_MS - 60_000);

  it("keeps a catchup session with its response open past 2 minutes", () => {
    const id = streamMonitorService.createSession(81, { ratingKey: "c1" }, undefined, { sharedLive: false });
    const response = new PassThrough();
    streamMonitorService.setClientProbe(id, () => !response.destroyed && !response.writableEnded);
    let killed = 0;
    streamMonitorService.setFfmpegProcess(id, { pid: 999_999, kill: () => { killed++; return true; } } as any);
    streamMonitorService.getSession(id)!.lastActivity = old();

    streamMonitorService.cleanupStaleSessions();
    assert.ok(streamMonitorService.getSession(id), "session kept");
    assert.equal(killed, 0, "FFmpeg not killed");
    assert.equal(streamMonitorService.isStale(id), false);
    assert.equal(streamRecoveryService.canRecover(id, 81).canRecover, true, "recovery still allowed");

    // Client gone: reclaimed on the next sweep once the timeout passes.
    response.destroy();
    streamMonitorService.getSession(id)!.lastActivity = old();
    streamMonitorService.cleanupStaleSessions();
    assert.equal(streamMonitorService.getSession(id), undefined, "closed stream reclaimed");
    assert.equal(killed, 1);
  });

  it("health check does not call an open live stream stale", async () => {
    const id = streamMonitorService.createSession(82, { ratingKey: "l1" }, undefined, { sharedLive: true });
    streamMonitorService.setClientProbe(id, () => true);
    streamMonitorService.getSession(id)!.lastActivity = old();
    const res = await streamHealthMonitor.checkSessionHealth(id);
    assert.equal(res.issues.includes("Session is stale"), false);
    assert.equal(streamRecoveryService.canRecover(id, 82).reason === "Session is stale", false);
    streamMonitorService.dropSession(id);
  });
});

describe("shared hub owner handoff", () => {
  it("recovery after the owner leaves runs on the new owner's session", async () => {
    const pool = SharedLiveTranscodePool.getInstance();
    pool.resetForTests();
    const owner = streamMonitorService.createSession(83, { ratingKey: "h1" }, undefined, { sharedLive: true });
    const joiner = streamMonitorService.createSession(83, { ratingKey: "h1" }, undefined, { sharedLive: true });
    streamMonitorService.updateSessionMetadata(joiner, { streamUrl: "http://plex.invalid/h1", seekSeconds: 300 });
    const hub = pool.createHub({
      channelNumber: 83, ratingKey: "h1", ownerSessionId: owner,
      streamUrl: "http://plex.invalid/h1", seekSeconds: 290, passthrough: new PassThrough(),
    });
    pool.addViewer(hub, joiner, new PassThrough());
    pool.releaseViewer(owner);
    streamMonitorService.dropSession(owner);
    assert.equal(hub.ownerSessionId, joiner);
    // The route resolves liveHub.ownerSessionId for respawns: that session can recover.
    let seen = -1;
    await streamRecoveryService.attemptRecovery(hub.ownerSessionId, "FFmpeg exited with code 1", async (_u, seek) => {
      seen = seek;
      throw new Error("stop before spawn");
    });
    assert.ok(seen >= 300 && seen <= 302, `resumed at the live point, got ${seen}`);
    pool.dissolveHub(hub, { killFfmpeg: false });
    streamMonitorService.dropSession(joiner);
  });
});
