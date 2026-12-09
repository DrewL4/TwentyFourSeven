import { promises as fs } from "node:fs";
import path from "node:path";
import {
  IMAGE_EXTENSIONS,
  isoDate,
  parseEpisodeName,
  parseMovieName,
  splitNames,
  stripReleaseJunk,
  type NfoInfo,
} from "./parse";
import type { InfoJsonFields } from "./youtube-layout";

/**
 * What a local file says about itself, turned into library rows.
 *
 * Sources, strongest first: a Kodi/Jellyfin NFO next to the file, a yt-dlp /
 * Youtarr .info.json, the file's own tags (ffprobe), then the file and folder
 * names. Pure functions only (no DB), so the rules are easy to test.
 */

/** The file's own container tags, as ffprobe reports them (keys lower-cased). */
export type ProbeTags = {
  title?: string;
  date?: string;
  description?: string;
  genre?: string;
  show?: string;
};

export function parseProbeTags(tags: Record<string, unknown> | undefined | null): ProbeTags | null {
  if (!tags || typeof tags !== "object") return null;
  const lower = new Map<string, string>();
  for (const [k, v] of Object.entries(tags)) {
    if (typeof v === "string" && v.trim()) lower.set(k.toLowerCase(), v.trim());
  }
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = lower.get(k);
      if (v) return v;
    }
    return undefined;
  };
  const out: ProbeTags = {
    title: pick("title")?.slice(0, 300),
    date: pick("date", "date_released", "creation_date_original", "year"),
    description: pick("description", "synopsis", "comment", "summary")?.slice(0, 2000),
    genre: pick("genre")?.slice(0, 200),
    show: pick("show", "album")?.slice(0, 200),
  };
  for (const k of Object.keys(out) as (keyof ProbeTags)[]) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : null;
}

export function readProbeTags(json: string | null | undefined): ProbeTags | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json);
    return v && typeof v === "object" ? (v as ProbeTags) : null;
  } catch {
    return null;
  }
}

/**
 * Encoder junk often lands in the title tag ("x264", "HandBrake", a release
 * name with dots). Only a clean, human title is used, and only as a fallback.
 */
function usableTagTitle(t: string | undefined): string | undefined {
  if (!t) return undefined;
  if (/^(untitled|video|movie|title|track\s*\d*)$/i.test(t)) return undefined;
  if (/handbrake|ffmpeg|lavf|x26[45]|mkvmerge|\.(mkv|mp4|avi)$/i.test(t)) return undefined;
  if (/^[\w-]+(\.[\w-]+){3,}$/.test(t)) return undefined; // Release.Name.2020.1080p
  return t;
}

function yearOf(date: string | undefined): number | null {
  const y = Number(date?.slice(0, 4));
  return Number.isFinite(y) && y > 1800 && y < 2200 ? y : null;
}

/** "2024-06-01" → a UTC-midnight Date (dates carry no time zone). */
export function dateValue(iso: string | undefined | null): Date | null {
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

const json = (v: string[]) => (v.length ? JSON.stringify(v) : null);

export type MovieRowData = {
  title: string;
  year: number | null;
  summary: string | null;
  tagline: string | null;
  studio: string | null;
  contentRating: string | null;
  rating: number | null;
  originallyAvailableAt: Date | null;
  genres: string | null;
  directors: string | null;
  writers: string | null;
  actors: string | null;
  countries: string | null;
  collections: string | null;
  tmdbId: number | null;
  imdbId: string | null;
};

/**
 * Movie row from NFO, file tags and names. `folderName` is the folder holding
 * the file when that folder holds only this one movie ("Sintel (2010)").
 */
export function movieRowData(input: {
  fileName: string;
  folderName?: string | null;
  nfo?: NfoInfo | null;
  tags?: ProbeTags | null;
}): MovieRowData {
  const base = input.fileName.replace(/\.[^.]+$/, "");
  const fromName = input.folderName ? parseMovieName(input.folderName) : parseMovieName(input.fileName);
  const n = input.nfo;
  const t = input.tags;
  const tagDate = isoDate(t?.date);
  const date = n?.date ?? tagDate;
  return {
    title: n?.title || fromName.title || usableTagTitle(t?.title) || base,
    year: n?.year ?? fromName.year ?? yearOf(date) ?? null,
    summary: n?.plot ?? t?.description ?? null,
    tagline: n?.tagline ?? null,
    studio: n?.studio ?? null,
    contentRating: n?.mpaa ?? null,
    rating: n?.rating ?? null,
    originallyAvailableAt: dateValue(date),
    genres: json(n?.genres.length ? n.genres : splitNames(t?.genre ? [t.genre] : [])),
    directors: json(n?.directors ?? []),
    writers: json(n?.writers ?? []),
    actors: json(n?.actors ?? []),
    countries: json(n?.countries ?? []),
    collections: json(n?.collections ?? []),
    tmdbId: n?.tmdbId ?? null,
    imdbId: n?.imdbId ?? null,
  };
}

export type ShowRowData = {
  title: string;
  year: number | null;
  summary: string | null;
  tagline: string | null;
  studio: string | null;
  contentRating: string | null;
  rating: number | null;
  originallyAvailableAt: Date | null;
  genres: string | null;
  directors: string | null;
  writers: string | null;
  actors: string | null;
  countries: string | null;
};

/** Show row from tvshow.nfo and the show folder name ("Firefly (2002)"). */
export function showRowData(showDir: string, nfo?: NfoInfo | null): ShowRowData {
  const folder = path.basename(showDir);
  const fromName = parseMovieName(folder);
  const n = nfo;
  return {
    title: n?.title || fromName.title || folder,
    year: n?.year ?? fromName.year ?? null,
    summary: n?.plot ?? null,
    tagline: n?.tagline ?? null,
    studio: n?.studio ?? null,
    contentRating: n?.mpaa ?? null,
    rating: n?.rating ?? null,
    originallyAvailableAt: dateValue(n?.date),
    genres: json(n?.genres ?? []),
    directors: json(n?.directors ?? []),
    writers: json(n?.writers ?? []),
    actors: json(n?.actors ?? []),
    countries: json(n?.countries ?? []),
  };
}

export type EpisodeRowData = {
  title: string;
  summary: string | null;
  seasonNumber: number;
  episodeNumber: number;
  airDate: Date | null;
  rating: number | null;
  directors: string | null;
  writers: string | null;
};

/** Episode row from its NFO, file tags and name ("Show - S01E02 - Title.mkv", "Season 1/02 - Title.mkv"). */
export function episodeRowData(input: {
  fileName: string;
  seasonDir?: string | null;
  nfo?: NfoInfo | null;
  tags?: ProbeTags | null;
  /** Position in the show's sorted file list, used when nothing names the episode number. */
  fallbackIndex: number;
}): EpisodeRowData {
  const base = input.fileName.replace(/\.[^.]+$/, "");
  const parsed = parseEpisodeName(input.fileName, input.seasonDir ?? null);
  const n = input.nfo;
  const t = input.tags;
  const date = n?.date ?? isoDate(t?.date);
  const fileTitle = parsed?.title ?? null;
  return {
    title: n?.title || fileTitle || usableTagTitle(t?.title) || stripReleaseJunk(base) || base,
    summary: n?.plot ?? t?.description ?? null,
    seasonNumber: n?.season ?? parsed?.season ?? 1,
    episodeNumber: n?.episode ?? parsed?.episode ?? input.fallbackIndex + 1,
    airDate: dateValue(date),
    rating: n?.rating ?? null,
    directors: json(n?.directors ?? []),
    writers: json(n?.writers ?? []),
  };
}

/** One YouTube video's details: .info.json first, then the Youtarr .nfo, then file tags. */
export function youtubeEpisodeDetails(input: {
  folderTitle: string;
  info?: InfoJsonFields | null;
  nfo?: NfoInfo | null;
  tags?: ProbeTags | null;
}): { title: string; summary: string | null; uploadDate: string | null; channel: string | null; genres: string[] } {
  const { info, nfo, tags } = input;
  const genres = info?.categories.length
    ? info.categories
    : nfo?.genres.length
      ? nfo.genres
      : (info?.tags ?? []).slice(0, 3);
  return {
    title: info?.title || nfo?.title || input.folderTitle,
    summary: info?.description ?? nfo?.plot ?? tags?.description ?? null,
    uploadDate: isoDate(info?.uploadDate) ?? nfo?.date ?? isoDate(tags?.date) ?? null,
    channel: info?.channel ?? nfo?.studio ?? null,
    genres,
  };
}

/** Merge genre lists, keeping first-seen spelling, case-insensitively unique. */
export function mergeGenres(existing: string | null | undefined, add: string[], max = 8): string | null {
  let prev: string[] = [];
  try {
    const v = existing ? JSON.parse(existing) : [];
    if (Array.isArray(v)) prev = v.filter((x): x is string => typeof x === "string");
  } catch {
    prev = [];
  }
  const merged = splitNames([...prev, ...add]).slice(0, max);
  return merged.length ? JSON.stringify(merged) : null;
}

/* ---------- sidecar files ---------- */

const lowerMap = (files: string[]) => new Map(files.map((f) => [f.toLowerCase(), f]));

function findImage(lower: Map<string, string>, names: string[]): string | undefined {
  for (const n of names) {
    for (const ext of IMAGE_EXTENSIONS) {
      const hit = lower.get(`${n}${ext}`.toLowerCase());
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Episode artwork Kodi/Jellyfin/Sonarr write next to the file: "<name>-thumb.jpg" or "<name>.jpg". */
export function episodeThumb(dirFiles: string[], videoBase: string): string | undefined {
  return findImage(lowerMap(dirFiles), [`${videoBase}-thumb`, videoBase, `${videoBase}-screenshot`]);
}

/** Show/channel folder artwork: poster plus a wide backdrop (fanart / landscape / banner as last resort). */
export function folderArtwork(files: string[]): { poster?: string; backdrop?: string } {
  const lower = lowerMap(files);
  return {
    poster: findImage(lower, ["poster", "folder", "cover", "show", "season-all-poster"]),
    backdrop: findImage(lower, ["fanart", "backdrop", "background", "art", "landscape", "thumb"]),
  };
}

/**
 * A short fingerprint of the sidecar files last read for a video (name, size,
 * modified time). Same fingerprint on the next scan = nothing to re-read.
 * Missing files are simply left out, so adding or removing one changes it too.
 */
export async function sidecarSignature(absDir: string, names: (string | undefined | null)[]): Promise<string> {
  const unique = [...new Set(names.filter((n): n is string => !!n))].sort();
  const parts: string[] = [];
  for (const n of unique) {
    try {
      const st = await fs.stat(path.join(absDir, n));
      if (st.isFile()) parts.push(`${n}:${st.size}:${Math.floor(st.mtimeMs)}`);
    } catch {
      // gone: leave it out
    }
  }
  return parts.join("|").slice(0, 4000) || "-";
}
