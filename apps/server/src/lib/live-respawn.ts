/**
 * Decisions for an FFmpeg that is already feeding a viewer: where a respawn
 * seeks, which stderr lines matter, and what an exit means. Kept pure so the
 * video route stays a thin caller and every rule is unit-tested.
 *
 * The 24/7 "show restarts ~1 min in" class of bugs came from two habits:
 * SIGKILLing a healthy encoder on one matching stderr line, and respawning at
 * a stale offset. Both are decided here.
 */
import type { LiveEncodeMode } from './ffmpeg-live-args';

/** No stdout bytes for this long while FFmpeg is alive and not backpressured = stalled. */
export const FFMPEG_STDOUT_STALL_MS = 12_000;

export type StderrKind = 'network' | 'codec' | 'gpu' | 'encoder-missing';

const GPU_PATTERNS = [
  /nvenc/i, /cuInit/i, /cuda/i, /qsv/i, /vaapi/i, /videotoolbox/i,
  /No such device/i, /device not present/i, /resource temporarily unavailable/i, /CUDA_ERROR/i,
];
const NETWORK_PATTERNS = [
  /network/i, /timeout/i, /connection/i, /ECONNREFUSED/i, /ENOTFOUND/i, /ETIMEDOUT/i,
  // Plex/HTTP input dropped mid-file. FFmpeg still exits 0 after these, which
  // used to look like "program finished" and jumped to the next one.
  /ends prematurely/i, /partial file/i, /Input\/output error/i,
];
const CODEC_PATTERNS = [/codec/i, /encoder/i, /decoder/i, /unsupported/i, /Invalid data/i];

/** What a stderr chunk is about (most specific first), or null for noise. */
export function classifyStderr(text: string): StderrKind | null {
  if (/unknown encoder/i.test(text)) return 'encoder-missing';
  if (GPU_PATTERNS.some((p) => p.test(text))) return 'gpu';
  if (NETWORK_PATTERNS.some((p) => p.test(text))) return 'network';
  if (CODEC_PATTERNS.some((p) => p.test(text))) return 'codec';
  return null;
}

export type StderrAction =
  /** Encoder can't start: kill and drop to libx264. */
  | 'fallback-software'
  /** GPU can't start: kill and step down hardware -> cpu-decode -> software. */
  | 'step-down'
  /** Pass-through can't start: kill and transcode this program. */
  | 'copy-failure'
  /** Note it; the exit code (or a stdout stall) decides later. */
  | 'log';

/**
 * Only an init failure (nothing written yet) is worth killing for. Once media
 * bytes flow, FFmpeg prints warnings it recovers from (a corrupt frame, a
 * slow Plex read); killing it there restarted a healthy stream.
 */
export function stderrAction(
  kind: StderrKind | null,
  ctx: { bytesOut: number; encodeMode: LiveEncodeMode; copy: boolean },
): StderrAction {
  if (!kind || ctx.bytesOut > 0) return 'log';
  if (kind === 'encoder-missing') return ctx.copy ? 'copy-failure' : 'fallback-software';
  if (kind === 'gpu') return !ctx.copy && ctx.encodeMode !== 'software' ? 'step-down' : 'log';
  if (kind === 'codec' && ctx.copy) return 'copy-failure';
  return 'log';
}

export type ExitAction =
  /** The remux itself can't handle this video: transcode the same program. */
  | 'copy-failure'
  /** GPU encode died: next encoder down, same program, live position. */
  | 'step-down'
  /** Same program, same encoder, recomputed position. */
  | 'recover'
  /** The file really finished: chain the next program. */
  | 'next-program';

export function exitAction(ctx: {
  code: number | null;
  copy: boolean;
  encodeMode: LiveEncodeMode;
  bytesOut: number;
  /** stderr kinds this process printed. */
  seen: ReadonlySet<StderrKind>;
}): ExitAction {
  if (ctx.code === 0) {
    // FFmpeg exits 0 when its HTTP input drops mid-file: that is not the end.
    return ctx.seen.has('network') ? 'recover' : 'next-program';
  }
  if (ctx.copy) {
    // Nothing remuxed, or the remux hit a codec problem: transcode instead.
    // A pass-through that ran and then died (network, kill) stays direct.
    return ctx.bytesOut === 0 || ctx.seen.has('codec') ? 'copy-failure' : 'recover';
  }
  return ctx.encodeMode === 'software' ? 'recover' : 'step-down';
}

/** stdout went quiet while FFmpeg is alive and nobody is applying backpressure. */
export function isStdoutStalled(ctx: {
  bytesOut: number;
  lastOutputAtMs: number;
  nowMs: number;
  alive: boolean;
  paused: boolean;
  stallMs?: number;
}): boolean {
  if (!ctx.alive || ctx.paused || ctx.bytesOut === 0) return false;
  return ctx.nowMs - ctx.lastOutputAtMs > (ctx.stallMs ?? FFMPEG_STDOUT_STALL_MS);
}

/**
 * Seek for a respawn of the program that is on air. `scheduleSeek` is where
 * the guide says we are now; `playedSeek` is the start seek plus wall-clock
 * time played. Take the later one: behind the schedule means the respawn
 * catches up to the live point, and a program started early (right after the
 * previous file ended) must not replay what the viewer already saw.
 */
export function respawnSeekSeconds(ctx: {
  scheduleActive: boolean;
  scheduleSeek: number;
  playedSeek: number;
}): number {
  const played = Math.max(0, Math.floor(ctx.playedSeek));
  if (!ctx.scheduleActive) return played;
  return Math.max(Math.max(0, Math.floor(ctx.scheduleSeek)), played);
}

/** Catchup resumes at start seek + time played, never past the program's end. */
export function catchupRespawnSeekSeconds(ctx: {
  initialSeekSeconds: number;
  playbackStartedAtMs: number;
  nowMs: number;
  maxSeekSeconds?: number;
}): number {
  const elapsed = Math.max(0, Math.floor((ctx.nowMs - ctx.playbackStartedAtMs) / 1000));
  const seek = ctx.initialSeekSeconds + elapsed;
  return ctx.maxSeekSeconds != null ? Math.min(seek, Math.max(0, ctx.maxSeekSeconds)) : seek;
}
