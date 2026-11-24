import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import {
  buildCopyFfmpegArgs,
  buildLiveFfmpegArgs,
  initialEncodeMode,
  nextLiveEncodeMode,
  nvencPreset,
  type FfmpegLiveSettings,
} from "./ffmpeg-live-args";

const unraidSettings: FfmpegLiveSettings = {
  enableTranscoding: true,
  targetResolution: "original",
  videoBitrate: "3000k",
  videoBufSize: "6000k",
  videoCodec: "hevc_nvenc",
  audioCodec: "aac",
  audioBitrate: "128k",
  audioChannels: 2,
  enableHardwareAccel: false,
  hardwareAccelType: "none",
  videoPreset: "medium",
  videoCrf: 23,
  threads: 0,
  maxMuxingQueueSize: 1024,
  outputFormat: "mpegts",
  logLevel: "error",
};

describe("nvenc live args", () => {
  it("maps the x264 medium preset to NVENC p4", () => {
    assert.equal(nvencPreset("medium"), "p4");
    assert.equal(nvencPreset("veryfast"), "p1");
    assert.equal(nvencPreset("p2"), "p2");
  });

  it("starts hardware encoders in hardware mode", () => {
    assert.equal(initialEncodeMode("hevc_nvenc"), "hardware");
    assert.equal(initialEncodeMode("libx264"), "software");
    assert.equal(nextLiveEncodeMode("hardware"), "cpu-decode");
    assert.equal(nextLiveEncodeMode("cpu-decode"), "software");
    assert.equal(nextLiveEncodeMode("software"), null);
  });

  it("uses NVENC with CUDA decode and does not pass libx264 -crf", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 12, unraidSettings, {
      mode: "hardware",
    });
    assert.ok(args.includes("cuda"));
    assert.equal(args[args.indexOf("-c:v") + 1], "hevc_nvenc");
    assert.equal(args[args.indexOf("-preset") + 1], "p4");
    assert.equal(args[args.indexOf("-tune") + 1], "ll");
    assert.equal(args.includes("-crf"), false);
    assert.equal(args[args.indexOf("-analyzeduration") + 1], "200000");
  });

  it("keeps NVENC encode when CUDA decode is unavailable", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 0, unraidSettings, {
      mode: "cpu-decode",
    });
    assert.equal(args.includes("-hwaccel"), false);
    assert.equal(args[args.indexOf("-c:v") + 1], "hevc_nvenc");
    assert.equal(args.includes("-crf"), false);
  });

  it("falls back to a cheap two-thread x264 encode", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 0, unraidSettings, {
      mode: "software",
      fallback: true,
    });
    assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
    assert.equal(args[args.indexOf("-preset") + 1], "veryfast");
    assert.equal(args[args.indexOf("-tune") + 1], "zerolatency");
    assert.equal(args[args.indexOf("-threads") + 1], "2");
  });

  it("caps automatic libx264 threads when the user chose CPU encode", () => {
    const args = buildLiveFfmpegArgs(
      "http://plex/file",
      0,
      { ...unraidSettings, videoCodec: "libx264", videoPreset: "fast" },
      { mode: "software" },
    );
    assert.equal(args[args.indexOf("-c:v") + 1], "libx264");
    assert.equal(args[args.indexOf("-preset") + 1], "fast");
    assert.equal(args[args.indexOf("-threads") + 1], "2");
    assert.equal(args.includes("zerolatency"), false);
  });

  it("serves the browser H.264 instead of HEVC low-latency", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 12, unraidSettings, {
      mode: "hardware",
      browser: true,
    });
    assert.equal(args[args.indexOf("-c:v") + 1], "h264_nvenc");
    assert.equal(args.includes("hevc_nvenc"), false);
    assert.equal(args.includes("-tune"), false);
    assert.equal(args.includes("-readrate"), false);
    assert.equal(args.includes("-vf"), false);
    assert.equal(args[args.indexOf("-rc") + 1], "cbr");
    assert.equal(args[args.indexOf("-profile:a") + 1], "aac_low");
    assert.equal(args.includes("low_delay"), false);
    assert.ok(args.includes("+genpts+discardcorrupt+fastseek"));
  });

  it("copy=1 remuxes without a video encoder even when transcoding is on", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 42, unraidSettings, {
      mode: "hardware",
      copy: true,
    });
    assert.equal(args[args.indexOf("-c:v") + 1], "copy");
    assert.equal(args[args.indexOf("-c:a") + 1], "aac");
    assert.ok(args.includes("-sn"));
    assert.equal(args.includes("hevc_nvenc"), false);
    assert.equal(args.includes("libx264"), false);
    assert.equal(args.includes("-crf"), false);
    assert.equal(args[args.indexOf("-readrate") + 1], "1");
    assert.equal(args[args.indexOf("-readrate_initial_burst") + 1], "3");
    assert.ok(args.indexOf("-readrate") < args.indexOf("-i"));
    assert.equal(args[args.indexOf("-probesize") + 1], "524288");
    assert.equal(args[args.indexOf("-analyzeduration") + 1], "500000");
    assert.equal(args[args.indexOf("-max_interleave_delta") + 1], "0");
    assert.equal(args[args.indexOf("-ss") + 1], "42");
    assert.ok(args.includes("+genpts+discardcorrupt+nobuffer+fastseek"));
    assert.ok(args.includes("+resend_headers"));
    assert.equal(args.includes("dump_extra=freq=keyframe"), false);
  });

  it("paces the live transcode at 1x but leaves the browser path alone", () => {
    const live = buildLiveFfmpegArgs("http://plex/file", 5, unraidSettings, { mode: "hardware" });
    assert.equal(live[live.indexOf("-readrate") + 1], "1");
    assert.ok(live.indexOf("-readrate") < live.indexOf("-i"));
    // NVENC and CPU transcodes: 1x after a 3 s start burst, both input options.
    for (const mode of ["hardware", "cpu-decode", "software"] as const) {
      const a = buildLiveFfmpegArgs("http://plex/file", 5, unraidSettings, { mode });
      assert.equal(a[a.indexOf("-readrate") + 1], "1", mode);
      assert.equal(a[a.indexOf("-readrate_initial_burst") + 1], "3", mode);
      assert.ok(a.indexOf("-readrate_initial_burst") < a.indexOf("-i"), mode);
    }
    const old = buildLiveFfmpegArgs("http://plex/file", 5, unraidSettings, { mode: "software" }, {
      readrateInitialBurst: false,
    });
    assert.equal(old[old.indexOf("-readrate") + 1], "1");
    assert.equal(old.includes("-readrate_initial_burst"), false);
  });

  it("drops -readrate_initial_burst on copy for FFmpeg builds older than 6.1", () => {
    const args = buildLiveFfmpegArgs("http://plex/file", 0, unraidSettings, { mode: "hardware", copy: true }, {
      readrateInitialBurst: false,
    });
    assert.equal(args[args.indexOf("-readrate") + 1], "1");
    assert.equal(args.includes("-readrate_initial_burst"), false);
  });

  it("keeps NVENC frames on the GPU only when NVENC_GPU_FRAMES is on", () => {
    const settings = { ...unraidSettings, videoCodec: "h264_nvenc", targetResolution: "1920x1080" };
    const cpuScale = buildLiveFfmpegArgs("http://plex/file", 0, settings, { mode: "hardware" });
    assert.equal(cpuScale.includes("-hwaccel_output_format"), false);
    assert.equal(cpuScale[cpuScale.indexOf("-vf") + 1], "scale=1920x1080,format=yuv420p|nv12");

    const gpu = buildLiveFfmpegArgs("http://plex/file", 0, settings, { mode: "hardware" }, { gpuFrames: true });
    assert.equal(gpu[gpu.indexOf("-hwaccel_output_format") + 1], "cuda");
    assert.equal(gpu[gpu.indexOf("-vf") + 1], "scale_cuda=1920:1080:format=nv12");

    const cpuDecode = buildLiveFfmpegArgs("http://plex/file", 0, settings, { mode: "cpu-decode" }, { gpuFrames: true });
    assert.equal(cpuDecode.includes("-hwaccel_output_format"), false);
    assert.equal(cpuDecode.includes("scale_cuda=1920:1080:format=nv12"), false);
  });
});

test("local files: copy can keep AAC audio, transcodes can be paced", () => {
  const copy = buildCopyFfmpegArgs("/movies/a.mkv", 0, { copyAudio: true });
  const ca = copy.indexOf("-c:a");
  assert.equal(copy[ca + 1], "copy");
  assert.ok(!copy.includes("160k"));
  const paced = buildLiveFfmpegArgs("/movies/a.mkv", 5, null, { mode: "software", browser: true, pace: true });
  assert.ok(paced.indexOf("-readrate") > -1 && paced.indexOf("-readrate") < paced.indexOf("-i"));
  const unpaced = buildLiveFfmpegArgs("http://plex/x", 5, null, { mode: "software", browser: true });
  assert.equal(unpaced.indexOf("-readrate"), -1);
});

test("FFmpeg without -readrate_initial_burst (5.1) still gets 1x pacing and nothing it can't parse", () => {
  for (const args of [
    buildCopyFfmpegArgs("/movies/a.mkv", 0, { readrateInitialBurst: false }),
    buildLiveFfmpegArgs("/movies/a.mkv", 5, null, { mode: "software", browser: true, pace: true }, { readrateInitialBurst: false }),
  ]) {
    assert.equal(args[args.indexOf("-readrate") + 1], "1");
    assert.equal(args.includes("-readrate_initial_burst"), false);
  }
  const withBurst = buildCopyFfmpegArgs("/movies/a.mkv", 0, { readrateInitialBurst: true });
  assert.equal(withBurst[withBurst.indexOf("-readrate_initial_burst") + 1], "3");
});
