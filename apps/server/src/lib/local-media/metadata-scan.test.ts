import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Local files carry their own metadata into the library: NFO, .info.json,
// sidecar artwork and file tags. Rescans re-read a sidecar only when it changed
// and never re-probe a video for a sidecar change.
const dir = mkdtempSync(path.join(tmpdir(), "tfs-metascan-"));
process.env.DATABASE_URL = `file:${path.join(dir, "t.db")}`;
const moviesRoot = path.join(dir, "movies");
const tvRoot = path.join(dir, "tv");
const ytRoot = path.join(dir, "youtube");
const sample = path.join(dir, "sample.mp4");

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
const canRun = hasFfmpeg();

function put(file: string, body: string | null) {
  mkdirSync(path.dirname(file), { recursive: true });
  if (body === null) copyFileSync(sample, file);
  else writeFileSync(file, body);
}

let prisma: typeof import("../prisma").prisma;
let scanner: typeof import("./scanner");

before(async () => {
  if (!canRun) return;
  execFileSync("ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x180:rate=10:duration=2", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
    "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
    "-metadata", "title=Tagged Title", "-metadata", "comment=Described by the file itself", "-metadata", "genre=Documentary", "-metadata", "date=2019",
    sample,
  ]);
  // Movie with NFO + poster + fanart
  const m = path.join(moviesRoot, "Sintel (2010)");
  put(path.join(m, "Sintel (2010).mp4"), null);
  put(path.join(m, "movie.nfo"), `<movie><title>Sintel</title><plot>A girl and her dragon.</plot><tagline>Search</tagline><premiered>2010-09-27</premiered><genre>Animation, Fantasy</genre><studio>Blender Foundation</studio><director>Colin Levy</director><actor><name>Halina Reijn</name></actor><ratings><rating default="true" max="10"><value>7.4</value></rating></ratings><set><name>Blender Open Movies</name></set></movie>`);
  put(path.join(m, "poster.jpg"), "jpg");
  put(path.join(m, "fanart.jpg"), "jpg");
  // Movie with nothing but its own tags
  put(path.join(moviesRoot, "Plain.Movie.2019.1080p.WEB-DL.x264-GRP", "Plain.Movie.2019.1080p.WEB-DL.x264-GRP.mp4"), null);
  // Show with tvshow.nfo, episode NFO and -thumb
  const s = path.join(tvRoot, "Firefly (2002)");
  put(path.join(s, "tvshow.nfo"), `<tvshow><title>Firefly</title><plot>Space western.</plot><premiered>2002-09-20</premiered><studio>FOX</studio><genre>Drama</genre><genre>Sci-Fi</genre><mpaa>TV-14</mpaa></tvshow>`);
  put(path.join(s, "poster.jpg"), "jpg");
  put(path.join(s, "Season 01", "Firefly - S01E01 - Serenity.mp4"), null);
  put(path.join(s, "Season 01", "Firefly - S01E01 - Serenity.nfo"), `<episodedetails><title>Serenity</title><season>1</season><episode>1</episode><aired>2002-12-20</aired><plot>Mal takes a job.</plot><director>Joss Whedon</director></episodedetails>`);
  put(path.join(s, "Season 01", "Firefly - S01E01 - Serenity-thumb.jpg"), "jpg");
  put(path.join(s, "Season 01", "Firefly - S01E02 - The Train Job 720p HDTV x264.mp4"), null);
  // Youtarr channel
  const ch = "Lab Channel";
  const v1 = `${ch} - First Video - AbCdEfGhIjK`;
  put(path.join(ytRoot, ch, v1, `${v1}.mp4`), null);
  put(path.join(ytRoot, ch, v1, `${v1}.jpg`), "jpg");
  put(path.join(ytRoot, ch, v1, `${v1}.info.json`), JSON.stringify({ id: "AbCdEfGhIjK", title: "First Video!", description: "The first one.", upload_date: "20230110", channel: "Lab Channel Official", categories: ["Science & Technology"], tags: ["lab"] }));
  const v2 = `${ch} - Second Video - LmNoPqRsTuV`;
  put(path.join(ytRoot, ch, v2, `${v2}.mp4`), null);
  put(path.join(ytRoot, ch, v2, `${v2}.info.json`), JSON.stringify({ id: "LmNoPqRsTuV", title: "Second Video", description: "The second one.", upload_date: "20240301", categories: ["Education"] }));

  execFileSync("npx", ["prisma", "db", "push", "--schema", "./prisma/schema", "--skip-generate"], { cwd: process.cwd(), env: process.env, stdio: "ignore" });
  ({ prisma } = await import("../prisma"));
  scanner = await import("./scanner");
  const paths = [moviesRoot, tvRoot, ytRoot].join(",");
  await prisma.settings.upsert({
    where: { id: "singleton" },
    update: { localMediaPaths: paths, localMediaEnabled: true },
    create: { id: "singleton", localMediaPaths: paths, localMediaEnabled: true },
  });
});

after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("first scan: movies, shows, episodes and YouTube videos carry their metadata", { skip: !canRun }, async () => {
  await scanner.scanLocalMedia();

  const sintel = await prisma.mediaMovie.findFirst({ where: { title: "Sintel" } });
  assert.ok(sintel);
  assert.equal(sintel.summary, "A girl and her dragon.");
  assert.equal(sintel.tagline, "Search");
  assert.equal(sintel.year, 2010);
  assert.equal(sintel.rating, 7.4);
  assert.equal(sintel.studio, "Blender Foundation");
  assert.equal(sintel.genres, JSON.stringify(["Animation", "Fantasy"]));
  assert.equal(sintel.directors, JSON.stringify(["Colin Levy"]));
  assert.equal(sintel.actors, JSON.stringify(["Halina Reijn"]));
  assert.equal(sintel.collections, JSON.stringify(["Blender Open Movies"]));
  assert.equal(sintel.originallyAvailableAt?.toISOString(), "2010-09-27T00:00:00.000Z");
  assert.match(sintel.poster ?? "", /^\/images\/local\/\w+\/poster$/);
  assert.match(sintel.backdrop ?? "", /^\/images\/local\/\w+\/backdrop$/);

  const plain = await prisma.mediaMovie.findFirst({ where: { title: "Plain Movie" } });
  assert.ok(plain, "title from the folder name without release junk");
  assert.equal(plain.year, 2019);
  assert.equal(plain.summary, "Described by the file itself", "file tag used when there is no NFO");
  assert.equal(plain.genres, JSON.stringify(["Documentary"]));

  const firefly = await prisma.mediaShow.findFirst({ where: { title: "Firefly" }, include: { episodes: { orderBy: { episodeNumber: "asc" } } } });
  assert.ok(firefly);
  assert.equal(firefly.year, 2002);
  assert.equal(firefly.studio, "FOX");
  assert.equal(firefly.contentRating, "TV-14");
  assert.equal(firefly.genres, JSON.stringify(["Drama", "Sci-Fi"]));
  assert.equal(firefly.summary, "Space western.");
  const [e1, e2] = firefly.episodes;
  assert.equal(e1.title, "Serenity");
  assert.equal(e1.summary, "Mal takes a job.");
  assert.equal(e1.airDate?.toISOString(), "2002-12-20T00:00:00.000Z");
  assert.equal(e1.directors, JSON.stringify(["Joss Whedon"]));
  assert.match(e1.thumb ?? "", /^\/images\/local\/\w+\/poster$/);
  assert.equal(e2.title, "The Train Job");
  assert.equal(e2.thumb, null);

  const yt = await prisma.mediaShow.findFirst({ where: { title: "Lab Channel" }, include: { episodes: { orderBy: [{ seasonNumber: "asc" }, { episodeNumber: "asc" }] } } });
  assert.ok(yt);
  assert.equal(yt.studio, "Lab Channel Official", "channel name for studio rules");
  assert.deepEqual(JSON.parse(yt.genres ?? "[]").sort(), ["Education", "Science & Technology"], "YouTube categories as genres");
  assert.equal(yt.year, 2023);
  assert.match(yt.poster ?? "", /^\/images\/local\//, "newest thumbnail stands in for a channel poster");
  assert.deepEqual(
    yt.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.title, e.summary, e.airDate?.toISOString().slice(0, 10)]),
    [
      [2023, 1, "First Video!", "The first one.", "2023-01-10"],
      [2024, 1, "Second Video", "The second one.", "2024-03-01"],
    ],
  );
});

test("rescan with nothing changed: no probes, nothing re-read", { skip: !canRun }, async () => {
  const before = await prisma.mediaEpisode.findMany({ select: { id: true, updatedAt: true } });
  const state = await scanner.scanLocalMedia();
  assert.equal(state.probed, 0);
  assert.equal(state.skippedUnchanged, 6, "all six videos skipped");
  const after = await prisma.mediaEpisode.findMany({ select: { id: true, updatedAt: true } });
  assert.deepEqual(after, before, "no episode rows rewritten");
});

test("edited NFO / new sidecar art: metadata refreshed without re-probing the video", { skip: !canRun }, async () => {
  const nfo = path.join(moviesRoot, "Sintel (2010)", "movie.nfo");
  put(nfo, `<movie><title>Sintel</title><plot>Edited plot.</plot><year>2010</year><genre>Animation</genre></movie>`);
  const t = new Date(Date.now() + 10_000);
  utimesSync(nfo, t, t);
  const epDir = path.join(tvRoot, "Firefly (2002)", "Season 01");
  put(path.join(epDir, "Firefly - S01E02 - The Train Job 720p HDTV x264-thumb.jpg"), "jpg");
  const v1 = "Lab Channel - First Video - AbCdEfGhIjK";
  const info = path.join(ytRoot, "Lab Channel", v1, `${v1}.info.json`);
  put(info, JSON.stringify({ title: "First Video (edited)", description: "Now longer.", upload_date: "20230110", categories: ["Science & Technology"] }));
  utimesSync(info, t, t);

  const state = await scanner.scanLocalMedia();
  assert.equal(state.probed, 0, "videos not probed again");
  const sintel = await prisma.mediaMovie.findFirst({ where: { title: "Sintel" } });
  assert.equal(sintel?.summary, "Edited plot.");
  assert.equal(sintel?.genres, JSON.stringify(["Animation"]));
  const e2 = await prisma.mediaEpisode.findFirst({ where: { title: "The Train Job" } });
  assert.match(e2?.thumb ?? "", /^\/images\/local\//);
  const yt1 = await prisma.mediaEpisode.findFirst({ where: { ratingKey: { contains: "AbCdEfGhIjK" } } });
  assert.equal(yt1?.title, "First Video (edited)");
  assert.equal(yt1?.summary, "Now longer.");
});

test("a channel rule on studio or genre matches the YouTube show", { skip: !canRun }, async () => {
  const byStudio = await prisma.mediaShow.count({ where: { studio: { contains: "Lab Channel" } } });
  const byGenre = await prisma.mediaShow.count({ where: { genres: { contains: '"Education"' } } });
  assert.equal(byStudio, 1);
  assert.equal(byGenre, 1);
});
