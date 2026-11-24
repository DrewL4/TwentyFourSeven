import { ffmpegCanToneMap, ffmpegSupportsReadrateInitialBurst } from '@/lib/ffmpeg-capabilities';
import { planHdrToneMap, type HdrToneMap } from '@/lib/hdr-tone-map';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { TimingService } from '@/lib/timing-service';
import { PlexAPI } from '@/lib/plex';
import { spawn, ChildProcess } from 'child_process';
import { PassThrough } from 'stream';
import { streamMonitorService, resumeSeekSeconds } from '@/lib/stream-monitor-service';
import { TsTimeline } from '@/lib/ts-timeline';
import { streamRecoveryService } from '@/lib/stream-recovery-service';
import { viewingHistoryService } from '@/lib/viewing-history-service';
import { viewingActivity } from '@/lib/viewing-activity-runtime';
import { CatchupService } from '@/lib/catchup-service';
import { shouldRejectNewTranscode } from '@/lib/stream-limit';
import { finalizeStreamSession } from '@/lib/finalize-stream-session';
import {
  sharedLiveTranscodePool,
  createMpegTsNullBurst,
  liveIdleGraceMs,
  type SharedLiveHub,
} from '@/lib/shared-live-transcode';
import { loadLiveProgramForChannel } from '@/lib/resolve-live-program';
import { requireLiveProgram, videoErrorStatus } from '@/lib/live-program-lookup';
import { authorizePlayer } from '@/lib/player-access';
import {
  countViewerStreams,
  limitForViewer,
  resolveViewer,
  shouldRefuseViewer,
  viewerFromAuth,
  viewerKey,
  viewerLimitMessage,
  type ViewerLimit,
} from '@/lib/viewer-limit';
import { resolveLocalStream } from '@/lib/local-media/resolve';
import {
  FFMPEG_STDOUT_STALL_MS,
  catchupRespawnSeekSeconds,
  classifyStderr,
  exitAction,
  isStdoutStalled,
  respawnSeekSeconds,
  stderrAction,
  type StderrKind,
} from '@/lib/live-respawn';
import { localCopyProbe } from '@/lib/local-media/copy-probe';
import {
  describeRemoteVideo,
  type LocalProbe,
  type RemoteVideoInfo,
} from '@/lib/local-media/playback';
import { describeCaps, resolveClientCaps } from '@/lib/client-caps';
import { decidePlayback, passThroughAnyway, transcodeDecision, type PlaybackDecision } from '@/lib/playback-decision';
import { noteCpuConfiguredTranscode, noteGpuEncodeOk, reportGpuStepDown } from '@/lib/encoder-policy';
import {
  buildCopyFfmpegArgs,
  buildLiveFfmpegArgs,
  initialEncodeMode,
  nextLiveEncodeMode,
  type LiveEncodeMode,
} from '@/lib/ffmpeg-live-args';

// This is a requirement for using readable streams in a NextResponse.
export const dynamic = 'force-dynamic';

const MPEGTS_RESPONSE_HEADERS = {
  'Content-Type': 'video/mp2t',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
  'X-Accel-Buffering': 'no',
};

/**
 * Next.js Node-stream piping logs `failed to pipe response` on IPTV aborts.
 * Pause the source when the HTTP queue is full. Copy remux would otherwise
 * enqueue the entire file in this process.
 */
function asMpegTsBody(passthrough: PassThrough): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      const closeQuietly = () => {
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      passthrough.on('data', (chunk: Buffer) => {
        const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        try {
          controller.enqueue(bytes);
        } catch {
          passthrough.pause();
          return;
        }
        if ((controller.desiredSize ?? 1) <= 0) {
          passthrough.pause();
        }
      });
      passthrough.on('end', closeQuietly);
      passthrough.on('error', (err: NodeJS.ErrnoException) => {
        if (
          err?.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
          err?.name === 'AbortError' ||
          err?.message === 'Premature close'
        ) {
          closeQuietly();
          return;
        }
        try {
          controller.error(err);
        } catch {
          // already closed
        }
      });
    },
    pull() {
      if (!passthrough.destroyed && !passthrough.readableEnded) {
        passthrough.resume();
      }
    },
    cancel() {
      if (!passthrough.destroyed) {
        passthrough.destroy();
      }
    },
  }, new CountQueuingStrategy({ highWaterMark: 4 }));
}

const LIVE_HANDOFF_ATTEMPTS = 12;
const LIVE_HANDOFF_RETRY_MS = 500;
const FFMPEG_SETTINGS_TTL_MS = 15_000;

type CachedFfmpegSettings = Awaited<ReturnType<typeof prisma.ffmpegSettings.findUnique>>;

let ffmpegSettingsCache: { expires: number; row: CachedFfmpegSettings } | null = null;

async function loadFfmpegSettings(): Promise<CachedFfmpegSettings> {
  const now = Date.now();
  if (ffmpegSettingsCache && ffmpegSettingsCache.expires > now) {
    return ffmpegSettingsCache.row;
  }
  const row = await prisma.ffmpegSettings.findUnique({
    where: { id: 'singleton' },
  });
  ffmpegSettingsCache = { expires: now + FFMPEG_SETTINGS_TTL_MS, row };
  return row;
}

async function getProgramInfo(channelNumber: number) {
  return requireLiveProgram(channelNumber, {
    loadLive: (n) => loadLiveProgramForChannel(n),
    channelExists: async (n) =>
      !!(await prisma.channel.findUnique({ where: { number: n }, select: { id: true } })),
  });
}

async function buildFfmpegArgs(
  streamUrl: string,
  seekSeconds: number,
  options?: {
    forceSoftware?: boolean;
    discontinuity?: boolean;
    /** Continue the previous output's MPEG-TS timeline (seconds). */
    outputTsOffset?: number | null;
    mode?: LiveEncodeMode;
    fallback?: boolean;
    copy?: boolean;
    browser?: boolean;
    /** Direct play: remux the program's video as-is (no video encode). */
    directCopy?: { copyAudio: boolean; stripDolbyVision: boolean };
    /** Local file being transcoded: read at 1x. */
    pace?: boolean;
    /** HDR source: tone-map to SDR bt709. */
    toneMap?: HdrToneMap | null;
  },
): Promise<string[]> {
  const ffmpegSettings = await loadFfmpegSettings();
  if (options?.directCopy) {
    return buildCopyFfmpegArgs(streamUrl, seekSeconds, {
      discontinuity: options.discontinuity,
      outputTsOffset: options.outputTsOffset,
      logLevel: ffmpegSettings?.logLevel,
      copyAudio: options.directCopy.copyAudio,
      stripDolbyVision: options.directCopy.stripDolbyVision,
      readrateInitialBurst: ffmpegSupportsReadrateInitialBurst(),
    });
  }
  const mode: LiveEncodeMode = options?.forceSoftware
    ? 'software'
    : options?.mode ?? 'hardware';
  return buildLiveFfmpegArgs(
    streamUrl,
    seekSeconds,
    ffmpegSettings,
    {
      mode,
      discontinuity: options?.discontinuity,
      outputTsOffset: options?.outputTsOffset,
      fallback: options?.forceSoftware === true || options?.fallback === true,
      copy: options?.copy === true,
      browser: options?.browser === true,
      pace: options?.pace === true,
      toneMap: options?.toneMap ?? null,
    },
    {
      hwaccelMethod: process.env.FFMPEG_HWACCEL_METHOD,
      hardwareDevice: process.env.HARDWARE_ACCEL_DEVICE,
      readrateInitialBurst: ffmpegSupportsReadrateInitialBurst(),
      gpuFrames: process.env.NVENC_GPU_FRAMES === 'true',
    },
  );
}


export async function GET(request: NextRequest) {
  const channelParam = request.nextUrl.searchParams.get('channel');
  if (!channelParam) {
    return new NextResponse('Channel parameter is required', { status: 400 });
  }
  const channelNumber = parseInt(channelParam, 10);
  if (isNaN(channelNumber)) {
    return new NextResponse('Invalid channel number', { status: 400 });
  }

  // ── Catchup / Timeshift support ──
  // Catchup requests arrive with `catchup=true` and one of:
  //   • `time`  – ISO-8601 timestamp
  //   • `utc`   – Unix epoch seconds (IPTV player standard)
  //   • `lutc`  – "live" Unix epoch (current wall-clock when player made request)
  const isCatchup = request.nextUrl.searchParams.get('catchup') === 'true';
  const useBrowser = request.nextUrl.searchParams.get('browser') === '1';
  // Direct play first. What can this client play as it is? (copy=1 / copy=0 /
  // caps=... / browser=1 / User-Agent; see lib/client-caps.ts.)
  const caps = resolveClientCaps({
    params: request.nextUrl.searchParams,
    userAgent: request.headers.get('user-agent'),
    capsHeader: request.headers.get('x-tfs-caps'),
  });
  const timeParam = request.nextUrl.searchParams.get('time');
  const utcParam = request.nextUrl.searchParams.get('utc');
  const lutcParam = request.nextUrl.searchParams.get('lutc');
  const programIdParam = request.nextUrl.searchParams.get('programId');

  // Signed-in browser, a signed link, a device key, or (if allowed) the home network.
  const access = await authorizePlayer(request, { scope: 'video', resource: `ch:${channelNumber}` });
  if (!access.ok) {
    // One line per refused play so "it just spins" shows up in the logs.
    // Status only: never the URL, it carries the key or signed token.
    console.warn(`[Video] refused channel=${channelNumber} status=${access.response.status}`);
    return access.response;
  }

  // Per-person 24/7 limit (looked up while the stream is resolved below).
  const viewerRef = viewerFromAuth(access.auth);
  const viewerLimitPromise: Promise<{ key: string; limit: ViewerLimit } | null> = viewerRef
    ? resolveViewer(viewerRef)
        .then(async (v) => {
          const key = viewerKey(v);
          return key ? { key, limit: await limitForViewer(v) } : null;
        })
        .catch((error) => {
          console.warn('[Video] Could not work out the 24/7 stream limit:', error instanceof Error ? error.message : 'error');
          return null;
        })
    : Promise.resolve(null);

  try {
    let programInfo: any;
    let server: any;
    let timing: { seekOffsetMs: number; isActive: boolean; remainingMs: number };
    let catchupProgramTitle: string | undefined;
    let liveProgramTitle: string | undefined;
    let channelName: string | undefined;
    let liveProgramId: string | undefined;
    let resolvedStreamUrl: string | undefined;
    let resolvedSeekSeconds: number | undefined;
    let localProbe: LocalProbe | null | undefined;
    const streamSettingsPromise = prisma.settings.findUnique({
      where: { id: 'singleton' },
      select: { concurrentStreams: true },
    });

    if (isCatchup) {
      let requestedTime: Date | undefined;
      if (timeParam) {
        requestedTime = new Date(timeParam);
        if (isNaN(requestedTime.getTime())) {
          return new NextResponse('Invalid time value', { status: 400 });
        }
      } else if (utcParam || lutcParam) {
        const utcSeconds = parseInt((utcParam || lutcParam) as string, 10);
        if (isNaN(utcSeconds)) {
          return new NextResponse('Invalid utc value', { status: 400 });
        }
        requestedTime = new Date(utcSeconds * 1000);
      } else if (!programIdParam) {
        return new NextResponse(
          'Catchup requires time, utc, or programId',
          { status: 400 },
        );
      }

      const resolved = await CatchupService.resolveCatchupRequest(channelNumber, {
        requestedTime,
        programId: programIdParam ?? undefined,
      });

      if (!resolved) {
        return new NextResponse(
          'No catchup program found for the requested time or catchup is disabled',
          { status: 404 },
        );
      }

      const { program, seekOffsetMs, remainingMs } = resolved;
      const media = program.movie ?? program.episode;
      const srv =
        program.movie?.library?.server ??
        program.episode?.show?.library?.server;

      if (!media || !srv || (srv.type === 'LOCAL' ? false : !srv.token)) {
        return new NextResponse('Catchup program or media source unavailable', { status: 500 });
      }
      if (srv.type === 'LOCAL') {
        const lib = program.movie?.library ?? program.episode?.show?.library;
        const found = lib ? await resolveLocalStream({ id: lib.id, key: lib.key }, media.ratingKey) : null;
        if (!found) {
          return new NextResponse('This file is no longer in your media folders', { status: 404 });
        }
        resolvedStreamUrl = found.filePath;
        localProbe = found.probe;
      }

      programInfo = media;
      server = srv;
      catchupProgramTitle = CatchupService.getProgramTitle(program);
      timing = {
        seekOffsetMs,
        isActive: true,
        remainingMs,
      };
    } else {
      // Standard live playback
      const liveInfo = await getProgramInfo(channelNumber);
      programInfo = liveInfo.programInfo;
      server = liveInfo.server;
      timing = liveInfo.timing;
      liveProgramId = liveInfo.programId;
      resolvedStreamUrl = liveInfo.streamUrl;
      resolvedSeekSeconds = liveInfo.seekSeconds;
      localProbe = liveInfo.local?.probe;
      liveProgramTitle = liveInfo.programTitle;
      channelName = liveInfo.channelName;
    }

    // ── From here, the rest of the pipeline is shared between live and catchup ──
    
    const isLocal = server.type === 'LOCAL';
    if (!isLocal && !server.token) {
      return new NextResponse('Plex server token is missing.', { status: 500 });
    }

    let streamUrl = resolvedStreamUrl;
    if (!streamUrl && !isLocal) {
      const plex = new PlexAPI({ uri: server.url });
      const mediaParts = await plex.getMediaParts(server.url, server.token, programInfo.ratingKey);

      if (!mediaParts?.partKey) {
        return new NextResponse('Could not get media parts from Plex', { status: 500 });
      }

      streamUrl = `${server.url}${mediaParts.partKey}?X-Plex-Token=${server.token}`;
    }
    if (!streamUrl) {
      return new NextResponse(isLocal ? 'Local file not found' : 'Could not get media parts from Plex', { status: 500 });
    }
    let seekSeconds =
      resolvedSeekSeconds ??
      (timing.seekOffsetMs > 0 ? Math.floor(timing.seekOffsetMs / 1000) : 0);
    // Catchup respawns resume at start seek + time played, never past the end.
    const catchupInitialSeekSeconds = seekSeconds;
    const catchupMaxSeekSeconds = seekSeconds + Math.floor(Math.max(0, timing.remainingMs) / 1000);
    const playbackStartedAtMs = Date.now();

    // Get client IP for session tracking
    const clientIp = request.headers.get('x-forwarded-for')?.split(',')[0] || 
                     request.headers.get('x-real-ip') || 
                     undefined;

    // Channel name and title come from the live resolver. Catchup and any
    // miss still look them up for viewing history.
    if (!channelName) {
      const channel = await prisma.channel.findUnique({
        where: { number: channelNumber },
        select: { name: true },
      });
      channelName = channel?.name;
    }

    let programTitle: string | undefined = catchupProgramTitle || liveProgramTitle;
    if (!programTitle) {
      const currentProgram = (await prisma.channel.findUnique({
        where: { number: channelNumber },
        include: {
          programs: {
            where: { startTime: { lte: new Date() } },
            include: {
              movie: true,
              episode: { include: { show: true } },
            },
            orderBy: { startTime: 'desc' },
            take: 1,
          },
        },
      }))?.programs[0];

      if (currentProgram?.movie) {
        programTitle = currentProgram.movie.title;
      } else if (currentProgram?.episode) {
        programTitle = `${currentProgram.episode.show.title} - ${currentProgram.episode.title || 'Episode'}`;
      }
    }

    // What Plex says about the video (cached with the file part, no extra request).
    let remoteVideo: RemoteVideoInfo | undefined;
    if (!isLocal && server.token) {
      try {
        remoteVideo = (await new PlexAPI({ uri: server.url }).getMediaParts(server.url, server.token, programInfo.ratingKey))?.media;
      } catch {
        remoteVideo = undefined;
      }
    }
    // Local files: the scan's probe plus one cached ffprobe per file (HDR, DV,
    // bitrate). Needed for copy=1 safety and for the HDR tone map on transcodes.
    if (isLocal) {
      remoteVideo = await localCopyProbe.videoInfo(streamUrl, localProbe);
    }
    // The video now on air (changes at each program handoff); drives the tone map.
    let currentVideo = remoteVideo;
    let hdrLoggedFor: string | null = null;
    const transcodingEnabled = (await loadFfmpegSettings())?.enableTranscoding !== false;
    // Decided for this program now and again at every program handoff.
    let initialDecision: PlaybackDecision = decidePlayback(caps, remoteVideo, { transcodingEnabled });
    let countsAsCopy = initialDecision.action === 'copy';
    /** Every transcode slot was busy at start: keep passing programs through. */
    let keepDirectDespiteCaps = false;

    // Await everything first: from the counts below to createSession nothing
    // yields, so two players can't both take the last slot.
    const [streamSettings, viewer] = await Promise.all([streamSettingsPromise, viewerLimitPromise]);
    streamMonitorService.cleanupStaleSessions();
    let viewerActive = 0;
    if (viewer) {
      const active = countViewerStreams(streamMonitorService.getActiveSessions(), viewer.key, {
        channelNumber,
        clientIp,
      });
      if (shouldRefuseViewer(active, viewer.limit)) {
        console.warn(`[Video] refused channel=${channelNumber} status=429 viewer=${active}/${viewer.limit.allowed}`);
        return NextResponse.json(
          { error: viewerLimitMessage(viewer.limit, active) },
          { status: 429, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      viewerActive = active;
    }
    const streamLimit = streamSettings?.concurrentStreams ?? 1;
    if (!countsAsCopy && caps.trustUnknownSource && !caps.forceTranscode) {
      const transcodeFull = shouldRejectNewTranscode(
        streamMonitorService.getActiveSessions(),
        channelNumber,
        programInfo.ratingKey,
        streamLimit,
        !isCatchup,
        false,
      );
      if (transcodeFull) {
        // Better a pass-through the player may struggle with than no picture at all.
        console.warn(`[Video] direct play kept channel=${channelNumber} client=${caps.id}: ${initialDecision.reason}, but every transcode slot is in use`);
        initialDecision = passThroughAnyway(remoteVideo, `${initialDecision.reason}; transcode slots full`);
        countsAsCopy = initialDecision.action === 'copy';
        keepDirectDespiteCaps = countsAsCopy;
      }
    }
    if (
      shouldRejectNewTranscode(
        streamMonitorService.getActiveSessions(),
        channelNumber,
        programInfo.ratingKey,
        streamLimit,
        !isCatchup,
        countsAsCopy,
      )
    ) {
      console.warn(`[Video] refused channel=${channelNumber} status=503 transcodes=${streamLimit}`);
      return NextResponse.json(
        {
          error: `Maximum concurrent streams (${streamLimit}) reached. Try again later.`,
        },
        { status: 503 },
      );
    }

    // Create stream session for monitoring
    const sessionId = streamMonitorService.createSession(
      channelNumber,
      { ratingKey: programInfo.ratingKey },
      clientIp,
      { sharedLive: !isCatchup, copyRemux: countsAsCopy, viewer: viewer?.key ?? null },
    );

    // Update session metadata
    streamMonitorService.updateSessionMetadata(sessionId, {
      streamUrl,
      seekSeconds,
      restartedToSoftware: false,
    });

    // Check if IP is blocked before starting session
    if (clientIp) {
      try {
        const isBlocked = await viewingHistoryService.isIpBlocked(clientIp);
        if (isBlocked) {
          streamMonitorService.dropSession(sessionId);
          return NextResponse.json(
            { error: 'Access denied: IP address is blocked' },
            { status: 403 }
          );
        }
      } catch (error) {
        // Don't block on check errors, but log them
        console.error('[Video] Error checking IP block status:', error);
      }

      // Record viewing session start
      viewingHistoryService.recordSessionStart(
        sessionId,
        clientIp,
        channelNumber,
        channelName,
        programTitle
      ).catch((error: any) => {
        if (error.message?.includes('blocked')) {
          // IP was blocked during recordSessionStart
          return NextResponse.json(
            { error: 'Access denied: IP address is blocked' },
            { status: 403 }
          );
        }
        // Don't block streaming on history logging errors
      });
    }

    // Tell WatchTower who is watching (throttled, fire-and-forget; never slows the stream).
    viewingActivity.emit({
      playlistUsername: access.auth.login?.username,
      email: access.auth.email,
      clientIp,
      what: [channelName ? `Channel ${channelNumber} ${channelName}` : `Channel ${channelNumber}`, programTitle]
        .filter(Boolean)
        .join(' - '),
    });

    // Shared passthrough for the lifetime of the HTTP response
    // ~0.5-2 s of video per viewer, so one slow read doesn't stall the encoder.
    const passthrough = new PassThrough({
      highWaterMark: 512 * 1024,
    });
    // Open HTTP stream = watched (live and catchup): never stale while open.
    streamMonitorService.setClientProbe(
      sessionId,
      () => !request.signal.aborted && !passthrough.destroyed && !passthrough.writableEnded,
    );
    const useSharedLive = !isCatchup;

    let liveHub: SharedLiveHub | null = null;
    let shouldStartFfmpeg = true;

    if (useSharedLive) {
      const joined = await sharedLiveTranscodePool.joinOrCreateLiveHub({
        channelNumber,
        ratingKey: programInfo.ratingKey,
        sessionId,
        streamUrl,
        seekSeconds,
        passthrough,
        copy: countsAsCopy,
        browser: useBrowser,
        profile: caps.id,
      });
      liveHub = joined.hub;
      shouldStartFfmpeg = joined.shouldStartFfmpeg;

      if (!shouldStartFfmpeg) {
        if (liveHub.ffmpeg) {
          streamMonitorService.setFfmpegPidForSessions(
            [...liveHub.viewers.keys()],
            liveHub.ffmpeg,
          );
        }

        let joinerFinalized = false;
        const endJoinerSession = () => {
          if (joinerFinalized) {
            return;
          }
          joinerFinalized = true;
          const session = streamMonitorService.getSession(sessionId);
          viewingHistoryService
            .recordSessionEnd(
              sessionId,
              'completed',
              'Client disconnected',
              session
                ? {
                    lastError: session.lastError,
                    errorHistory: session.errorHistory,
                    recoveryAttempts: session.recoveryAttempts,
                    status: session.status,
                  }
                : undefined,
            )
            .catch((error) => {
              console.error('[Video] Failed to record session end:', error);
            });
          finalizeStreamSession(sessionId, { killFfmpeg: true });
        };

        request.signal.addEventListener('abort', endJoinerSession);
        passthrough.on('close', endJoinerSession);
        passthrough.on('error', endJoinerSession);

        return new NextResponse(asMpegTsBody(passthrough) as any, {
          status: 200,
          headers: MPEGTS_RESPONSE_HEADERS,
        });
      }
    }

    let restartedToSoftware = false;
    let encodeMode: LiveEncodeMode = 'hardware';
    let preferredMode: LiveEncodeMode = 'hardware';
    let encoderStepInFlight = false;
    let currentFfmpeg: ChildProcess | null = null;
    let isAborted = false;
    let sessionFinalized = false;
    let mpegtsDiscontinuity = false;
    /**
     * Every FFmpeg respawn (next program, encoder step-down, recovery) joins
     * the same HTTP stream. Without a shared timeline the player sees time
     * restart at ~0 and freezes until it catches up to the old end.
     */
    const tsTimeline = new TsTimeline();
    /** Options of the FFmpeg start that is running, so a recovery respawn repeats it (direct play stays direct). */
    let lastBuildOptions: Parameters<typeof buildFfmpegArgs>[2];
    const buildFfmpegArgsOnTimeline: typeof buildFfmpegArgs = (url, seek, opts) => {
      let merged = opts;
      if (opts?.mode !== undefined) {
        lastBuildOptions = opts;
      } else {
        // Stream recovery: keep what the current start decided (copy or transcode, browser, tone map).
        merged = { ...lastBuildOptions, ...opts };
        if (merged.forceSoftware) {
          if (merged.directCopy) {
            // A pass-through has no encoder to fall back from.
            merged = { ...merged, forceSoftware: false };
          } else if (merged.mode !== 'software' && !reportGpuStepDown(channelNumber, merged.mode ?? 'hardware', 'software', 'stream recovery gave up on the GPU encoder')) {
            merged = { ...merged, forceSoftware: false, mode: 'cpu-decode' };
          }
        }
      }
      return buildFfmpegArgs(url, seek, { ...merged, outputTsOffset: tsTimeline.nextOffsetSeconds() });
    };
    const ignoredClosePids = new Set<number>();
    /** A local file is being copied right now (no encode). */
    let autoCopyActive = false;
    /** Local files that failed to copy this session; transcode them instead. */
    const copyFailedKeys = new Set<string>();

    /**
     * Direct play failed (FFmpeg couldn't remux this video, or the client can't
     * take it). Switch this program to a GPU transcode on the same stream.
     * `transient` (a network error) is left to stream recovery, which retries
     * the pass-through. Returns true when handled.
     */
    const handleCopyFailure = (reason: string, opts?: { transient?: boolean }): boolean => {
      if (autoCopyActive && !isAborted) {
        if (opts?.transient) {
          return false;
        }
        autoCopyActive = false;
        copyFailedKeys.add(String(programInfo.ratingKey));
        streamMonitorService.addError(sessionId, `${reason}; direct play failed, transcoding this program instead`);
        console.warn(`[Video] direct play failed channel=${channelNumber} client=${caps.id}: ${reason.replace(/\s+/g, ' ').slice(0, 200)}; transcoding this program instead`);
        mpegtsDiscontinuity = true;
        beginLiveEncoderGap();
        startFfmpeg(preferredMode).catch((err) => {
          streamMonitorService.addError(sessionId, `Transcode fallback failed: ${err.message}`);
          failOpenStream();
        });
        return true;
      }
      return false;
    };
    /** Hub still registered in the pool (not dissolved or reaped after idle grace). */
    const hubStillServing = () =>
      liveHub !== null && sharedLiveTranscodePool.isHubActive(liveHub);
    /** Monitor session to drive recovery: this request's, else the hub's current owner. */
    const lifecycleSessionId = () =>
      liveHub && hubStillServing() ? liveHub.ownerSessionId : sessionId;

    const syncFfmpegToSessions = (child: ChildProcess | null) => {
      if (liveHub) {
        streamMonitorService.setFfmpegPidForSessions(
          [...liveHub.viewers.keys()],
          child,
        );
        streamMonitorService.setFfmpegProcess(liveHub.ownerSessionId, child);
      } else {
        streamMonitorService.setFfmpegProcess(sessionId, child);
      }
    };

    const ignoreClose = (proc: ChildProcess) => {
      if (proc.pid != null) {
        ignoredClosePids.add(proc.pid);
      }
    };

    let handoffTiming: { closedAt: number; loadedAt: number; spawnedAt: number } | null = null;
    const beginLiveEncoderGap = () => {
      if (liveHub) {
        sharedLiveTranscodePool.beginEncoderGap(liveHub);
      }
    };

    const markSoftwareEncode = () => {
      restartedToSoftware = true;
      streamMonitorService.updateSessionMetadata(sessionId, { restartedToSoftware: true });
      if (liveHub) {
        sharedLiveTranscodePool.setRestartedToSoftware(liveHub, true);
      }
    };

    /**
     * hardware (GPU decode + GPU encode) → cpu-decode (GPU encode only)
     * → software (cheap libx264). Skipping straight to libx264 burns CPU
     * when NVENC itself is fine and only CUDA decode failed.
     */
    const stepDownEncoder = (reason: string) => {
      if (handleCopyFailure(reason)) {
        return;
      }
      if (encoderStepInFlight || isAborted) {
        return;
      }
      const next = nextLiveEncodeMode(encodeMode);
      if (!next) {
        streamMonitorService.addError(sessionId, reason);
        failOpenStream();
        return;
      }
      if (!reportGpuStepDown(channelNumber, encodeMode, next, reason)) {
        streamMonitorService.addError(sessionId, `${reason}; CPU encode is disabled`);
        failOpenStream();
        return;
      }
      encoderStepInFlight = true;
      encodeMode = next;
      mpegtsDiscontinuity = true;
      streamMonitorService.addError(sessionId, `${reason}; retrying ${next}`);
      if (next === 'software') {
        markSoftwareEncode();
      }
      beginLiveEncoderGap();
      startFfmpeg(next).catch((err) => {
        streamMonitorService.addError(sessionId, `Encoder fallback failed: ${err.message}`);
        failOpenStream();
      });
    };

    const fallBackToSoftware = (reason: string) => {
      if (handleCopyFailure(reason)) {
        return;
      }
      if (encoderStepInFlight || isAborted || encodeMode === 'software') {
        return;
      }
      if (!reportGpuStepDown(channelNumber, encodeMode, 'software', reason)) {
        streamMonitorService.addError(sessionId, `${reason}; CPU encode is disabled`);
        failOpenStream();
        return;
      }
      encoderStepInFlight = true;
      encodeMode = 'software';
      mpegtsDiscontinuity = true;
      markSoftwareEncode();
      streamMonitorService.addError(sessionId, reason);
      beginLiveEncoderGap();
      startFfmpeg('software').catch((err) => {
        streamMonitorService.addError(sessionId, `Encoder fallback failed: ${err.message}`);
        failOpenStream();
      });
    };

    const failOpenStream = () => {
      streamMonitorService.updateStatus(sessionId, 'failed');
      if (liveHub) {
        sharedLiveTranscodePool.dissolveHub(liveHub, { killFfmpeg: false });
        liveHub = null;
      } else {
        passthrough.end();
      }
      endStreamSession({ killFfmpeg: false });
    };

    function bindFfmpegLifecycle(child: ChildProcess) {
      // A respawn that finished after the viewer left (or after the shared
      // hub was reaped) has nobody to feed: without this it blocked on a full
      // pipe forever, one orphan FFmpeg per late recovery.
      if (isAborted || (liveHub !== null && !hubStillServing())) {
        ignoreClose(child);
        try {
          child.kill('SIGKILL');
        } catch {
          // already gone
        }
        return;
      }
      tsTimeline.startNextOutput();
      child.stdout?.on('data', (chunk: Buffer) => {
        tsTimeline.push(chunk);
      });
      const handoff = handoffTiming;
      if (handoff) {
        handoffTiming = null;
        handoff.spawnedAt = Date.now();
        child.stdout?.once('data', () => {
          const now = Date.now();
          console.log(
            `[Video] handoff channel=${channelNumber} old-exit->next-program-loaded=${handoff.loadedAt - handoff.closedAt}ms loaded->spawn=${handoff.spawnedAt - handoff.loadedAt}ms spawn->first-bytes=${now - handoff.spawnedAt}ms total=${now - handoff.closedAt}ms`,
          );
        });
      }
      if (liveHub) {
        sharedLiveTranscodePool.attachFfmpeg(liveHub, child);
        syncFfmpegToSessions(child);
        child.stdout?.on('data', () => {
          const hub = liveHub;
          if (!hub) {
            return;
          }
          for (const viewerSessionId of hub.viewers.keys()) {
            streamMonitorService.updateOutputActivity(viewerSessionId);
          }
        });
      } else {
        streamMonitorService.setFfmpegProcess(sessionId, child);
        child.stdout?.on('data', () => {
          streamMonitorService.updateOutputActivity(sessionId);
        });
        child.stdout?.pipe(passthrough, { end: false });
      }

      // What this process has done so far: decisions below depend on whether
      // media already reached the viewer.
      let bytesOut = 0;
      let lastOutputAtMs = Date.now();
      const stderrSeen = new Set<StderrKind>();
      child.stdout?.on('data', (chunk: Buffer) => {
        bytesOut += chunk.length;
        lastOutputAtMs = Date.now();
      });

      const killForRestart = () => {
        ignoreClose(child);
        clearInterval(stallTimer);
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      };

      // stdout went quiet while FFmpeg is alive and nobody is backpressuring
      // it (paused by the hub or by pipe() is not a stall).
      const stallTimer = setInterval(() => {
        if (currentFfmpeg !== child || isAborted || (liveHub && !hubStillServing())) {
          return;
        }
        const paused = child.stdout?.isPaused() ?? false;
        const now = Date.now();
        if (paused) {
          lastOutputAtMs = now;
          return;
        }
        if (!isStdoutStalled({ bytesOut, lastOutputAtMs, nowMs: now, alive: child.exitCode === null, paused })) {
          return;
        }
        const reason = `FFmpeg output stalled ${Math.round((now - lastOutputAtMs) / 1000)}s`;
        console.warn(`[Video] ${reason} channel=${channelNumber}; restarting at the current position`);
        streamMonitorService.addError(sessionId, reason);
        killForRestart();
        recoverCurrentProgram(reason);
      }, Math.max(1000, Math.floor(FFMPEG_STDOUT_STALL_MS / 4)));
      stallTimer.unref?.();

      child.stderr?.on('data', (data) => {
        const text = data.toString();
        if (autoCopyActive) {
          const line = text.replace(/\s+/g, ' ').trim().slice(0, 400);
          if (line) {
            console.warn(`[Video] copy ffmpeg channel=${channelNumber}: ${line}`);
          }
        }
        const kind = classifyStderr(text);
        if (!kind) {
          return;
        }
        stderrSeen.add(kind);
        const action = stderrAction(kind, { bytesOut, encodeMode, copy: autoCopyActive });
        const snippet = text.substring(0, 100);
        if (action === 'log') {
          // Non-fatal once media flows: FFmpeg keeps going. The exit code or a
          // stdout stall decides whether anything restarts.
          streamMonitorService.addError(sessionId, `FFmpeg warning (${kind}): ${snippet}`);
          return;
        }
        killForRestart();
        if (action === 'fallback-software') {
          fallBackToSoftware(`Encoder unavailable: ${snippet}`);
        } else if (action === 'step-down') {
          stepDownEncoder(`GPU error: ${snippet}`);
        } else {
          handleCopyFailure(`Codec error: ${snippet}`);
        }
      });

      child.on('error', (error) => {
        clearInterval(stallTimer);
        streamMonitorService.addError(sessionId, `Process error: ${error.message}`);
        if (isAborted || (liveHub && !hubStillServing())) {
          return;
        }
        ignoreClose(child);
        if (handleCopyFailure(`Process error: ${error.message}`, { transient: true })) {
          return;
        }
        recoverCurrentProgram(error.message);
      });

      child.on('close', (code) => {
        clearInterval(stallTimer);
        if (child.pid != null && ignoredClosePids.delete(child.pid)) {
          return;
        }
        if (!currentFfmpeg || currentFfmpeg.pid !== child.pid) {
          return;
        }
        if (liveHub && !hubStillServing()) {
          // Last viewer left (or idle grace expired) and the pool killed FFmpeg.
          isAborted = true;
          liveHub = null;
          return;
        }
        if (isAborted) {
          finishCurrentLiveStream(code);
          return;
        }

        const action = exitAction({ code, copy: autoCopyActive, encodeMode, bytesOut, seen: stderrSeen });
        if (action === 'copy-failure') {
          handleCopyFailure(`FFmpeg remux exited with code ${code}`);
          return;
        }
        if (action === 'step-down') {
          stepDownEncoder(`FFmpeg exited with code ${code}`);
          return;
        }
        if (action === 'recover') {
          // Same program at the recomputed position (a crash, a kill, or an
          // input that dropped mid-file) — never "next program" or 00:00.
          recoverCurrentProgram(
            code === 0 ? 'FFmpeg input ended early (network)' : `FFmpeg exited with code ${code}`,
          );
          return;
        }

        // Live 24/7: the current file ended. Keep the MPEG-TS connection and
        // start the next episode instead of dropping the client.
        if (useSharedLive) {
          handoffTiming = { closedAt: Date.now(), loadedAt: 0, spawnedAt: 0 };
          beginLiveEncoderGap();
          continueLiveToNextProgram()
            .then((continued) => {
              if (continued || isAborted) {
                return;
              }
              finishCurrentLiveStream(code);
            })
            .catch(() => {
              finishCurrentLiveStream(code);
            });
          return;
        }

        finishCurrentLiveStream(code);
      });

      currentFfmpeg = child;
    }

    const endStreamSession = (options?: { killFfmpeg?: boolean }) => {
      if (sessionFinalized) {
        return;
      }
      sessionFinalized = true;
      if (liveHub && options?.killFfmpeg !== false) {
        sharedLiveTranscodePool.dissolveHub(liveHub, { killFfmpeg: true });
        liveHub = null;
        streamMonitorService.dropSession(sessionId);
        streamRecoveryService.cleanup(sessionId);
        return;
      }
      if (options?.killFfmpeg !== false) {
        try {
          currentFfmpeg?.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      finalizeStreamSession(sessionId, {
        killFfmpeg: options?.killFfmpeg ?? true,
      });
    };

    const finishCurrentLiveStream = (code: number | null) => {
      if (isAborted) {
        return;
      }
      const session = streamMonitorService.getSession(sessionId);
      const historyStatus = code === 0 ? 'completed' : 'failed';
      const errorMessage =
        code === 0
          ? 'Stream completed'
          : session?.lastError || 'Stream ended unexpectedly';
      const errorDetails = session
        ? {
            lastError: session.lastError,
            errorHistory: session.errorHistory,
            recoveryAttempts: session.recoveryAttempts,
            status: session.status,
          }
        : undefined;

      viewingHistoryService
        .recordSessionEnd(
          sessionId,
          historyStatus,
          errorMessage,
          errorDetails,
        )
        .catch((error) => {
          console.error('[Video] Failed to record session end:', error);
        });
      if (liveHub) {
        sharedLiveTranscodePool.dissolveHub(liveHub, { killFfmpeg: false });
        liveHub = null;
      } else {
        passthrough.end();
      }
      endStreamSession({ killFfmpeg: false });
    };

    /** Program whose file already finished on this stream (a respawn must not replay it). */
    let lastFinishedProgramId: string | null = null;

    /** Switch this stream (and every hub viewer's session) to another scheduled program. */
    const adoptLiveProgram = async (next: NonNullable<Awaited<ReturnType<typeof loadLiveProgramForChannel>>>) => {
      liveProgramId = next.programId;
      programInfo = next.programInfo;
      streamUrl = next.streamUrl;
      seekSeconds = next.seekSeconds;
      localProbe = next.local?.probe;
      try {
        currentVideo = next.local
          ? await localCopyProbe.videoInfo(next.streamUrl, next.local.probe)
          : next.server.token
            ? (await new PlexAPI({ uri: next.server.url }).getMediaParts(next.server.url, next.server.token, next.programInfo.ratingKey))?.media
            : undefined;
      } catch {
        currentVideo = undefined;
      }
      const metadata = {
        programInfo: next.programInfo,
        streamUrl: next.streamUrl,
        seekSeconds: next.seekSeconds,
      };
      if (liveHub) {
        for (const viewerSessionId of liveHub.viewers.keys()) {
          streamMonitorService.updateSessionMetadata(viewerSessionId, metadata);
        }
        sharedLiveTranscodePool.updateHubProgram(liveHub, {
          ratingKey: next.programInfo.ratingKey,
          streamUrl: next.streamUrl,
          seekSeconds: next.seekSeconds,
        });
      } else {
        streamMonitorService.updateSessionMetadata(sessionId, metadata);
      }
    };

    /** Re-anchor every session on this stream at a respawn's seek. */
    const anchorPosition = (url: string, seek: number) => {
      const ids = liveHub ? [...liveHub.viewers.keys()] : [sessionId];
      for (const id of ids) {
        streamMonitorService.updateSessionMetadata(id, { streamUrl: url, seekSeconds: seek });
      }
      seekSeconds = seek;
    };

    /**
     * Where an in-session respawn (crash, kill, stall, encoder step-down,
     * copy fallback, recovery) starts, worked out now — not the offset the
     * first spawn used. Live: the program on air now (rolling forward if this
     * one's window ended) at max(schedule position, position played).
     * Catchup: start seek + time played.
     */
    const resolveRespawnPosition = async (): Promise<{ streamUrl: string; seekSeconds: number }> => {
      const now = Date.now();
      const owner = streamMonitorService.getSession(lifecycleSessionId());
      const playedSeek = owner ? resumeSeekSeconds(owner, now) : seekSeconds;
      if (!useSharedLive) {
        return {
          streamUrl: streamUrl ?? '',
          seekSeconds: catchupRespawnSeekSeconds({
            initialSeekSeconds: catchupInitialSeekSeconds,
            playbackStartedAtMs,
            nowMs: now,
            maxSeekSeconds: catchupMaxSeekSeconds,
          }),
        };
      }
      let live: Awaited<ReturnType<typeof loadLiveProgramForChannel>> = null;
      try {
        live = await loadLiveProgramForChannel(
          channelNumber,
          lastFinishedProgramId ? { skipProgramId: lastFinishedProgramId } : undefined,
        );
      } catch {
        live = null;
      }
      if (!live) {
        return { streamUrl: streamUrl ?? '', seekSeconds: playedSeek };
      }
      if (live.programId === liveProgramId) {
        return {
          streamUrl: live.streamUrl || streamUrl || '',
          seekSeconds: respawnSeekSeconds({
            scheduleActive: live.timing.isActive,
            scheduleSeek: live.seekSeconds,
            playedSeek,
          }),
        };
      }
      // This program's window is over: pick up whatever is on air now.
      console.log(`[Video] respawn channel=${channelNumber}: program window ended, rolling to ${live.programTitle ?? live.programId} at ${live.seekSeconds}s`);
      if (liveProgramId) {
        lastFinishedProgramId = liveProgramId;
      }
      await adoptLiveProgram(live);
      return { streamUrl: live.streamUrl, seekSeconds: live.seekSeconds };
    };

    /** Restart the program on air at the recomputed position (attempt limits apply). */
    const recoverCurrentProgram = (reason: string) => {
      if (isAborted || (liveHub && !hubStillServing())) {
        return;
      }
      beginLiveEncoderGap();
      mpegtsDiscontinuity = true;
      streamRecoveryService
        .attemptRecovery(lifecycleSessionId(), reason, buildFfmpegArgsOnTimeline, async () => {
          const position = await resolveRespawnPosition();
          anchorPosition(position.streamUrl, position.seekSeconds);
          console.log(`[Video] recover channel=${channelNumber} at ${position.seekSeconds}s: ${reason.slice(0, 120)}`);
          return position;
        })
        .then((result) => {
          if (result.success && result.process) {
            bindFfmpegLifecycle(result.process);
          } else {
            failOpenStream();
          }
        })
        .catch(() => {
          failOpenStream();
        });
    };

    const continueLiveToNextProgram = async (): Promise<boolean> => {
      if (isAborted || !useSharedLive) {
        return false;
      }
      const skipProgramId = liveProgramId;
      for (let attempt = 0; attempt < LIVE_HANDOFF_ATTEMPTS; attempt++) {
        if (isAborted) {
          return false;
        }
        const next = await loadLiveProgramForChannel(channelNumber, {
          skipProgramId,
        });
        if (!next || next.programId === skipProgramId) {
          await new Promise((resolve) => setTimeout(resolve, LIVE_HANDOFF_RETRY_MS));
          continue;
        }
        if (skipProgramId) {
          lastFinishedProgramId = skipProgramId;
        }
        await adoptLiveProgram(next);
        mpegtsDiscontinuity = true;
        if (handoffTiming) {
          handoffTiming.loadedAt = Date.now();
        }
        const child = await startFfmpeg(encodeMode, {
          position: { streamUrl: next.streamUrl, seekSeconds: next.seekSeconds },
        });
        return child !== null;
      }
      return false;
    };

    /**
     * Spawn FFmpeg for this stream. `position` is passed only when the caller
     * just worked it out (first start, next program); every other spawn is a
     * respawn and recomputes where the viewer should be right now.
     */
    async function startFfmpeg(
      mode: LiveEncodeMode,
      options?: { position?: { streamUrl: string; seekSeconds: number } },
    ) {
      if (isAborted) {
        return null;
      }

      // The request that spawned a shared hub keeps driving its FFmpeg after
      // that client leaves. Without this, the first viewer leaving made the
      // next episode handoff or recovery return null and every remaining
      // viewer was dropped (and reconnected, spawning a fresh FFmpeg).
      const currentSession = streamMonitorService.getSession(lifecycleSessionId());
      if (!currentSession && !hubStillServing()) {
        return null;
      }

      let position = options?.position;
      if (!position) {
        position = await resolveRespawnPosition();
        anchorPosition(position.streamUrl, position.seekSeconds);
        console.log(`[Video] respawn channel=${channelNumber} mode=${mode} at ${position.seekSeconds}s`);
      }
      const activeStreamUrl = position.streamUrl || currentSession?.streamUrl || streamUrl;
      if (!activeStreamUrl) {
        return null;
      }
      const activeSeekSeconds = position.seekSeconds;

      encodeMode = mode;
      encoderStepInFlight = false;
      // Direct play first, decided per program: a channel can mix programs that
      // pass through and programs that need a transcode for this client.
      const programKey = String(programInfo.ratingKey);
      const liveSettings = await loadFfmpegSettings();
      const decision: PlaybackDecision = copyFailedKeys.has(programKey)
        ? transcodeDecision('direct play failed earlier on this program')
        : keepDirectDespiteCaps
          ? passThroughAnyway(currentVideo, 'every transcode slot is in use')
          : decidePlayback(caps, currentVideo, { transcodingEnabled: liveSettings?.enableTranscoding !== false });
      autoCopyActive = decision.action === 'copy';
      const fallingBack = !autoCopyActive && mode === 'software' && preferredMode !== 'software';
      console.log(
        `[Video] direct-play channel=${channelNumber} client=${describeCaps(caps)} program=${programKey} video="${describeRemoteVideo(currentVideo)}" -> ${autoCopyActive ? `copy${decision.copyAudio ? '+audio-copy' : ''}${decision.stripDolbyVision ? '+dv-strip' : ''}` : `transcode(${mode})`}: ${decision.reason}`,
      );
      if (!autoCopyActive && (mode === 'software' ? preferredMode === 'software' : false)) {
        noteCpuConfiguredTranscode(channelNumber, liveSettings?.videoCodec);
      }
      // HDR -> SDR only when video is encoded (a pass-through keeps the source as-is).
      const hdr = !autoCopyActive
        ? planHdrToneMap(currentVideo, ffmpegCanToneMap())
        : { toneMap: null };
      if (hdr.log && hdrLoggedFor !== programKey) {
        hdrLoggedFor = programKey;
        const line = `[Video] channel=${channelNumber} ${hdr.log.message}`;
        if (hdr.log.level === 'warn') console.warn(line);
        else console.log(line);
      }
      const ffmpegArgs = await buildFfmpegArgsOnTimeline(activeStreamUrl, activeSeekSeconds, {
        toneMap: hdr.toneMap,
        mode,
        fallback: fallingBack,
        discontinuity: mpegtsDiscontinuity,
        browser: useBrowser,
        directCopy: autoCopyActive
          ? { copyAudio: decision.copyAudio, stripDolbyVision: decision.stripDolbyVision }
          : undefined,
        pace: isLocal && !autoCopyActive,
      });

      const child = spawn('ffmpeg', ffmpegArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
      if (liveHub && fallingBack) {
        sharedLiveTranscodePool.setRestartedToSoftware(liveHub, true);
      }
      if (!autoCopyActive && mode !== 'software') {
        child.stdout?.once('data', noteGpuEncodeOk);
      }
      bindFfmpegLifecycle(child);
      return child;
    }

    const ffmpegSettingsForMode = await loadFfmpegSettings();
    preferredMode = !ffmpegSettingsForMode || ffmpegSettingsForMode.enableTranscoding === false
      ? 'software'
      : initialEncodeMode(ffmpegSettingsForMode.videoCodec);
    encodeMode = preferredMode;
    await startFfmpeg(encodeMode, { position: { streamUrl, seekSeconds } });
    console.log(
      `[Video] start channel=${channelNumber} mode=${useBrowser ? 'browser' : autoCopyActive ? 'copy' : 'transcode'} client=${caps.id}${isLocal ? ' source=local' : ''} encode=${autoCopyActive ? 'copy' : encodeMode} via=${access.auth.via}${viewer ? ` viewer=${viewerActive + 1}/${viewer.limit.allowed}` : ''} session=${sessionId}${isCatchup ? ' catchup' : ''}${remoteVideo ? ` video="${describeRemoteVideo(remoteVideo)}"` : ''}`,
    );

    // Handle client abort / stream close (IPTV clients often drop without a
    // clean abort — passthrough close must still reclaim FFmpeg).
    let clientGoneHandled = false;
    const onClientGone = () => {
      if (clientGoneHandled) {
        return;
      }
      clientGoneHandled = true;

      const session = streamMonitorService.getSession(sessionId);
      viewingHistoryService
        .recordSessionEnd(
          sessionId,
          'completed',
          'Client disconnected',
          session
            ? {
                lastError: session.lastError,
                errorHistory: session.errorHistory,
                recoveryAttempts: session.recoveryAttempts,
                status: session.status,
              }
            : undefined,
        )
        .catch((error) => {
          console.error('[Video] Failed to record session end:', error);
        });

      // Owner disconnect with other viewers: hand off hub, do not kill FFmpeg.
      // Keep this request's FFmpeg event handlers alive so recovery/close still
      // serve remaining viewers until the shared process exits.
      // Last viewer with idle grace: keep FFmpeg warm for a quick re-tune;
      // the pool reaps it when grace expires.
      if (
        liveHub &&
        (liveHub.viewers.size > 1 || (liveIdleGraceMs() > 0 && liveHub.ffmpeg))
      ) {
        sessionFinalized = true;
        finalizeStreamSession(sessionId, { killFfmpeg: true });
        return;
      }

      isAborted = true;
      endStreamSession({ killFfmpeg: true });
    };

    request.signal.addEventListener('abort', onClientGone);
    passthrough.on('close', onClientGone);
    passthrough.on('error', onClientGone);

    // Keep the TCP/HTTP response alive for IPTV clients during FFmpeg seek.
    // Browser MSE needs a real PAT/PMT first — null stuffing alone leaves the
    // player stuck at readyState 0.
    if (!useBrowser) {
      passthrough.write(createMpegTsNullBurst());
    }

    return new NextResponse(asMpegTsBody(passthrough) as any, {
      status: 200,
      headers: MPEGTS_RESPONSE_HEADERS,
    });

  } catch (error: any) {
    const status = videoErrorStatus(error);
    if (status === 404) {
      console.warn(`[Video] channel not found: ${error.channelNumber}`);
    }
    return new NextResponse(error.message, { status });
  }
} 