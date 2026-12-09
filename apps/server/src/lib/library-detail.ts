import type { Prisma } from "../../prisma/generated/client";
import { prisma } from "./prisma";
import { maintainBoundedMap, type TimestampedEntry } from "./bounded-cache";
import { parsePlexFullMetadata, type PlexFullMetadata } from "./plex-metadata";
import { buildMovieWhere, buildShowWhere } from "./library-queries";

/**
 * Library browse and detail pages.
 *
 * - Browse is paged in the database (sorted, filtered, `limit + 1` rows to know
 *   whether there is more) and sends only what a poster tile shows.
 * - A show page loads the show and a per-season summary (one GROUP BY); each
 *   season's episodes are fetched separately, in pages, in episode order, using
 *   the (showId, seasonNumber, episodeNumber) index.
 * - Metadata lists stored as JSON strings are sent as arrays.
 */

export type BrowseSort = "title" | "year" | "added" | "rating";

export type BrowseInput = {
  kind: "show" | "movie";
  libraryId?: string;
  search?: string;
  collection?: string;
  genre?: string;
  sort?: BrowseSort;
  order?: "asc" | "desc";
  cursor?: number;
  limit?: number;
  sourceType?: "LOCAL" | "PLEX";
};

export const BROWSE_MAX_LIMIT = 100;

function orderBy(sort: BrowseSort, order: "asc" | "desc") {
  switch (sort) {
    case "year":
      return [{ year: { sort: order, nulls: "last" as const } }, { title: "asc" as const }, { id: "asc" as const }];
    case "added":
      return [{ createdAt: order }, { id: "asc" as const }];
    case "rating":
      return [{ rating: { sort: order, nulls: "last" as const } }, { title: "asc" as const }, { id: "asc" as const }];
    default:
      return [{ title: order }, { id: "asc" as const }];
  }
}

export const browseShowSelect = {
  id: true,
  title: true,
  year: true,
  poster: true,
  rating: true,
  contentRating: true,
  library: { select: { id: true, name: true } },
  _count: { select: { episodes: true } },
} satisfies Prisma.MediaShowSelect;

export const browseMovieSelect = {
  id: true,
  title: true,
  year: true,
  poster: true,
  rating: true,
  contentRating: true,
  duration: true,
  library: { select: { id: true, name: true } },
} satisfies Prisma.MediaMovieSelect;

export async function browseLibrary(input: BrowseInput) {
  const limit = Math.min(Math.max(input.limit ?? 60, 1), BROWSE_MAX_LIMIT);
  const skip = Math.max(input.cursor ?? 0, 0);
  const sort = input.sort ?? "title";
  const order = input.order ?? (sort === "title" ? "asc" : "desc");
  const filter = {
    libraryId: input.libraryId,
    search: input.search?.trim() || undefined,
    collection: input.collection,
    sourceType: input.sourceType,
  };
  const genreFilter = input.genre ? { genres: { contains: JSON.stringify(input.genre) } } : {};
  if (input.kind === "show") {
    const where = { ...buildShowWhere(filter), ...genreFilter };
    const [rows, total] = await Promise.all([
      prisma.mediaShow.findMany({ where, select: browseShowSelect, orderBy: orderBy(sort, order), skip, take: limit + 1 }),
      skip === 0 ? prisma.mediaShow.count({ where }) : Promise.resolve(null),
    ]);
    const items = rows.slice(0, limit).map(({ _count, ...r }) => ({ ...r, episodeCount: _count.episodes }));
    return { items, nextCursor: rows.length > limit ? skip + limit : null, total };
  }
  const where = { ...buildMovieWhere(filter), ...genreFilter };
  const [rows, total] = await Promise.all([
    prisma.mediaMovie.findMany({ where, select: browseMovieSelect, orderBy: orderBy(sort, order), skip, take: limit + 1 }),
    skip === 0 ? prisma.mediaMovie.count({ where }) : Promise.resolve(null),
  ]);
  return { items: rows.slice(0, limit), nextCursor: rows.length > limit ? skip + limit : null, total };
}

export function jsonList(v: string | null | undefined): string[] {
  if (!v) return [];
  try {
    const parsed = JSON.parse(v);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];
  } catch {
    return [];
  }
}

const detailFields = {
  id: true,
  title: true,
  year: true,
  summary: true,
  tagline: true,
  poster: true,
  backdrop: true,
  studio: true,
  contentRating: true,
  rating: true,
  originallyAvailableAt: true,
  genres: true,
  directors: true,
  writers: true,
  actors: true,
  countries: true,
  collections: true,
  ratingKey: true,
  createdAt: true,
  updatedAt: true,
  library: { select: { id: true, name: true, type: true, server: { select: { id: true, type: true, name: true } } } },
} as const;

type Lists = { genres: string | null; directors: string | null; writers: string | null; actors: string | null; countries: string | null; collections: string | null };

function expandLists<T extends Lists>(row: T) {
  const { genres, directors, writers, actors, countries, collections, ...rest } = row;
  return {
    ...rest,
    genres: jsonList(genres),
    directors: jsonList(directors),
    writers: jsonList(writers),
    cast: jsonList(actors).map((name) => ({ name, role: null as string | null })),
    countries: jsonList(countries),
    collections: jsonList(collections),
  };
}

/* ---------- Plex: full cast/genres for one item (listing sends only a few) ---------- */

const PLEX_DETAIL_TTL_MS = 10 * 60 * 1000;
const plexDetailCache = new Map<string, TimestampedEntry<PlexFullMetadata | null>>();

async function plexFullMetadata(serverId: string, ratingKey: string): Promise<PlexFullMetadata | null> {
  if (!/^\d+$/.test(ratingKey)) return null;
  const key = `${serverId}|${ratingKey}`;
  const hit = plexDetailCache.get(key);
  if (hit && Date.now() - hit.timestamp < PLEX_DETAIL_TTL_MS) return hit.value;
  let value: PlexFullMetadata | null = null;
  try {
    const server = await prisma.mediaServer.findUnique({ where: { id: serverId }, select: { url: true, token: true, type: true } });
    if (server?.type === "PLEX" && server.token) {
      const res = await fetch(`${new URL(server.url).origin}/library/metadata/${ratingKey}`, {
        headers: { "X-Plex-Token": server.token, Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) value = parsePlexFullMetadata(await res.json());
    }
  } catch {
    value = null;
  }
  plexDetailCache.set(key, { value, timestamp: Date.now() });
  maintainBoundedMap(plexDetailCache, { ttlMs: PLEX_DETAIL_TTL_MS, maxEntries: 200 });
  return value;
}

type MergeableDetail = {
  genres: string[];
  directors: string[];
  writers: string[];
  countries: string[];
  cast: { name: string; role: string | null }[];
  studio: string | null;
  tagline: string | null;
  rating: number | null;
  contentRating: string | null;
  originallyAvailableAt: Date | null;
};

function mergePlex<T extends MergeableDetail>(row: T, plex: PlexFullMetadata | null): T {
  if (!plex) return row;
  return {
    ...row,
    genres: plex.genres.length ? plex.genres : row.genres,
    directors: plex.directors.length ? plex.directors : row.directors,
    writers: plex.writers.length ? plex.writers : row.writers,
    countries: plex.countries.length ? plex.countries : row.countries,
    cast: plex.cast.length ? plex.cast : row.cast,
    studio: row.studio ?? plex.studio,
    tagline: row.tagline ?? plex.tagline,
    rating: row.rating ?? plex.rating,
    contentRating: row.contentRating ?? plex.contentRating,
    originallyAvailableAt: row.originallyAvailableAt ?? plex.originallyAvailableAt,
  };
}

/* ---------- detail ---------- */

export async function showDetail(id: string, opts: { plexLookup?: boolean } = {}) {
  const row = await prisma.mediaShow.findUnique({
    where: { id },
    select: { ...detailFields, _count: { select: { episodes: true } } },
  });
  if (!row) return null;
  const [seasonRows, channels] = await Promise.all([
    prisma.mediaEpisode.groupBy({
      by: ["seasonNumber"],
      where: { showId: id },
      _count: { _all: true },
      _min: { airDate: true },
      _max: { airDate: true },
      _sum: { duration: true },
      orderBy: { seasonNumber: "asc" },
    }),
    prisma.channelShow.findMany({
      where: { showId: id },
      select: { channel: { select: { id: true, name: true, number: true } } },
      orderBy: { channel: { number: "asc" } },
      take: 50,
    }),
  ]);
  const { _count, ratingKey, ...rest } = row;
  let show = expandLists(rest);
  if (opts.plexLookup !== false && row.library.server.type === "PLEX") {
    show = mergePlex(show, await plexFullMetadata(row.library.server.id, ratingKey));
  }
  return {
    ...show,
    source: row.library.server.type,
    episodeCount: _count.episodes,
    seasons: seasonRows.map((s) => ({
      seasonNumber: s.seasonNumber,
      episodeCount: s._count._all,
      firstAirDate: s._min.airDate,
      lastAirDate: s._max.airDate,
      totalDurationMs: s._sum.duration ?? 0,
    })),
    channels: channels.map((c) => c.channel),
  };
}

export async function movieDetail(id: string, opts: { plexLookup?: boolean } = {}) {
  const row = await prisma.mediaMovie.findUnique({
    where: { id },
    select: { ...detailFields, duration: true, tmdbId: true, imdbId: true, libraryId: true },
  });
  if (!row) return null;
  const isLocal = row.library.server.type === "LOCAL";
  const [channels, file] = await Promise.all([
    prisma.channelMovie.findMany({
      where: { movieId: id },
      select: { channel: { select: { id: true, name: true, number: true } } },
      orderBy: { channel: { number: "asc" } },
      take: 50,
    }),
    isLocal
      ? prisma.localMediaItem.findUnique({
          where: { libraryId_relPath: { libraryId: row.libraryId, relPath: row.ratingKey } },
          select: { width: true, height: true, videoCodec: true, audioCodec: true, audioChannels: true, size: true },
        })
      : Promise.resolve(null),
  ]);
  const { ratingKey, libraryId: _lib, ...rest } = row;
  let movie = expandLists(rest);
  if (opts.plexLookup !== false && row.library.server.type === "PLEX") {
    movie = mergePlex(movie, await plexFullMetadata(row.library.server.id, ratingKey));
  }
  return {
    ...movie,
    source: row.library.server.type,
    file: file
      ? {
          width: file.width,
          height: file.height,
          videoCodec: file.videoCodec,
          audioCodec: file.audioCodec,
          audioChannels: file.audioChannels,
          sizeBytes: file.size || null,
        }
      : null,
    channels: channels.map((c) => c.channel),
  };
}

export const SEASON_PAGE_MAX = 200;

/**
 * One season's episodes in order, `limit` at a time. The cursor is the last
 * row's "<episodeNumber>:<id>" (keyset: no OFFSET scan on long seasons).
 */
export async function seasonEpisodes(input: { showId: string; season: number; cursor?: string | null; limit?: number }) {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), SEASON_PAGE_MAX);
  const where: Prisma.MediaEpisodeWhereInput = { showId: input.showId, seasonNumber: input.season };
  const m = input.cursor?.match(/^(-?\d+):(.+)$/);
  if (m) {
    const ep = Number(m[1]);
    where.OR = [{ episodeNumber: { gt: ep } }, { episodeNumber: ep, id: { gt: m[2] } }];
  }
  const rows = await prisma.mediaEpisode.findMany({
    where,
    select: {
      id: true,
      title: true,
      summary: true,
      duration: true,
      seasonNumber: true,
      episodeNumber: true,
      thumb: true,
      airDate: true,
      rating: true,
      directors: true,
      writers: true,
    },
    orderBy: [{ episodeNumber: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(({ directors, writers, ...e }) => ({ ...e, directors: jsonList(directors), writers: jsonList(writers) })),
    nextCursor: rows.length > limit && last ? `${last.episodeNumber}:${last.id}` : null,
  };
}

/** Genres in the browsable library (for the filter menu), most common first. */
export async function browseGenres(input: { kind: "show" | "movie"; sourceType?: "LOCAL" | "PLEX"; libraryId?: string }) {
  const filter = { libraryId: input.libraryId, sourceType: input.sourceType };
  const rows =
    input.kind === "show"
      ? await prisma.mediaShow.findMany({ where: { ...buildShowWhere(filter), genres: { not: null } }, select: { genres: true } })
      : await prisma.mediaMovie.findMany({ where: { ...buildMovieWhere(filter), genres: { not: null } }, select: { genres: true } });
  const counts = new Map<string, number>();
  for (const r of rows) for (const g of jsonList(r.genres)) counts.set(g, (counts.get(g) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 100)
    .map(([name, count]) => ({ name, count }));
}
