import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Library browse/detail queries: paging without gaps or repeats, sorting and
// filters in the DB, every episode of a long season reachable, lists as arrays.
const dir = mkdtempSync(path.join(tmpdir(), "tfs-libdetail-"));
process.env.DATABASE_URL = `file:${path.join(dir, "t.db")}`;
let prisma: typeof import("./prisma").prisma;
let lib: typeof import("./library-detail");
let showId = "";
let movieId = "";

before(async () => {
  execFileSync("npx", ["prisma", "db", "push", "--schema", "./prisma/schema", "--skip-generate"], {
    cwd: path.resolve(__dirname, "../.."),
    env: process.env,
    stdio: "ignore",
  });
  ({ prisma } = await import("./prisma"));
  lib = await import("./library-detail");
  const server = await prisma.mediaServer.create({ data: { name: "Local files", url: "local://files", type: "LOCAL" } });
  const tv = await prisma.mediaLibrary.create({ data: { serverId: server.id, key: "/tv", name: "TV", type: "SHOW" } });
  const movies = await prisma.mediaLibrary.create({ data: { serverId: server.id, key: "/movies", name: "Movies", type: "MOVIE" } });
  await prisma.mediaShow.createMany({
    data: Array.from({ length: 130 }, (_, i) => ({
      libraryId: tv.id,
      ratingKey: `show${i}`,
      title: `Show ${String(i).padStart(3, "0")}`,
      year: 1990 + (i % 30),
      rating: i % 7 === 0 ? null : (i % 10) + 0.5,
      genres: JSON.stringify(i % 2 ? ["Drama"] : ["Comedy", "Animation"]),
    })),
  });
  const big = await prisma.mediaShow.create({
    data: {
      libraryId: tv.id,
      ratingKey: "big",
      title: "Big Show",
      year: 2001,
      summary: "Lots of episodes.",
      genres: JSON.stringify(["Documentary"]),
      actors: JSON.stringify(["A. Person", "B. Person"]),
      studio: "Lab Network",
    },
  });
  showId = big.id;
  const eps = [];
  for (let s = 1; s <= 3; s++) {
    const n = s === 2 ? 450 : 10;
    for (let e = 1; e <= n; e++) {
      eps.push({
        showId,
        ratingKey: `big-${s}-${e}`,
        title: `Episode ${s}x${e}`,
        duration: 1_800_000,
        seasonNumber: s,
        episodeNumber: e,
        airDate: new Date(Date.UTC(2000 + s, 0, 1) + e * 86_400_000),
        directors: e === 1 ? JSON.stringify(["Dee Rector"]) : null,
      });
    }
  }
  await prisma.mediaEpisode.createMany({ data: eps });
  const movie = await prisma.mediaMovie.create({
    data: {
      libraryId: movies.id,
      ratingKey: "Sintel (2010)/Sintel.mkv",
      title: "Sintel",
      year: 2010,
      duration: 888_000,
      genres: JSON.stringify(["Animation", "Fantasy"]),
      directors: JSON.stringify(["Colin Levy"]),
      writers: JSON.stringify(["Esther Wouda"]),
      collections: JSON.stringify(["Blender Open Movies"]),
      tagline: "Search & rescue",
      rating: 7.4,
      originallyAvailableAt: new Date("2010-09-27T00:00:00.000Z"),
    },
  });
  movieId = movie.id;
  await prisma.localMediaItem.create({
    data: { libraryId: movies.id, relPath: "Sintel (2010)/Sintel.mkv", kind: "movie", size: 123456, mtimeMs: 1, width: 1920, height: 818, videoCodec: "h264", audioCodec: "aac", audioChannels: 2, durationMs: 888_000 },
  });
});

after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("browse pages through every show exactly once, total on the first page only", async () => {
  const seen: string[] = [];
  let cursor: number | undefined;
  let pages = 0;
  let total: number | null = null;
  do {
    const page = await lib.browseLibrary({ kind: "show", cursor, limit: 50 });
    if (pages === 0) total = page.total;
    else assert.equal(page.total, null);
    seen.push(...page.items.map((i) => i.id));
    cursor = page.nextCursor ?? undefined;
    pages++;
  } while (cursor !== undefined);
  assert.equal(total, 131);
  assert.equal(seen.length, 131);
  assert.equal(new Set(seen).size, 131);
  assert.equal(pages, 3);
});

test("browse sorts and filters in the database", async () => {
  const byTitle = await lib.browseLibrary({ kind: "show", limit: 3 });
  assert.deepEqual(byTitle.items.map((i) => i.title), ["Big Show", "Show 000", "Show 001"]);
  const big = byTitle.items[0];
  assert.equal("episodeCount" in big ? big.episodeCount : undefined, 470);
  const byYear = await lib.browseLibrary({ kind: "show", sort: "year", limit: 200 });
  const years = byYear.items.map((i) => i.year ?? 0);
  assert.deepEqual(years, [...years].sort((a, b) => b - a));
  const ratings: (number | null)[] = [];
  for (let cursor: number | undefined = 0; cursor !== undefined; ) {
    const page = await lib.browseLibrary({ kind: "show", sort: "rating", cursor, limit: 100 });
    ratings.push(...page.items.map((i) => i.rating));
    cursor = page.nextCursor ?? undefined;
  }
  assert.equal(ratings.length, 131);
  const firstNull = ratings.indexOf(null);
  assert.ok(firstNull > 0 && ratings.slice(firstNull).every((r) => r === null), `unrated last: ${JSON.stringify(ratings)}`);
  const drama = await lib.browseLibrary({ kind: "show", genre: "Drama", limit: 100 });
  assert.equal(drama.total, 65);
  const search = await lib.browseLibrary({ kind: "show", search: "show 12", limit: 100 });
  assert.deepEqual(search.items.map((i) => i.title), ["Show 120", "Show 121", "Show 122", "Show 123", "Show 124", "Show 125", "Show 126", "Show 127", "Show 128", "Show 129"]);
  assert.equal(lib.BROWSE_MAX_LIMIT, 100);
  assert.equal((await lib.browseLibrary({ kind: "show", limit: 5000 })).items.length, 100, "limit is capped");
});

test("show detail: metadata as arrays plus one row per season", async () => {
  const d = await lib.showDetail(showId);
  assert.ok(d);
  assert.equal(d.episodeCount, 470);
  assert.deepEqual(d.genres, ["Documentary"]);
  assert.deepEqual(d.cast, [{ name: "A. Person", role: null }, { name: "B. Person", role: null }]);
  assert.equal(d.studio, "Lab Network");
  assert.equal(d.source, "LOCAL");
  assert.deepEqual(d.seasons.map((s) => [s.seasonNumber, s.episodeCount]), [[1, 10], [2, 450], [3, 10]]);
  assert.equal(d.seasons[1].firstAirDate?.toISOString(), "2002-01-02T00:00:00.000Z");
  assert.equal(d.seasons[1].totalDurationMs, 450 * 1_800_000);
  assert.equal("ratingKey" in d, false, "file paths are not sent");
  assert.equal(await lib.showDetail("nope"), null);
});

test("season episodes: a 450-episode season comes back whole, in order, in pages", async () => {
  const all: { episodeNumber: number; directors: string[] }[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await lib.seasonEpisodes({ showId, season: 2, cursor, limit: 200 });
    all.push(...page.items);
    cursor = page.nextCursor;
    pages++;
  } while (cursor);
  assert.equal(pages, 3);
  assert.equal(all.length, 450);
  assert.deepEqual(all.map((e) => e.episodeNumber), Array.from({ length: 450 }, (_, i) => i + 1));
  assert.deepEqual(all[0].directors, ["Dee Rector"]);
  assert.deepEqual(all[1].directors, []);
  const s1 = await lib.seasonEpisodes({ showId, season: 1 });
  assert.equal(s1.items.length, 10);
  assert.equal(s1.nextCursor, null);
});

test("movie detail: credits, collections, release date and the local file's details", async () => {
  const m = await lib.movieDetail(movieId);
  assert.ok(m);
  assert.deepEqual(m.genres, ["Animation", "Fantasy"]);
  assert.deepEqual(m.directors, ["Colin Levy"]);
  assert.deepEqual(m.writers, ["Esther Wouda"]);
  assert.deepEqual(m.collections, ["Blender Open Movies"]);
  assert.equal(m.tagline, "Search & rescue");
  assert.equal(m.rating, 7.4);
  assert.deepEqual(m.file, { width: 1920, height: 818, videoCodec: "h264", audioCodec: "aac", audioChannels: 2, sizeBytes: 123456 });
  assert.equal("ratingKey" in m, false);
});

test("genre list for the filter, most common first", async () => {
  const g = await lib.browseGenres({ kind: "show" });
  assert.deepEqual(g.slice(0, 3), [
    { name: "Animation", count: 65 },
    { name: "Comedy", count: 65 },
    { name: "Drama", count: 65 },
  ]);
});

test("the episode index exists (season pages read it instead of sorting)", async () => {
  const plan = (await prisma.$queryRawUnsafe(
    `EXPLAIN QUERY PLAN SELECT _id FROM media_episode WHERE showId = ? AND seasonNumber = ? ORDER BY episodeNumber LIMIT 100`,
    showId,
    2,
  )) as { detail: string }[];
  const text = plan.map((p) => p.detail).join(" | ");
  assert.match(text, /media_episode_showId_seasonNumber_episodeNumber_idx/);
  assert.doesNotMatch(text, /TEMP B-TREE/);
});
