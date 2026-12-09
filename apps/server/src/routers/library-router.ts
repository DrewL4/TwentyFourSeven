import { z } from "zod";
import { ORPCError } from "@orpc/server";
import { adminProcedure, managerProcedure } from "../lib/orpc";
import { prisma } from "../lib/prisma";
import { toPublicServer } from "../lib/media-server-public";
import {
  buildCollectionsFromDb,
  readCollectionsCacheIfFresh,
  writeCollectionsCache,
} from "../lib/collections-cache";
import {
  activeSourceType,
  buildMovieWhere,
  buildShowWhere,
  getCollectionCount,
  libraryMovieFilterSelect,
  libraryMovieListSelect,
  libraryShowFilterSelect,
  libraryShowListSelect,
} from "../lib/library-queries";
import {
  BROWSE_MAX_LIMIT,
  SEASON_PAGE_MAX,
  browseGenres,
  browseLibrary,
  movieDetail,
  seasonEpisodes,
  showDetail,
} from "../lib/library-detail";

const statsInputSchema = z.object({
  libraryId: z.string().optional(),
  search: z.string().optional(),
  collection: z.string().optional(),
});

export const libraryRouter = {
  stats: managerProcedure
    .input(statsInputSchema)
    .handler(async ({ input }) => {
      const sourceType = await activeSourceType();
      const showWhere = buildShowWhere({ ...input, sourceType });
      const movieWhere = buildMovieWhere({ ...input, sourceType });

      const [showCount, movieCount, episodeCount, libraryCount, serverCount, collectionCount] =
        await Promise.all([
          prisma.mediaShow.count({ where: showWhere }),
          prisma.mediaMovie.count({ where: movieWhere }),
          // Sum of per-show counts (one index lookup per show) is ~5x faster than
          // COUNT over episodes with a relation filter on big libraries.
          prisma.mediaShow
            .findMany({ where: showWhere, select: { _count: { select: { episodes: true } } } })
            .then((rows) => rows.reduce((n, r) => n + r._count.episodes, 0)),
          prisma.mediaLibrary.count(),
          prisma.mediaServer.count({
            where: { active: true },
          }),
          getCollectionCount(),
        ]);

      return {
        showCount,
        movieCount,
        episodeCount,
        libraryCount,
        serverCount,
        collectionCount,
      };
    }),

  debug: adminProcedure.handler(async () => {
    if (process.env.NODE_ENV === "production") {
      throw new ORPCError("NOT_FOUND", {
        message: "Library debug is disabled in production",
      });
    }

    const servers = await prisma.mediaServer.findMany({
      include: {
        libraries: {
          include: {
            shows: true,
            movies: true,
          },
        },
      },
    });

    const allLibraries = await prisma.mediaLibrary.findMany({
      where: { available: true },
      include: {
        shows: true,
        movies: true,
        server: true,
      },
    });

    return {
      servers: servers.map(toPublicServer),
      libraries: allLibraries.map(({ server, ...library }) => ({
        ...library,
        server: toPublicServer(server),
      })),
      counts: {
        servers: servers.length,
        libraries: allLibraries.length,
        shows: await prisma.mediaShow.count(),
        movies: await prisma.mediaMovie.count(),
      },
    };
  }),

  shows: managerProcedure
    .input(
      z.object({
        libraryId: z.string().optional(),
        search: z.string().optional(),
        collection: z.string().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
        includeEpisodes: z.boolean().optional().default(false),
        /** Add Content: also send the fields the smart filters use. */
        filterFields: z.boolean().optional(),
      }),
    )
    .handler(async ({ input }) => {
      const where = buildShowWhere({ ...input, sourceType: await activeSourceType() });
      const limit = Math.min(Math.max(input.limit, 1), 200);
      const skip = Math.max(input.offset, 0);

      if (input.includeEpisodes) {
        const [total, rows] = await prisma.$transaction([
          prisma.mediaShow.count({ where }),
          prisma.mediaShow.findMany({
            where,
            include: {
              library: true,
              episodes: {
                orderBy: [
                  { seasonNumber: "asc" },
                  { episodeNumber: "asc" },
                ],
              },
            },
            take: limit,
            skip,
            orderBy: { title: "asc" },
          }),
        ]);
        return { items: rows, total, limit, offset: skip };
      }

      const [total, rows] = await prisma.$transaction([
        prisma.mediaShow.count({ where }),
        prisma.mediaShow.findMany({
          where,
          select: input.filterFields ? libraryShowFilterSelect : libraryShowListSelect,
          take: limit,
          skip,
          orderBy: { title: "asc" },
        }),
      ]);

      return { items: rows, total, limit, offset: skip };
    }),

  movies: managerProcedure
    .input(
      z.object({
        libraryId: z.string().optional(),
        search: z.string().optional(),
        collection: z.string().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
        /** Add Content: also send the fields the smart filters use. */
        filterFields: z.boolean().optional(),
      }),
    )
    .handler(async ({ input }) => {
      const where = buildMovieWhere({ ...input, sourceType: await activeSourceType() });
      const limit = Math.min(Math.max(input.limit, 1), 200);
      const skip = Math.max(input.offset, 0);

      const [total, rows] = await prisma.$transaction([
        prisma.mediaMovie.count({ where }),
        prisma.mediaMovie.findMany({
          where,
          select: input.filterFields ? libraryMovieFilterSelect : libraryMovieListSelect,
          take: limit,
          skip,
          orderBy: { title: "asc" },
        }),
      ]);

      return { items: rows, total, limit, offset: skip };
    }),

  search: managerProcedure
    .input(
      z.object({
        query: z.string(),
        libraryId: z.string().optional(),
        collection: z.string().optional(),
        limit: z.number().default(40).optional(),
        /** Add Content: send smart-filter fields and match summaries too. */
        filterFields: z.boolean().optional(),
      }),
    )
    .handler(async ({ input }) => {
      const q = input.query.trim();
      const lim = Math.min(Math.max(input.limit ?? 40, 1), 200);
      if (!q.length) {
        return { shows: [], movies: [], limit: lim };
      }
      const sourceType = await activeSourceType();
      const showWhere = buildShowWhere({
        sourceType,
        libraryId: input.libraryId,
        search: q,
        collection: input.collection,
        searchSummary: input.filterFields,
      });
      const movieWhere = buildMovieWhere({
        sourceType,
        libraryId: input.libraryId,
        search: q,
        collection: input.collection,
        searchSummary: input.filterFields,
      });

      const [shows, movies] = await Promise.all([
        prisma.mediaShow.findMany({
          where: showWhere,
          select: input.filterFields ? libraryShowFilterSelect : libraryShowListSelect,
          orderBy: { title: "asc" },
          take: lim,
        }),
        prisma.mediaMovie.findMany({
          where: movieWhere,
          select: input.filterFields ? libraryMovieFilterSelect : libraryMovieListSelect,
          orderBy: { title: "asc" },
          take: lim,
        }),
      ]);
      return { shows, movies, limit: lim };
    }),

  episodes: managerProcedure
    .input(
      z.object({
        showId: z.string(),
        season: z.number().optional(),
      }),
    )
    .handler(async ({ input }) => {
      const where: Record<string, unknown> = { showId: input.showId };
      if (input.season) where.seasonNumber = input.season;

      return prisma.mediaEpisode.findMany({
        where,
        include: { show: true },
        orderBy: [
          { seasonNumber: "asc" },
          { episodeNumber: "asc" },
        ],
      });
    }),

  collections: managerProcedure
    .input(
      z.object({
        search: z.string().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
      }),
    )
    .handler(async ({ input }) => {
      const { search = undefined, limit, offset } = input;

      const cached = await readCollectionsCacheIfFresh();
      let result = cached ?? (await buildCollectionsFromDb());
      if (!cached) {
        await writeCollectionsCache(result);
      }

      if (search) {
        const term = search.toLowerCase();
        result = result.filter((c) => c.name.toLowerCase().includes(term));
      }
      result.sort((a, b) => a.name.localeCompare(b.name));
      return result.slice(offset, offset + limit);
    }),

  /** Library page grid: one page of shows or movies, sorted and filtered in the database. */
  browse: managerProcedure
    .input(
      z.object({
        kind: z.enum(["show", "movie"]),
        libraryId: z.string().optional(),
        search: z.string().max(200).optional(),
        collection: z.string().optional(),
        genre: z.string().max(100).optional(),
        sort: z.enum(["title", "year", "added", "rating"]).optional(),
        order: z.enum(["asc", "desc"]).optional(),
        cursor: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(BROWSE_MAX_LIMIT).optional(),
      }),
    )
    .handler(async ({ input }) => browseLibrary({ ...input, sourceType: input.libraryId ? undefined : await activeSourceType() })),

  /** Genres present in the library, for the Library page filter. */
  genres: managerProcedure
    .input(z.object({ kind: z.enum(["show", "movie"]), libraryId: z.string().optional() }))
    .handler(async ({ input }) => browseGenres({ ...input, sourceType: input.libraryId ? undefined : await activeSourceType() })),

  /** Show page: full metadata plus one summary row per season (episodes come per season). */
  show: managerProcedure
    .input(z.object({ id: z.string().min(1) }))
    .handler(async ({ input }) => {
      const show = await showDetail(input.id);
      if (!show) throw new ORPCError("NOT_FOUND", { message: "Show not found" });
      return show;
    }),

  /** One season's episodes, in order, a page at a time. */
  seasonEpisodes: managerProcedure
    .input(
      z.object({
        showId: z.string().min(1),
        season: z.number().int(),
        cursor: z.string().max(100).nullish(),
        limit: z.number().int().min(1).max(SEASON_PAGE_MAX).optional(),
      }),
    )
    .handler(async ({ input }) => seasonEpisodes(input)),

  /** Movie page: full metadata (and the file's resolution/codecs for local files). */
  movie: managerProcedure
    .input(z.object({ id: z.string().min(1) }))
    .handler(async ({ input }) => {
      const movie = await movieDetail(input.id);
      if (!movie) throw new ORPCError("NOT_FOUND", { message: "Movie not found" });
      return movie;
    }),

  showsByIds: managerProcedure
    .input(z.object({ ids: z.array(z.string()).max(500) }))
    .handler(async ({ input }) => {
      if (!input.ids.length) {
        return [];
      }
      return prisma.mediaShow.findMany({
        where: { id: { in: input.ids } },
        select: {
          id: true,
          title: true,
          poster: true,
          year: true,
          episodes: {
            orderBy: [
              { seasonNumber: "asc" },
              { episodeNumber: "asc" },
            ],
            select: {
              id: true,
              title: true,
              seasonNumber: true,
              episodeNumber: true,
              duration: true,
              thumb: true,
            },
          },
        },
        orderBy: { title: "asc" },
      });
    }),
} as const;
