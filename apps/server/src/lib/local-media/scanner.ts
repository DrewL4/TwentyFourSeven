import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "../prisma";
import { configuredLocalRoots } from "./paths";
import { reconcileLocalLibraries, type UnavailableFolder } from "./reconcile";
import {
  VIDEO_EXTENSIONS,
  isSampleFile,
  isSeasonDir,
  isSkippedDir,
  parseEpisodeName,
  parseNfo,
  pickArtwork,
  IMAGE_EXTENSIONS,
  type NfoInfo,
} from "./parse";
import { detectYoutubeVideo, findInfoJson, infoJsonFields, parseDateStamp, type InfoJsonFields, type YoutubeVideo } from "./youtube-layout";
import {
  dateValue,
  episodeRowData,
  episodeThumb,
  folderArtwork,
  mergeGenres,
  movieRowData,
  parseProbeTags,
  readProbeTags,
  showRowData,
  sidecarSignature,
  youtubeEpisodeDetails,
  type ProbeTags,
} from "./metadata";

/**
 * Local files source. TwentyFourSeven reads the same folders ESPG/Plex use
 * (mounted read-only) and keeps its own small index, so playback never waits
 * on another service.
 *
 * Rescans are incremental: a file is probed with ffprobe only when its size
 * or modified time changed. Nothing is hashed.
 */

export const LOCAL_SERVER_URL = "local://files";
const MAX_DEPTH = 6;
const PROBE_CONCURRENCY = 2;

export type FolderStatus = {
  path: string;
  ok: boolean;
  kind: "movies" | "shows" | null;
  movies: number;
  shows: number;
  episodes: number;
  problem?: string;
};

export type LocalScanState = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  probed: number;
  skippedUnchanged: number;
  removed: number;
  folders: FolderStatus[];
  /** Folders no longer selected whose titles some channel still uses. */
  unavailable: UnavailableFolder[];
};

/*
 * The custom server (startup scan, timer) and the Next.js route bundle load
 * this file as two separate modules. Keeping the scan state on globalThis lets
 * both see the same scan: Settings shows the startup scan's result, and two
 * scans never run at once.
 */
type Shared = { state: LocalScanState; inFlight: Promise<LocalScanState> | null; timer: NodeJS.Timeout | null };
const g = globalThis as unknown as { __tfsLocalScan?: Shared };
const shared: Shared = (g.__tfsLocalScan ??= {
  state: {
    running: false,
    startedAt: null,
    finishedAt: null,
    lastError: null,
    probed: 0,
    skippedUnchanged: 0,
    removed: 0,
    folders: [],
    unavailable: [],
  },
  inFlight: null,
  timer: null,
});
const state = shared.state;

export function getLocalScanState(): LocalScanState {
  return {
    ...state,
    folders: state.folders.map((f) => ({ ...f })),
    unavailable: (state.unavailable ?? []).map((f) => ({ ...f, titles: [...f.titles] })),
  };
}

type ProbeResult = {
  videoCodec: string | null;
  audioCodec: string | null;
  audioChannels: number | null;
  width: number | null;
  height: number | null;
  pixFmt: string | null;
  durationMs: number | null;
};

export function probeFile(file: string): Promise<ProbeResult & { tags: ProbeTags | null }> {
  return new Promise((resolve, reject) => {
    execFile(
      "ffprobe",
      [
        "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,channels,width,height,pix_fmt:format=duration:format_tags",
        "-of", "json",
        file,
      ],
      { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          const data = JSON.parse(stdout) as {
            streams?: Array<{ codec_type?: string; codec_name?: string; channels?: number; width?: number; height?: number; pix_fmt?: string }>;
            format?: { duration?: string; tags?: Record<string, unknown> };
          };
          const v = data.streams?.find((s) => s.codec_type === "video" && s.codec_name !== "mjpeg" && s.codec_name !== "png");
          const a = data.streams?.find((s) => s.codec_type === "audio");
          const dur = Number(data.format?.duration);
          resolve({
            videoCodec: v?.codec_name ?? null,
            audioCodec: a?.codec_name ?? null,
            audioChannels: a?.channels ?? null,
            width: v?.width ?? null,
            height: v?.height ?? null,
            pixFmt: v?.pix_fmt ?? null,
            durationMs: Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : null,
            tags: parseProbeTags(data.format?.tags),
          });
        } catch (e) {
          reject(e);
        }
      },
    );
  });
}

type FoundVideo = { rel: string; size: number; mtimeMs: number; dirFiles: string[] };

async function walk(root: string): Promise<FoundVideo[]> {
  const out: FoundVideo[] = [];
  async function visit(dirRel: string, depth: number) {
    if (depth > MAX_DEPTH) return;
    let entries;
    try {
      entries = await fs.readdir(path.join(root, dirRel), { withFileTypes: true });
    } catch {
      return;
    }
    const names = entries.map((e) => e.name);
    for (const e of entries) {
      const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!isSkippedDir(e.name)) await visit(rel, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      const ext = path.extname(e.name).toLowerCase();
      if (!VIDEO_EXTENSIONS.has(ext) || isSampleFile(e.name)) continue;
      try {
        const st = await fs.stat(path.join(root, rel));
        if (st.size < 1024) continue;
        out.push({ rel, size: st.size, mtimeMs: Math.floor(st.mtimeMs), dirFiles: names });
      } catch {
        // vanished mid-scan
      }
    }
  }
  await visit("", 0);
  return out;
}

function findCaseInsensitive(files: string[], name: string): string | undefined {
  const l = name.toLowerCase();
  return files.find((f) => f.toLowerCase() === l);
}

function guessKind(root: string, videos: FoundVideo[]): "MOVIE" | "SHOW" {
  const base = path.basename(root).toLowerCase();
  if (/(^|[^a-z])(tv|shows?|series|anime|episodes?)([^a-z]|$)/.test(base)) return "SHOW";
  if (/movie|film/.test(base)) return "MOVIE";
  const eps = videos.filter((v) => {
    const parts = v.rel.split("/");
    return parseEpisodeName(parts[parts.length - 1], parts[parts.length - 2]) !== null;
  }).length;
  return eps > videos.length / 2 ? "SHOW" : "MOVIE";
}

function titleCaseFolder(p: string): string {
  const b = path.basename(p) || p;
  return b.length <= 3 ? b.toUpperCase() : b.charAt(0).toUpperCase() + b.slice(1);
}

async function expandRoots(roots: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const r of roots) {
    // "/media" holding "Movies" and "TV": index each as its own library.
    try {
      const subs = (await fs.readdir(r, { withFileTypes: true })).filter((e) => e.isDirectory());
      const split = subs.filter((e) => /^(movies?|films?|tv|tv shows|shows|series|youtube|youtarr)$/i.test(e.name));
      if (path.basename(r).toLowerCase() === "media" && split.length > 0) {
        for (const s of split) out.push(path.join(r, s.name));
        continue;
      }
    } catch {
      // reported in the folder status
    }
    out.push(r);
  }
  return out;
}

/** The folders a scan reads right now (empty when local files are switched off). */
export async function currentScanRoots(): Promise<string[]> {
  const settings = await prisma.settings.findUnique({ where: { id: "singleton" } });
  if (settings && settings.localMediaEnabled === false) return [];
  return expandRoots(configuredLocalRoots(settings?.localMediaPaths));
}

export async function ensureLocalServer() {
  const existing = await prisma.mediaServer.findFirst({ where: { type: "LOCAL" } });
  if (existing) return existing;
  return prisma.mediaServer.create({
    data: { name: "Local files", url: LOCAL_SERVER_URL, type: "LOCAL", active: true },
  });
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const item = items[i++];
        await fn(item);
      }
    }),
  );
}

type KnownRow = { id: string; relPath: string; kind: string; size: number; mtimeMs: number; durationMs: number | null; metaSig: string | null };
type KnownItems = Map<string, KnownRow>;
type Counters = { probed: number; skipped: number; removed: number; metaOnly?: number };

async function readTextFile(abs: string, maxBytes: number): Promise<string | null> {
  try {
    const st = await fs.stat(abs);
    if (!st.isFile() || st.size > maxBytes) return null;
    return await fs.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

async function readNfoText(abs: string): Promise<NfoInfo | null> {
  const text = await readTextFile(abs, 512 * 1024);
  return text ? parseNfo(text) : null;
}

/**
 * The video file itself is unchanged since the last scan (same size and time).
 * Rows written before sidecar tracking stored max(video, nfo) time, so a stored
 * time at or after the file's own also counts when no signature was kept yet.
 */
function videoUnchanged(prev: KnownRow | undefined, v: FoundVideo): prev is KnownRow {
  if (!prev || !prev.durationMs || prev.size !== v.size) return false;
  return prev.mtimeMs === v.mtimeMs || (prev.metaSig == null && prev.mtimeMs > v.mtimeMs);
}

type Probed = { probe: ProbeResult; tags: ProbeTags | null; reused: boolean };

/**
 * ffprobe the file, or reuse what the DB already has when only its sidecars
 * changed. Null = the file can't be played (error is recorded on its row).
 */
async function probeOrReuse(
  root: string,
  libraryId: string,
  kind: "movie" | "episode",
  v: FoundVideo,
  prev: KnownRow | undefined,
  counters: Counters,
): Promise<Probed | null> {
  if (videoUnchanged(prev, v)) {
    const row = await prisma.localMediaItem.findUnique({
      where: { id: prev.id },
      select: { videoCodec: true, audioCodec: true, audioChannels: true, width: true, height: true, pixFmt: true, durationMs: true, probeTags: true },
    });
    if (row?.durationMs && row.videoCodec) {
      const { probeTags, ...probe } = row;
      counters.metaOnly = (counters.metaOnly ?? 0) + 1;
      return { probe, tags: readProbeTags(probeTags), reused: true };
    }
  }
  try {
    const { tags, ...probe } = await probeFile(path.join(root, v.rel));
    counters.probed++;
    if (!probe.durationMs || !probe.videoCodec) return null;
    return { probe, tags, reused: false };
  } catch (e) {
    const probeError = String((e as Error).message).slice(0, 300);
    await prisma.localMediaItem.upsert({
      where: { libraryId_relPath: { libraryId, relPath: v.rel } },
      create: { libraryId, relPath: v.rel, kind, size: v.size, mtimeMs: v.mtimeMs, probeError },
      update: { kind, size: v.size, mtimeMs: v.mtimeMs, probeError, scannedAt: new Date() },
    });
    return null;
  }
}

/** LocalMediaItem columns written after a successful probe (or reuse). */
function itemData(v: FoundVideo, p: Probed, metaSig: string, art: { posterRel?: string | null; backdropRel?: string | null }) {
  return {
    size: v.size,
    mtimeMs: v.mtimeMs,
    ...p.probe,
    probeError: null,
    probeTags: p.tags ? JSON.stringify(p.tags) : null,
    metaSig,
    posterRel: art.posterRel ?? null,
    backdropRel: art.backdropRel ?? null,
  };
}

type YoutubeMeta = {
  date: { y: number; m: number; d: number };
  title: string;
  summary: string | null;
  channel: string | null;
  genres: string[];
  thumbRel: string | null;
  sig: string;
  /** False when the DB row was current and nothing was read. */
  read: boolean;
};

type ExistingEpisode = { id: string; ratingKey: string; seasonNumber: number; episodeNumber: number; airDate: Date | null; title: string };

/** Sidecars of one YouTube video: .info.json, .nfo, thumbnail. */
function youtubeSidecars(dirFiles: string[], base: string) {
  const infoName = findInfoJson(dirFiles, base);
  const nfoName = findCaseInsensitive(dirFiles, `${base}.nfo`) ?? dirFiles.find((f) => /\.nfo$/i.test(f));
  const art = pickArtwork(dirFiles, base);
  const thumb = art.poster ?? dirFiles.find((f) => IMAGE_EXTENSIONS.has(path.extname(f).toLowerCase()));
  return { infoName, nfoName, thumb };
}

/**
 * Upload date (.info.json, then .nfo aired/premiered, then file time), title,
 * description, channel and categories for one YouTube video. When the video
 * and its sidecars are unchanged, the stored episode row is used and nothing
 * is read from disk.
 */
async function youtubeMeta(root: string, v: FoundVideo, yt: YoutubeVideo, prev: KnownRow | undefined, ex: ExistingEpisode | undefined): Promise<YoutubeMeta> {
  const parts = v.rel.split("/");
  const file = parts[parts.length - 1];
  const base = file.replace(/\.[^.]+$/, "");
  const side = youtubeSidecars(v.dirFiles, base);
  const absDir = path.join(root, yt.videoDir);
  const sig = await sidecarSignature(absDir, [side.infoName, side.nfoName, side.thumb]);
  const thumbRel = side.thumb ? `${yt.videoDir}/${side.thumb}` : null;
  if (videoUnchanged(prev, v) && prev.metaSig === sig && ex?.airDate) {
    const d = ex.airDate;
    return {
      date: { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() },
      title: ex.title,
      summary: null,
      channel: null,
      genres: [],
      thumbRel,
      sig,
      read: false,
    };
  }
  let info: InfoJsonFields | null = null;
  if (side.infoName) {
    const text = await readTextFile(path.join(absDir, side.infoName), 4 * 1024 * 1024);
    if (text) info = infoJsonFields(text);
  }
  const nfo = side.nfoName ? await readNfoText(path.join(absDir, side.nfoName)) : null;
  const details = youtubeEpisodeDetails({ folderTitle: yt.title, info, nfo });
  let date = parseDateStamp(details.uploadDate);
  if (!date) {
    const d = new Date(v.mtimeMs);
    date = { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
  }
  return { date, title: details.title, summary: details.summary, channel: details.channel, genres: details.genres, thumbRel, sig, read: true };
}

/**
 * YouTube (Youtarr) downloads: one show per channel folder, one episode per
 * video, ordered by upload date (season = upload year, episodes 1..n in date
 * order). Movies indexed earlier for the same files are turned into episodes.
 * The show gets the channel as its studio and the videos' YouTube categories
 * as genres, so channel rules on studio/genre can pick new channels up.
 */
async function indexYoutubeShows(
  root: string,
  libraryId: string,
  videos: FoundVideo[],
  youtube: Map<string, YoutubeVideo>,
  known: KnownItems,
  seen: Set<string>,
  counters: Counters,
  status: FolderStatus,
): Promise<void> {
  const byShow = new Map<string, FoundVideo[]>();
  for (const v of videos) {
    const showDir = youtube.get(v.rel)!.showDir;
    const list = byShow.get(showDir) ?? [];
    list.push(v);
    byShow.set(showDir, list);
  }
  for (const [showDir, eps] of byShow) {
    seen.add(showDir);
    let showFiles: string[] = [];
    try {
      showFiles = await fs.readdir(path.join(root, showDir));
    } catch {
      continue;
    }
    const channelFolder = path.basename(showDir);
    const art = folderArtwork(showFiles);
    const nfoName = findCaseInsensitive(showFiles, "tvshow.nfo");
    const showNfo = nfoName ? await readNfoText(path.join(root, showDir, nfoName)) : null;
    const existingShow = await prisma.mediaShow.findUnique({
      where: { libraryId_ratingKey: { libraryId, ratingKey: showDir } },
      select: { id: true, genres: true, studio: true, year: true },
    });
    const existing = new Map<string, ExistingEpisode>(
      existingShow
        ? (
            await prisma.mediaEpisode.findMany({
              where: { showId: existingShow.id },
              select: { id: true, ratingKey: true, seasonNumber: true, episodeNumber: true, airDate: true, title: true },
            })
          ).map((e) => [e.ratingKey, e])
        : [],
    );

    const metas = new Map<string, YoutubeMeta>();
    for (const v of eps) metas.set(v.rel, await youtubeMeta(root, v, youtube.get(v.rel)!, known.get(v.rel), existing.get(v.rel)));
    const key = (v: FoundVideo) => {
      const d = metas.get(v.rel)!.date;
      return d.y * 10000 + d.m * 100 + d.d;
    };
    const sorted = [...eps].sort((a, b) => key(a) - key(b) || a.rel.localeCompare(b.rel, undefined, { numeric: true }));

    // Channel-level details: tvshow.nfo wins, then what the videos say.
    const readMetas = [...metas.values()].filter((m) => m.read);
    const channelName = showNfo?.studio ?? readMetas.find((m) => m.channel)?.channel ?? existingShow?.studio ?? channelFolder;
    const categories = readMetas.flatMap((m) => m.genres);
    const firstYear = sorted.length ? metas.get(sorted[0].rel)!.date.y : null;
    // No channel poster: the newest video thumbnail stands in.
    const newestThumb = [...sorted].reverse().map((v) => metas.get(v.rel)!.thumbRel).find(Boolean) ?? null;
    const posterRel = art.poster ? `${showDir}/${art.poster}` : newestThumb;
    const backdropRel = art.backdrop ? `${showDir}/${art.backdrop}` : newestThumb;
    const showItem = await prisma.localMediaItem.upsert({
      where: { libraryId_relPath: { libraryId, relPath: showDir } },
      create: { libraryId, relPath: showDir, kind: "show", mtimeMs: 0, posterRel, backdropRel },
      update: { kind: "show", posterRel, backdropRel, scannedAt: new Date() },
    });
    const fromNfo = showNfo ? showRowData(showDir, showNfo) : null;
    const showData = {
      title: fromNfo?.title ?? channelFolder,
      year: fromNfo?.year ?? (existingShow?.year != null && firstYear != null ? Math.min(existingShow.year, firstYear) : firstYear),
      summary: fromNfo?.summary ?? null,
      poster: posterRel ? `/images/local/${showItem.id}/poster` : null,
      backdrop: backdropRel ? `/images/local/${showItem.id}/backdrop` : null,
      studio: channelName,
      genres: fromNfo?.genres ?? mergeGenres(existingShow?.genres, categories),
      ...(fromNfo ? { contentRating: fromNfo.contentRating, rating: fromNfo.rating, actors: fromNfo.actors } : {}),
      originallyAvailableAt: fromNfo?.originallyAvailableAt ?? (sorted.length ? dateValue(isoFromParts(metas.get(sorted[0].rel)!.date)) : null),
    };
    const show = await prisma.mediaShow.upsert({
      where: { libraryId_ratingKey: { libraryId, ratingKey: showDir } },
      create: { ...showData, ratingKey: showDir, libraryId },
      update: showData,
    });

    const numbering = new Map<string, { season: number; episode: number }>();
    const perSeason = new Map<number, number>();
    for (const v of sorted) {
      const season = metas.get(v.rel)!.date.y;
      const n = (perSeason.get(season) ?? 0) + 1;
      perSeason.set(season, n);
      numbering.set(v.rel, { season, episode: n });
    }

    for (const v of sorted) {
      seen.add(v.rel);
      const meta = metas.get(v.rel)!;
      const num = numbering.get(v.rel)!;
      const prev = known.get(v.rel);
      const ex = existing.get(v.rel);
      if (!meta.read && ex) {
        // Video and sidecars unchanged: only the numbering can have moved (a video added before it).
        if (ex.seasonNumber !== num.season || ex.episodeNumber !== num.episode) {
          await prisma.mediaEpisode.update({ where: { id: ex.id }, data: { seasonNumber: num.season, episodeNumber: num.episode } });
        }
        counters.skipped++;
        await reclassifyMovieAsEpisode(libraryId, v.rel, show.id, ex.id);
        continue;
      }
      const p = await probeOrReuse(root, libraryId, "episode", v, prev, counters);
      if (!p) continue;
      const item = await prisma.localMediaItem.upsert({
        where: { libraryId_relPath: { libraryId, relPath: v.rel } },
        create: { libraryId, relPath: v.rel, kind: "episode", ...itemData(v, p, meta.sig, { posterRel: meta.thumbRel }) },
        update: { kind: "episode", ...itemData(v, p, meta.sig, { posterRel: meta.thumbRel }), scannedAt: new Date() },
      });
      const data = {
        title: meta.title,
        summary: meta.summary ?? p.tags?.description ?? null,
        duration: p.probe.durationMs!,
        seasonNumber: num.season,
        episodeNumber: num.episode,
        airDate: dateValue(isoFromParts(meta.date)),
        thumb: meta.thumbRel ? `/images/local/${item.id}/poster` : null,
      };
      const episode = await prisma.mediaEpisode.upsert({
        where: { showId_ratingKey: { showId: show.id, ratingKey: v.rel } },
        create: { ...data, ratingKey: v.rel, showId: show.id },
        update: data,
      });
      await reclassifyMovieAsEpisode(libraryId, v.rel, show.id, episode.id);
    }
  }
  status.shows = await prisma.mediaShow.count({ where: { libraryId } });
}

function isoFromParts(d: { y: number; m: number; d: number }): string {
  return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}

/**
 * A YouTube video that an earlier scan stored as a movie: point channels and
 * guide entries at the new episode (channels get the channel's show), then
 * drop the movie so nothing is listed twice.
 */
async function reclassifyMovieAsEpisode(libraryId: string, rel: string, showId: string, episodeId: string): Promise<void> {
  const movie = await prisma.mediaMovie.findUnique({ where: { libraryId_ratingKey: { libraryId, ratingKey: rel } }, select: { id: true } });
  if (!movie) return;
  for (const cm of await prisma.channelMovie.findMany({ where: { movieId: movie.id } })) {
    await prisma.channelShow.upsert({
      where: { channelId_showId: { channelId: cm.channelId, showId } },
      create: { channelId: cm.channelId, showId, order: cm.order },
      update: {},
    });
  }
  await prisma.program.updateMany({ where: { movieId: movie.id }, data: { movieId: null, episodeId } });
  await prisma.franchiseEntry.updateMany({ where: { movieId: movie.id }, data: { movieId: null, showId } });
  // ChannelMovie rows cascade with the movie; the channel now has the show instead.
  await prisma.mediaMovie.delete({ where: { id: movie.id } });
}

async function scanLibrary(root: string, serverId: string, counters: Counters): Promise<FolderStatus> {
  const status: FolderStatus = { path: root, ok: false, kind: null, movies: 0, shows: 0, episodes: 0 };
  try {
    const st = await fs.stat(root);
    if (!st.isDirectory()) {
      status.problem = "not-a-folder";
      return status;
    }
    await fs.access(root, (await import("node:fs")).constants.R_OK);
  } catch {
    status.problem = "missing";
    return status;
  }

  const videos = await walk(root);
  const kind = guessKind(root, videos);
  status.kind = kind === "MOVIE" ? "movies" : "shows";
  const library = await prisma.mediaLibrary.upsert({
    where: { serverId_key: { serverId, key: root } },
    create: { serverId, key: root, name: titleCaseFolder(root), type: kind },
    update: {},
  });

  // Only the columns the change check and clean-up read; the probe details stay in the DB.
  const known = new Map(
    (
      await prisma.localMediaItem.findMany({
        where: { libraryId: library.id },
        select: { id: true, relPath: true, kind: true, size: true, mtimeMs: true, durationMs: true, metaSig: true },
      })
    ).map((r) => [r.relPath, r]),
  );
  const seen = new Set<string>();

  // Youtarr-style YouTube downloads: each channel folder is one show.
  const rootName = path.basename(root);
  const youtube = new Map<string, YoutubeVideo>();
  for (const v of videos) {
    const yt = detectYoutubeVideo(v.rel, v.dirFiles, rootName);
    if (yt) youtube.set(v.rel, yt);
  }
  if (youtube.size > 0 && youtube.size === videos.length && library.type === "MOVIE") {
    // The whole folder is YouTube: it was indexed as movies before, make it a shows library.
    await prisma.mediaLibrary.update({ where: { id: library.id }, data: { type: "SHOW" } });
    library.type = "SHOW";
  }

  // A folder keeps the kind it was first indexed as (channels point at it),
  // except a folder that turns out to be all YouTube downloads (above).
  const libKind = library.type;
  status.kind = libKind === "MOVIE" ? "movies" : "shows";

  if (videos.length === 0) {
    status.ok = true;
    status.problem = "empty";
    return status;
  }

  const rest = videos.filter((v) => !youtube.has(v.rel));
  if (youtube.size > 0) {
    await indexYoutubeShows(root, library.id, videos.filter((v) => youtube.has(v.rel)), youtube, known, seen, counters, status);
  }

  if (rest.length === 0) {
    // only YouTube videos here
  } else if (library.type === "MOVIE") {
    // One query for which files already have a movie row, instead of one per file.
    const moviesIndexed = new Set(
      (await prisma.mediaMovie.findMany({ where: { libraryId: library.id }, select: { ratingKey: true } })).map(
        (m) => m.ratingKey,
      ),
    );
    await mapLimit(rest, PROBE_CONCURRENCY, async (v) => {
      seen.add(v.rel);
      const parts = v.rel.split("/");
      const file = parts[parts.length - 1];
      const dirRel = parts.slice(0, -1).join("/");
      const base = file.replace(/\.[^.]+$/, "");
      const videosInDir = v.dirFiles.filter((f) => VIDEO_EXTENSIONS.has(path.extname(f).toLowerCase()) && !isSampleFile(f));
      const single = videosInDir.length === 1;
      const nfoName = findCaseInsensitive(v.dirFiles, `${base}.nfo`) ?? (single ? findCaseInsensitive(v.dirFiles, "movie.nfo") : undefined);
      const art = pickArtwork(v.dirFiles, base);
      // Only use folder-level poster.jpg when the folder holds this one movie.
      const own = (f?: string) => (f && (single || f.toLowerCase().startsWith(base.toLowerCase())) ? f : undefined);
      const posterName = own(art.poster);
      const backdropName = own(art.backdrop) ?? (single ? folderArtwork(v.dirFiles).backdrop : undefined);
      const absDir = dirRel ? path.join(root, dirRel) : root;
      const sig = await sidecarSignature(absDir, [nfoName, posterName, backdropName]);
      const prev = known.get(v.rel);
      if (videoUnchanged(prev, v) && prev.metaSig === sig && moviesIndexed.has(v.rel)) {
        counters.skipped++;
        return;
      }
      const p = await probeOrReuse(root, library.id, "movie", v, prev, counters);
      if (!p) return;
      const artRel = (f?: string) => (f ? (dirRel ? `${dirRel}/${f}` : f) : null);
      const posterRel = artRel(posterName);
      const backdropRel = artRel(backdropName);
      const item = await prisma.localMediaItem.upsert({
        where: { libraryId_relPath: { libraryId: library.id, relPath: v.rel } },
        create: { libraryId: library.id, relPath: v.rel, kind: "movie", ...itemData(v, p, sig, { posterRel, backdropRel }) },
        update: { ...itemData(v, p, sig, { posterRel, backdropRel }), scannedAt: new Date() },
      });
      const nfo = nfoName ? await readNfoText(path.join(absDir, nfoName)) : null;
      const data = {
        ...movieRowData({ fileName: file, folderName: single && dirRel ? parts[parts.length - 2] : null, nfo, tags: p.tags }),
        duration: p.probe.durationMs!,
        poster: posterRel ? `/images/local/${item.id}/poster` : null,
        backdrop: backdropRel ? `/images/local/${item.id}/backdrop` : null,
      };
      await prisma.mediaMovie.upsert({
        where: { libraryId_ratingKey: { libraryId: library.id, ratingKey: v.rel } },
        create: { ...data, ratingKey: v.rel, libraryId: library.id },
        update: data,
      });
    });
  } else {
    // Shows: the first folder level under the root is the show.
    const byShow = new Map<string, FoundVideo[]>();
    for (const v of rest) {
      const parts = v.rel.split("/");
      if (parts.length < 2) continue; // loose files at the root of a TV folder
      const list = byShow.get(parts[0]) ?? [];
      list.push(v);
      byShow.set(parts[0], list);
    }
    for (const [showDir, eps] of byShow) {
      seen.add(showDir);
      let showFiles: string[] = [];
      try {
        showFiles = await fs.readdir(path.join(root, showDir));
      } catch {
        continue;
      }
      const nfoName = findCaseInsensitive(showFiles, "tvshow.nfo");
      const art = folderArtwork(showFiles);
      const showSig = await sidecarSignature(path.join(root, showDir), [nfoName, art.poster, art.backdrop]);
      const prevShow = known.get(showDir);
      let show = await prisma.mediaShow.findUnique({
        where: { libraryId_ratingKey: { libraryId: library.id, ratingKey: showDir } },
        select: { id: true },
      });
      if (!show || !prevShow || prevShow.metaSig !== showSig) {
        const nfo = nfoName ? await readNfoText(path.join(root, showDir, nfoName)) : null;
        const posterRel = art.poster ? `${showDir}/${art.poster}` : null;
        const backdropRel = art.backdrop ? `${showDir}/${art.backdrop}` : null;
        const showItem = await prisma.localMediaItem.upsert({
          where: { libraryId_relPath: { libraryId: library.id, relPath: showDir } },
          create: { libraryId: library.id, relPath: showDir, kind: "show", mtimeMs: 0, metaSig: showSig, posterRel, backdropRel },
          update: { metaSig: showSig, posterRel, backdropRel, scannedAt: new Date() },
        });
        const showData = {
          ...showRowData(showDir, nfo),
          poster: posterRel ? `/images/local/${showItem.id}/poster` : null,
          backdrop: backdropRel ? `/images/local/${showItem.id}/backdrop` : null,
        };
        show = await prisma.mediaShow.upsert({
          where: { libraryId_ratingKey: { libraryId: library.id, ratingKey: showDir } },
          create: { ...showData, ratingKey: showDir, libraryId: library.id },
          update: showData,
          select: { id: true },
        });
      }
      const showId = show.id;
      status.shows++;

      const sorted = [...eps].sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
      const episodesIndexed = new Set(
        (await prisma.mediaEpisode.findMany({ where: { showId }, select: { ratingKey: true } })).map(
          (e) => e.ratingKey,
        ),
      );
      await mapLimit(sorted.map((v, idx) => ({ v, idx })), PROBE_CONCURRENCY, async ({ v, idx }) => {
        seen.add(v.rel);
        const parts = v.rel.split("/");
        const file = parts[parts.length - 1];
        const dirRel = parts.slice(0, -1).join("/");
        const parentDir = parts.length > 2 ? parts[parts.length - 2] : null;
        const base = file.replace(/\.[^.]+$/, "");
        const nfoFile = findCaseInsensitive(v.dirFiles, `${base}.nfo`);
        const thumbFile = episodeThumb(v.dirFiles, base);
        const absDir = path.join(root, dirRel);
        const sig = await sidecarSignature(absDir, [nfoFile, thumbFile]);
        const prev = known.get(v.rel);
        if (videoUnchanged(prev, v) && prev.metaSig === sig && episodesIndexed.has(v.rel)) {
          counters.skipped++;
          return;
        }
        const p = await probeOrReuse(root, library.id, "episode", v, prev, counters);
        if (!p) return;
        const posterRel = thumbFile ? `${dirRel}/${thumbFile}` : null;
        const item = await prisma.localMediaItem.upsert({
          where: { libraryId_relPath: { libraryId: library.id, relPath: v.rel } },
          create: { libraryId: library.id, relPath: v.rel, kind: "episode", ...itemData(v, p, sig, { posterRel }) },
          update: { ...itemData(v, p, sig, { posterRel }), scannedAt: new Date() },
        });
        const epNfo = nfoFile ? await readNfoText(path.join(absDir, nfoFile)) : null;
        const data = {
          ...episodeRowData({
            fileName: file,
            seasonDir: parentDir && isSeasonDir(parentDir) ? parentDir : null,
            nfo: epNfo,
            tags: p.tags,
            fallbackIndex: idx,
          }),
          duration: p.probe.durationMs!,
          thumb: posterRel ? `/images/local/${item.id}/poster` : null,
        };
        await prisma.mediaEpisode.upsert({
          where: { showId_ratingKey: { showId, ratingKey: v.rel } },
          create: { ...data, ratingKey: v.rel, showId },
          update: data,
        });
      });
      status.episodes += await prisma.mediaEpisode.count({ where: { showId } });
    }
  }

  // Remove what disappeared. Never wipe a folder that suddenly looks empty
  // (an unmounted share would otherwise delete every channel's content).
  const gone = [...known.keys()].filter((rel) => !seen.has(rel));
  if (gone.length && seen.size > 0) {
    for (const rel of gone) {
      const row = known.get(rel)!;
      if (row.kind === "movie") {
        await prisma.mediaMovie.deleteMany({ where: { libraryId: library.id, ratingKey: rel } });
      } else if (row.kind === "show") {
        await prisma.mediaShow.deleteMany({ where: { libraryId: library.id, ratingKey: rel } });
      } else {
        await prisma.mediaEpisode.deleteMany({ where: { ratingKey: rel, show: { libraryId: library.id } } });
      }
      await prisma.localMediaItem.delete({ where: { id: row.id } }).catch(() => undefined);
      counters.removed++;
    }
  }

  status.ok = true;
  if (libKind === "MOVIE") status.movies = await prisma.mediaMovie.count({ where: { libraryId: library.id } });
  else status.shows = await prisma.mediaShow.count({ where: { libraryId: library.id } });
  return status;
}

export async function scanLocalMedia(): Promise<LocalScanState> {
  if (shared.inFlight) return shared.inFlight;
  shared.inFlight = (async () => {
    const settings = await prisma.settings.findUnique({ where: { id: "singleton" } });
    state.running = true;
    state.startedAt = new Date().toISOString();
    state.lastError = null;
    const counters: Counters = { probed: 0, skipped: 0, removed: 0, metaOnly: 0 };
    const before = await libraryCounts();
    try {
      if (settings && settings.localMediaEnabled === false) {
        state.folders = [];
        return getLocalScanState();
      }
      const roots = await expandRoots(configuredLocalRoots(settings?.localMediaPaths));
      const server = await ensureLocalServer();
      const folders: FolderStatus[] = [];
      for (const root of roots) {
        folders.push(await scanLibrary(root, server.id, counters));
      }
      state.folders = folders;
      // Only folders the admin picked can retire old ones. With the built-in
      // defaults, a share that is briefly unmounted must never look "unselected".
      const picked = Boolean((settings?.localMediaPaths || "").trim() || (process.env.LOCAL_MEDIA_PATHS || "").trim());
      const readable = folders.filter((f) => f.ok).map((f) => f.path);
      if (picked && readable.length > 0) {
        const report = await reconcileLocalLibraries(server.id, roots, readable);
        state.unavailable = report.unavailable;
        counters.removed += report.dropped;
      } else {
        state.unavailable = [];
      }
    } catch (e) {
      state.lastError = (e as Error).message;
      console.error("[LocalMedia] scan failed:", (e as Error).message);
    } finally {
      state.running = false;
      state.finishedAt = new Date().toISOString();
      state.probed = counters.probed;
      state.skippedUnchanged = counters.skipped;
      state.removed = counters.removed;
      shared.inFlight = null;
    }
    console.log(
      `[LocalMedia] scan done folders=${state.folders.length} probed=${counters.probed} metadata-only=${counters.metaOnly ?? 0} unchanged=${counters.skipped} removed=${counters.removed}`,
    );
    const after = await libraryCounts();
    if (after && before && (after.movies !== before.movies || after.episodes !== before.episodes || after.shows !== before.shows)) {
      await refreshChannelsAfterLocalChange(before, after);
    }
    // Folder list may have changed (Settings, a folder that got its first videos): re-arm the watchers.
    void import("./watcher").then((m) => m.rearmLocalWatch()).catch(() => undefined);
    return getLocalScanState();
  })();
  return shared.inFlight;
}



type LibraryCounts = { movies: number; shows: number; episodes: number };

async function libraryCounts(): Promise<LibraryCounts | null> {
  try {
    const [movies, shows, episodes] = await Promise.all([
      prisma.mediaMovie.count(),
      prisma.mediaShow.count(),
      prisma.mediaEpisode.count(),
    ]);
    return { movies, shows, episodes };
  } catch {
    return null;
  }
}

/**
 * Local files changed (new movie, new episode, new YouTube video or channel,
 * or a Youtarr video reclassified from movie to episode). Plex syncs already
 * run channel automation afterwards; local scans now do the same, and channels
 * that play a changed show get their upcoming schedule rebuilt so the new
 * episodes are in the guide without anyone pressing anything.
 */
async function refreshChannelsAfterLocalChange(before: LibraryCounts, after: LibraryCounts): Promise<void> {
  try {
    const { channelAutomationService } = await import("../channel-automation-service");
    await channelAutomationService.processAutomatedChannels();
  } catch (e) {
    console.error("[LocalMedia] channel automation after scan failed:", (e as Error).message);
  }
  try {
    const { programmingService } = await import("../programming-service");
    const channels = await prisma.channel.findMany({
      where: {
        OR: [
          { channelShows: { some: { show: { library: { server: { type: "LOCAL" } } } } } },
          { channelMovies: { some: { movie: { library: { server: { type: "LOCAL" } } } } } },
        ],
      },
      select: { id: true },
    });
    for (const c of channels) await programmingService.generateProgramsForChannel(c.id);
    console.log(
      `[LocalMedia] library changed movies ${before.movies}->${after.movies}, shows ${before.shows}->${after.shows}, episodes ${before.episodes}->${after.episodes}; refreshed ${channels.length} channel(s)`,
    );
  } catch (e) {
    console.error("[LocalMedia] programming refresh after scan failed:", (e as Error).message);
  }
}

export function startLocalMediaScheduler(): void {
  if (shared.timer) return;
  const minutes = Math.max(5, Number(process.env.LOCAL_MEDIA_SCAN_MINUTES) || 60);
  void import("./watcher").then((m) => m.startLocalWatch()).catch((e) => console.error("[LocalMedia] folder watcher did not start:", (e as Error).message));
  setTimeout(() => void scanLocalMedia(), 5_000).unref?.();
  shared.timer = setInterval(() => void scanLocalMedia(), minutes * 60_000);
  shared.timer.unref?.();
}
