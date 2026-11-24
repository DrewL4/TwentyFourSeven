import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import { PassThrough } from "stream";
import {
  SharedLiveTranscodePool,
  createMpegTsNullPacket,
} from "./shared-live-transcode";

describe("SharedLiveTranscodePool", () => {
  let pool: SharedLiveTranscodePool;

  beforeEach(() => {
    pool = SharedLiveTranscodePool.getInstance();
    pool.resetForTests();
  });

  it("hub keys by client class: a TV and a browser never share one stream", () => {
    assert.equal(pool.getLiveShareKey(5, "r", true, false, "tv"), "5:live:tv");
    assert.equal(pool.getLiveShareKey(5, "r", false, true, "browser"), "5:live:browser");
    assert.notEqual(pool.getLiveShareKey(5, "r", true, false, "tv"), pool.getLiveShareKey(5, "r", true, false, "player"));
    // No class: the old keys.
    assert.equal(pool.getLiveShareKey(5, "r", true, false), "5:live:copy");
  });

  it("two clients of one class share a hub, a different class gets its own", async () => {
    const make = (profile: string, sessionId: string) =>
      pool.joinOrCreateLiveHub({
        channelNumber: 9,
        ratingKey: "r1",
        sessionId,
        streamUrl: "http://x/y",
        seekSeconds: 0,
        passthrough: new PassThrough(),
        copy: true,
        profile,
      });
    const a = await make("tv", "s1");
    const b = await make("tv", "s2");
    const c = await make("transcode", "s3");
    assert.equal(a.shouldStartFfmpeg, true);
    assert.equal(b.shouldStartFfmpeg, false);
    assert.equal(a.hub, b.hub);
    assert.equal(c.shouldStartFfmpeg, true);
    assert.notEqual(a.hub, c.hub);
  });

  it("emits a valid MPEG-TS null packet", () => {
    const packet = createMpegTsNullPacket();
    assert.equal(packet.length, 188);
    assert.equal(packet[0], 0x47);
    assert.equal((packet[1] << 8 | packet[2]) & 0x1fff, 0x1fff);
  });

  it("shares one hub key per live channel and encode mode", () => {
    assert.equal(pool.getLiveShareKey(5, "rk1"), "5:live:transcode");
    assert.equal(pool.getLiveShareKey(5, "rk2"), "5:live:transcode");
    assert.equal(pool.getLiveShareKey(5, "rk1", true), "5:live:copy");
    assert.equal(pool.getLiveShareKey(5, "rk1", false, true), "5:live:browser");
    assert.notEqual(
      pool.getLiveShareKey(5, "rk1", false),
      pool.getLiveShareKey(5, "rk1", true),
    );
  });

  it("lets a second viewer join while FFmpeg is not attached yet", async () => {
    const ownerPass = new PassThrough();
    const first = await pool.joinOrCreateLiveHub({
      channelNumber: 9,
      ratingKey: "ep1",
      sessionId: "owner",
      streamUrl: "http://example/a",
      seekSeconds: 0,
      passthrough: ownerPass,
    });
    assert.equal(first.shouldStartFfmpeg, true);

    const joinerPass = new PassThrough();
    const second = await pool.joinOrCreateLiveHub({
      channelNumber: 9,
      ratingKey: "ep1",
      sessionId: "joiner",
      streamUrl: "http://example/a",
      seekSeconds: 0,
      passthrough: joinerPass,
    });
    assert.equal(second.shouldStartFfmpeg, false);
    assert.equal(second.hub, first.hub);
    assert.equal(first.hub.viewers.size, 2);
    pool.dissolveHub(first.hub, { killFfmpeg: false });
  });

  it("keeps copy and transcode viewers on separate hubs", async () => {
    const copyPass = new PassThrough();
    const copyJoin = await pool.joinOrCreateLiveHub({
      channelNumber: 3,
      ratingKey: "ep1",
      sessionId: "copy-owner",
      streamUrl: "http://example/a",
      seekSeconds: 0,
      passthrough: copyPass,
      copy: true,
    });
    assert.equal(copyJoin.shouldStartFfmpeg, true);
    assert.equal(copyJoin.hub.copy, true);
    assert.equal(copyJoin.hub.key, "3:live:copy");

    const transPass = new PassThrough();
    const transJoin = await pool.joinOrCreateLiveHub({
      channelNumber: 3,
      ratingKey: "ep1",
      sessionId: "trans-owner",
      streamUrl: "http://example/a",
      seekSeconds: 0,
      passthrough: transPass,
      copy: false,
    });
    assert.equal(transJoin.shouldStartFfmpeg, true);
    assert.equal(transJoin.hub.copy, false);
    assert.notEqual(transJoin.hub, copyJoin.hub);

    const copyJoinerPass = new PassThrough();
    const copyJoiner = await pool.joinOrCreateLiveHub({
      channelNumber: 3,
      ratingKey: "ep1",
      sessionId: "copy-joiner",
      streamUrl: "http://example/poison",
      seekSeconds: 0,
      passthrough: copyJoinerPass,
      copy: true,
    });
    assert.equal(copyJoiner.shouldStartFfmpeg, false);
    assert.equal(copyJoiner.hub, copyJoin.hub);
    assert.equal(copyJoin.hub.viewers.size, 2);
    assert.equal(transJoin.hub.viewers.size, 1);

    pool.dissolveHub(copyJoin.hub, { killFfmpeg: false });
    pool.dissolveHub(transJoin.hub, { killFfmpeg: false });
  });

  it("fans out viewers on the same hub and kills FFmpeg only on last leave", () => {
    process.env.TFS_LIVE_IDLE_GRACE_MS = "0";
    const ownerPass = new PassThrough();
    const hub = pool.createHub({
      channelNumber: 1,
      ratingKey: "100",
      ownerSessionId: "owner",
      streamUrl: "http://example/stream",
      seekSeconds: 10,
      passthrough: ownerPass,
    });

    let killed = false;
    const fakeFfmpeg = {
      kill: () => {
        killed = true;
      },
      stdout: new PassThrough(),
    } as any;

    pool.attachFfmpeg(hub, fakeFfmpeg);

    const joinerPass = new PassThrough();
    pool.addViewer(hub, "joiner", joinerPass);
    assert.equal(hub.viewers.size, 2);

    const firstLeave = pool.releaseViewer("owner");
    assert.equal(firstLeave.wasInPool, true);
    assert.equal(firstLeave.killedFfmpeg, false);
    assert.equal(killed, false);
    assert.equal(hub.ownerSessionId, "joiner");
    assert.equal(hub.viewers.size, 1);

    const lastLeave = pool.releaseViewer("joiner");
    assert.equal(lastLeave.killedFfmpeg, true);
    assert.equal(killed, true);
    assert.equal(pool.findLiveHub(1, "100"), undefined);
    delete process.env.TFS_LIVE_IDLE_GRACE_MS;
  });

  it("keeps FFmpeg warm for idle grace and hands the hub to the next viewer", async () => {
    process.env.TFS_LIVE_IDLE_GRACE_MS = "40";
    const hub = pool.createHub({
      channelNumber: 21,
      ratingKey: "2100",
      ownerSessionId: "first",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: new PassThrough(),
    });
    let kills = 0;
    pool.attachFfmpeg(hub, { kill: () => { kills++; }, stdout: new PassThrough() } as any);

    const leave = pool.releaseViewer("first");
    assert.equal(leave.idle, true);
    assert.equal(leave.killedFfmpeg, false);
    assert.equal(pool.isHubActive(hub), true);

    const rejoin = await pool.joinOrCreateLiveHub({
      channelNumber: 21,
      ratingKey: "2100",
      sessionId: "second",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: new PassThrough(),
    });
    assert.equal(rejoin.shouldStartFfmpeg, false);
    assert.equal(rejoin.hub, hub);
    assert.equal(hub.ownerSessionId, "second");
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(kills, 0, "rejoin cancels the idle reap");

    pool.releaseViewer("second");
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(kills, 1);
    assert.equal(pool.isHubActive(hub), false);
    delete process.env.TFS_LIVE_IDLE_GRACE_MS;
  });

  it("does not drop a viewer for one burst over the lag cap", async () => {
    process.env.TFS_LIVE_MAX_VIEWER_LAG_MB = "0.25";
    process.env.TFS_LIVE_SLOW_VIEWER_GRACE_MS = "60000";
    const fast = new PassThrough({ highWaterMark: 64 * 1024 });
    const slow = new PassThrough({ highWaterMark: 64 * 1024 });
    const hub = pool.createHub({
      channelNumber: 21,
      ratingKey: "2150",
      ownerSessionId: "fast",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: fast,
    });
    pool.addViewer(hub, "slow", slow);
    const stdout = new PassThrough();
    pool.attachFfmpeg(hub, { kill: () => undefined, stdout } as any);
    fast.resume();
    // 384 KB > 256 KB cap, but under 4x and well inside the grace window.
    for (let i = 0; i < 12; i++) {
      stdout.write(Buffer.alloc(32 * 1024, 0x47));
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(slow.destroyed, false, "a short lag spike keeps the viewer");
    let got = 0;
    slow.on("data", (c) => (got += c.length));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(got, 12 * 32 * 1024, "it catches up with every byte");
    stdout.write(Buffer.alloc(1024, 0x47));
    await new Promise((r) => setImmediate(r));
    assert.equal(hub.viewers.get("slow")?.laggingSince ?? null, null, "lag timer cleared after catching up");
    pool.dissolveHub(hub, { killFfmpeg: false });
    delete process.env.TFS_LIVE_MAX_VIEWER_LAG_MB;
    delete process.env.TFS_LIVE_SLOW_VIEWER_GRACE_MS;
  });

  it("keeps serving a fast viewer while a stalled one is capped and dropped", async () => {
    process.env.TFS_LIVE_MAX_VIEWER_LAG_MB = "0.25";
    process.env.TFS_LIVE_SLOW_VIEWER_GRACE_MS = "0";
    const fast = new PassThrough({ highWaterMark: 64 * 1024 });
    const stalled = new PassThrough({ highWaterMark: 64 * 1024 });
    const hub = pool.createHub({
      channelNumber: 22,
      ratingKey: "2200",
      ownerSessionId: "fast",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: fast,
    });
    pool.addViewer(hub, "stalled", stalled);
    const stdout = new PassThrough();
    pool.attachFfmpeg(hub, { kill: () => undefined, stdout } as any);

    let fastBytes = 0;
    fast.on("data", (chunk) => {
      fastBytes += chunk.length;
    });
    for (let i = 0; i < 12; i++) {
      stdout.write(Buffer.alloc(32 * 1024, 0x47));
      await new Promise((r) => setImmediate(r));
    }
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(fastBytes, 12 * 32 * 1024, "fast viewer gets every byte");
    assert.equal(stalled.destroyed, true, "stalled viewer cut at the lag cap");
    assert.ok(stalled.listenerCount("drain") <= 1, "one drain listener per viewer");
    assert.equal(stdout.isPaused(), false);
    pool.dissolveHub(hub, { killFfmpeg: false });
    delete process.env.TFS_LIVE_MAX_VIEWER_LAG_MB;
    delete process.env.TFS_LIVE_SLOW_VIEWER_GRACE_MS;
  });

  it("pauses FFmpeg only when every viewer is backpressured", async () => {
    const a = new PassThrough({ highWaterMark: 16 });
    const b = new PassThrough({ highWaterMark: 16 });
    const hub = pool.createHub({
      channelNumber: 23,
      ratingKey: "2300",
      ownerSessionId: "a",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: a,
    });
    pool.addViewer(hub, "b", b);
    const stdout = new PassThrough();
    pool.attachFfmpeg(hub, { kill: () => undefined, stdout } as any);
    stdout.write(Buffer.alloc(1024, 0x47));
    await new Promise((r) => setImmediate(r));
    assert.equal(stdout.isPaused(), true);
    assert.equal(a.destroyed, false);
    assert.equal(b.destroyed, false);

    a.resume();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(stdout.isPaused(), false, "first drain resumes FFmpeg");
    pool.dissolveHub(hub, { killFfmpeg: false });
  });

  it("does not stuff null packets into a backpressured viewer", async () => {
    const stalled = new PassThrough({ highWaterMark: 1024 });
    const hub = pool.createHub({
      channelNumber: 24,
      ratingKey: "2400",
      ownerSessionId: "owner",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: stalled,
    });
    pool.beginEncoderGap(hub);
    await new Promise((r) => setTimeout(r, 400));
    pool.dissolveHub(hub, { killFfmpeg: false });
    assert.ok(
      stalled.writableLength < 1024 + 7 * 188 + 1,
      `buffer stayed bounded (${stalled.writableLength})`,
    );
  });

  it("broadcasts chunks to all attached viewers", async () => {
    const a = new PassThrough();
    const b = new PassThrough();
    const hub = pool.createHub({
      channelNumber: 2,
      ratingKey: "200",
      ownerSessionId: "a",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: a,
    });
    pool.addViewer(hub, "b", b);

    const stdout = new PassThrough();
    pool.attachFfmpeg(hub, { kill: () => undefined, stdout } as any);

    const received: Buffer[] = [];
    b.on("data", (chunk) => received.push(Buffer.from(chunk)));

    stdout.write(Buffer.from("ts-packet"));
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(Buffer.concat(received).toString(), "ts-packet");
    pool.releaseViewer("a");
    pool.releaseViewer("b");
  });

  it("pauses copy remux on backpressure instead of dropping the viewer", () => {
    const pass = new PassThrough({ highWaterMark: 16 });
    const hub = pool.createHub({
      channelNumber: 11,
      ratingKey: "1100",
      ownerSessionId: "owner",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: pass,
      copy: true,
    });
    const stdout = new PassThrough();
    pool.attachFfmpeg(hub, { kill: () => undefined, stdout } as any);
    stdout.write(Buffer.alloc(64 * 1024, 0x47));
    stdout.write(Buffer.alloc(64 * 1024, 0x47));
    assert.equal(pass.destroyed, false);
    pool.dissolveHub(hub, { killFfmpeg: false });
  });

  it("does not overwrite hub streamUrl when a late joiner attaches", async () => {
    const ownerPass = new PassThrough();
    const first = await pool.joinOrCreateLiveHub({
      channelNumber: 4,
      ratingKey: "ep1",
      sessionId: "owner",
      streamUrl: "http://example/original",
      seekSeconds: 42,
      passthrough: ownerPass,
    });

    const joinerPass = new PassThrough();
    await pool.joinOrCreateLiveHub({
      channelNumber: 4,
      ratingKey: "ep2",
      sessionId: "joiner",
      streamUrl: "http://example/joiner-poison",
      seekSeconds: 0,
      passthrough: joinerPass,
    });

    assert.equal(first.hub.streamUrl, "http://example/original");
    assert.equal(first.hub.seekSeconds, 42);
    assert.equal(first.hub.ratingKey, "ep1");
    pool.dissolveHub(first.hub, { killFfmpeg: false });
  });

  it("stuffs MPEG-TS null packets during an encoder gap", async () => {
    const pass = new PassThrough();
    const hub = pool.createHub({
      channelNumber: 8,
      ratingKey: "800",
      ownerSessionId: "owner",
      streamUrl: "http://example/stream",
      seekSeconds: 0,
      passthrough: pass,
    });

    const received: Buffer[] = [];
    pass.on("data", (chunk) => received.push(Buffer.from(chunk)));
    pool.beginEncoderGap(hub);
    await new Promise((r) => setTimeout(r, 80));
    pool.dissolveHub(hub, { killFfmpeg: false });

    const bytes = Buffer.concat(received);
    assert.ok(bytes.length >= 188);
    assert.equal(bytes[0], 0x47);
    assert.equal(bytes[1], 0x1f);
    assert.equal(bytes[2], 0xff);
  });
});
