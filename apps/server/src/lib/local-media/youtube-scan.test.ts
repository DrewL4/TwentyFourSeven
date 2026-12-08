import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Youtarr layout: <root>/<Channel>/<Channel> - <Title> - <id>/<video> (+ .jpg, .info.json)
const dir = mkdtempSync(path.join(tmpdir(), "tfs-ytscan-"));
process.env.DATABASE_URL = `file:${path.join(dir, "t.db")}`;
const ytRoot = path.join(dir, "youtube");
const CH = "Adam Savage's Tested";
const videos = [
  { title: "Adam Savage Builds a Rube Goldberg Machine!", id: "BlXIeqYsa6I", date: "20240315" },
  { title: "MythBusters: Explosive Decompression!", id: "q1W2e3R4t5Y", date: "20230110" },
  { title: "Inside Adam's Cave: Tool Wall Tour", id: "Zz9_Yy8-Xx7", date: "20240601" },
];
const sample = process.env.TFS_TEST_SAMPLE_MP4 || "";

function makeTree(root: string) {
  for (const v of videos) {
    const vf = `${CH} - ${v.title} - ${v.id}`;
    const d = path.join(root, CH, vf);
    mkdirSync(d, { recursive: true });
    copyFileSync(sample, path.join(d, `${vf}.mp4`));
    writeFileSync(path.join(d, `${vf}.jpg`), "jpg");
    writeFileSync(path.join(d, `${vf}.info.json`), JSON.stringify({ id: v.id, title: v.title, upload_date: v.date }));
  }
}

let prisma: typeof import("../prisma").prisma;
let scanner: typeof import("./scanner");

before(async () => {
  makeTree(ytRoot);
  execFileSync("npx", ["prisma", "db", "push", "--schema", "./prisma/schema", "--skip-generate"], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "ignore",
  });
  ({ prisma } = await import("../prisma"));
  scanner = await import("./scanner");
  await prisma.settings.upsert({
    where: { id: "singleton" },
    update: { localMediaPaths: ytRoot, localMediaEnabled: true },
    create: { id: "singleton", localMediaPaths: ytRoot, localMediaEnabled: true },
  });
});

after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("Youtarr downloads: one show per channel, episodes ordered by upload date", { skip: !sample }, async () => {
  await scanner.scanLocalMedia();
  const shows = await prisma.mediaShow.findMany({ where: { library: { key: ytRoot } }, include: { episodes: { orderBy: [{ seasonNumber: "asc" }, { episodeNumber: "asc" }] } } });
  assert.equal(shows.length, 1);
  assert.equal(shows[0].title, CH);
  assert.deepEqual(
    shows[0].episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.title]),
    [
      [2023, 1, "MythBusters: Explosive Decompression!"],
      [2024, 1, "Adam Savage Builds a Rube Goldberg Machine!"],
      [2024, 2, "Inside Adam's Cave: Tool Wall Tour"],
    ],
  );
  assert.ok(shows[0].episodes.every((e) => e.thumb?.startsWith("/images/local/")), "episode thumbnails from the folder .jpg");
  assert.equal(await prisma.mediaMovie.count({ where: { library: { key: ytRoot } } }), 0);
  const lib = await prisma.mediaLibrary.findFirst({ where: { key: ytRoot } });
  assert.equal(lib?.type, "SHOW");
});

test("videos indexed earlier as movies become episodes, no duplicates", { skip: !sample }, async () => {
  const lib = await prisma.mediaLibrary.findFirst({ where: { key: ytRoot } });
  const show = await prisma.mediaShow.findFirst({ where: { libraryId: lib!.id } });
  // Pretend an older version scanned it as movies.
  await prisma.mediaEpisode.deleteMany({ where: { showId: show!.id } });
  await prisma.mediaShow.delete({ where: { id: show!.id } });
  await prisma.localMediaItem.updateMany({ where: { libraryId: lib!.id, kind: { in: ["episode", "show"] } }, data: { kind: "movie" } });
  await prisma.mediaLibrary.update({ where: { id: lib!.id }, data: { type: "MOVIE" } });
  for (const v of videos) {
    const vf = `${CH} - ${v.title} - ${v.id}`;
    await prisma.mediaMovie.create({ data: { libraryId: lib!.id, ratingKey: `${CH}/${vf}/${vf}.mp4`, title: vf, duration: 2000 } });
  }
  assert.equal(await prisma.mediaMovie.count({ where: { libraryId: lib!.id } }), 3);

  await scanner.scanLocalMedia();
  assert.equal(await prisma.mediaMovie.count({ where: { libraryId: lib!.id } }), 0, "old movie rows removed");
  const shows = await prisma.mediaShow.findMany({ where: { libraryId: lib!.id }, include: { episodes: true } });
  assert.equal(shows.length, 1);
  assert.equal(shows[0].episodes.length, 3);
  assert.equal((await prisma.mediaLibrary.findUnique({ where: { id: lib!.id } }))?.type, "SHOW");
});
