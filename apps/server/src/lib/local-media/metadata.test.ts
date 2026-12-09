import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isoDate, parseEpisodeName, parseMovieName, parseNfo, splitNames, stripReleaseJunk } from "./parse";
import { infoJsonFields } from "./youtube-layout";
import {
  episodeRowData,
  episodeThumb,
  folderArtwork,
  mergeGenres,
  movieRowData,
  parseProbeTags,
  showRowData,
  sidecarSignature,
  youtubeEpisodeDetails,
} from "./metadata";

const MOVIE_NFO = `<?xml version="1.0" encoding="utf-8" standalone="yes"?>
<movie>
  <title>Sintel</title>
  <originaltitle>Sintel</originaltitle>
  <tagline>A lonely young woman&apos;s search &amp; rescue</tagline>
  <plot><![CDATA[A girl searches for her <b>baby</b> dragon.]]></plot>
  <mpaa>Rated PG-13</mpaa>
  <ratings>
    <rating name="themoviedb" max="10"><value>6.9</value></rating>
    <rating name="imdb" max="10" default="true"><value>7.4</value><votes>12</votes></rating>
  </ratings>
  <premiered>2010-09-27</premiered>
  <runtime>15</runtime>
  <genre>Animation / Fantasy</genre>
  <genre>Short</genre>
  <studio>Blender Foundation</studio>
  <country>Netherlands</country>
  <director>Colin Levy</director>
  <credits>Esther Wouda</credits>
  <set><name>Blender Open Movies</name><overview>All of them</overview></set>
  <actor><name>Halina Reijn</name><role>Sintel</role></actor>
  <actor><name>Thom Hoffman</name><role>Shaman</role></actor>
  <uniqueid type="imdb">tt1727587</uniqueid>
  <uniqueid type="tmdb" default="true">45745</uniqueid>
  <fileinfo><streamdetails><video><codec>h264</codec></video></streamdetails></fileinfo>
</movie>`;

test("movie NFO: full Kodi/Jellyfin metadata", () => {
  const n = parseNfo(MOVIE_NFO);
  assert.equal(n.title, "Sintel");
  assert.equal(n.tagline, "A lonely young woman's search & rescue");
  assert.equal(n.plot, "A girl searches for her <b>baby</b> dragon.");
  assert.equal(n.mpaa, "PG-13");
  assert.equal(n.rating, 7.4, "default rating wins");
  assert.equal(n.date, "2010-09-27");
  assert.equal(n.year, 2010, "year from premiered when no <year>");
  assert.equal(n.runtime, 15);
  assert.deepEqual(n.genres, ["Animation", "Fantasy", "Short"]);
  assert.equal(n.studio, "Blender Foundation");
  assert.deepEqual(n.countries, ["Netherlands"]);
  assert.deepEqual(n.directors, ["Colin Levy"]);
  assert.deepEqual(n.writers, ["Esther Wouda"]);
  assert.deepEqual(n.collections, ["Blender Open Movies"]);
  assert.deepEqual(n.actors, ["Halina Reijn", "Thom Hoffman"]);
  assert.equal(n.imdbId, "tt1727587");
  assert.equal(n.tmdbId, 45745);
});

test("NFO: comma-joined genres, plain rating, old-style <set>, rating out of 100", () => {
  const n = parseNfo(`<movie><title>Big Buck Bunny</title><year>2008</year><genre>Animation, Comedy</genre><rating>6.4</rating><set>Peach</set></movie>`);
  assert.deepEqual(n.genres, ["Animation", "Comedy"]);
  assert.equal(n.rating, 6.4);
  assert.deepEqual(n.collections, ["Peach"]);
  assert.equal(parseNfo(`<movie><ratings><rating name="x" max="100"><value>82</value></rating></ratings></movie>`).rating, 8.2);
});

test("episode NFO: first <episodedetails> of a multi-episode file; aired date; actor names don't leak into title", () => {
  const n = parseNfo(`<episodedetails><title>Pilot</title><season>1</season><episode>1</episode><aired>2002-09-20</aired><plot>Mal takes a job.</plot><director>Joss Whedon</director><actor><name>Nathan</name><title>ignored</title></actor></episodedetails>
<episodedetails><title>Part 2</title><season>1</season><episode>2</episode></episodedetails>`);
  assert.equal(n.title, "Pilot");
  assert.equal(n.episode, 1);
  assert.equal(n.date, "2002-09-20");
  assert.deepEqual(n.directors, ["Joss Whedon"]);
  assert.equal(n.plot, "Mal takes a job.");
});

test("tvshow NFO → show row (network fallback for studio)", () => {
  const n = parseNfo(`<tvshow><title>Firefly</title><plot>Space western.</plot><premiered>2002-09-20</premiered><network>FOX</network><genre>Drama|Sci-Fi</genre><mpaa>TV-14</mpaa></tvshow>`);
  const row = showRowData("Firefly (2002)", n);
  assert.equal(row.title, "Firefly");
  assert.equal(row.year, 2002);
  assert.equal(row.studio, "FOX");
  assert.equal(row.genres, JSON.stringify(["Drama", "Sci-Fi"]));
  assert.equal(row.originallyAvailableAt?.toISOString(), "2002-09-20T00:00:00.000Z");
  const bare = showRowData("The Expanse (2015)", null);
  assert.equal(bare.title, "The Expanse");
  assert.equal(bare.year, 2015);
});

test("yt-dlp / Youtarr .info.json", () => {
  const f = infoJsonFields(
    JSON.stringify({
      id: "Zz9_Yy8-Xx7",
      title: "Inside Adam's Cave: Tool Wall Tour",
      description: "Adam shows the tool wall.\nLinks below.",
      upload_date: "20240601",
      channel: "Adam Savage's Tested",
      uploader: "Tested",
      duration: 754,
      categories: ["Science & Technology"],
      tags: ["adam savage", "tools", "adam savage"],
      formats: [{ format_id: "18" }],
    }),
  );
  assert.equal(f.title, "Inside Adam's Cave: Tool Wall Tour");
  assert.equal(f.description, "Adam shows the tool wall.\nLinks below.");
  assert.equal(f.uploadDate, "20240601");
  assert.equal(f.channel, "Adam Savage's Tested");
  assert.equal(f.durationSec, 754);
  assert.deepEqual(f.categories, ["Science & Technology"]);
  assert.deepEqual(f.tags, ["adam savage", "tools"]);
  assert.equal(infoJsonFields("{not json").title, null);
  assert.equal(infoJsonFields(JSON.stringify({ timestamp: 1717200000 })).uploadDate, "20240601");
});

test("YouTube episode details: info.json first, then the Youtarr .nfo, categories as genres", () => {
  const info = infoJsonFields(JSON.stringify({ title: "T", description: "D", upload_date: "20230110", channel: "C", categories: ["Education"] }));
  assert.deepEqual(youtubeEpisodeDetails({ folderTitle: "folder", info }), {
    title: "T",
    summary: "D",
    uploadDate: "2023-01-10",
    channel: "C",
    genres: ["Education"],
  });
  const nfo = parseNfo("<episodedetails><title>From NFO</title><aired>2024-03-15</aired><plot>P</plot><studio>Chan</studio><genre>Comedy</genre></episodedetails>");
  assert.deepEqual(youtubeEpisodeDetails({ folderTitle: "folder", nfo }), {
    title: "From NFO",
    summary: "P",
    uploadDate: "2024-03-15",
    channel: "Chan",
    genres: ["Comedy"],
  });
  assert.equal(youtubeEpisodeDetails({ folderTitle: "folder" }).title, "folder");
});

test("ffprobe tags: lower-cased keys, junk titles ignored, used only as a fallback", () => {
  const tags = parseProbeTags({ TITLE: "Sintel", DATE: "2010", DESCRIPTION: "From the tags", GENRE: "Animation; Short", encoder: "x" });
  assert.deepEqual(tags, { title: "Sintel", date: "2010", description: "From the tags", genre: "Animation; Short" });
  assert.equal(parseProbeTags({}), null);
  const m = movieRowData({ fileName: "Some.Movie.2011.1080p.WEB-DL.x264-GRP.mkv", tags });
  assert.equal(m.title, "Some Movie", "the file name wins over the tag title");
  assert.equal(m.year, 2011);
  assert.equal(m.summary, "From the tags");
  assert.equal(m.genres, JSON.stringify(["Animation", "Short"]));
  const withNfo = movieRowData({ fileName: "x.mkv", folderName: "Sintel (2010)", nfo: parseNfo(MOVIE_NFO), tags });
  assert.equal(withNfo.summary, "A girl searches for her <b>baby</b> dragon.", "NFO beats tags");
  assert.equal(withNfo.originallyAvailableAt?.toISOString(), "2010-09-27T00:00:00.000Z");
  assert.equal(withNfo.collections, JSON.stringify(["Blender Open Movies"]));
  const junk = movieRowData({ fileName: "track1.mkv", tags: parseProbeTags({ title: "HandBrake 1.6" }) });
  assert.equal(junk.title, "track1");
});

test("file names: movies, episodes, daily shows, release junk", () => {
  assert.deepEqual(parseMovieName("Big Buck Bunny (2008).mp4"), { title: "Big Buck Bunny", year: 2008 });
  assert.deepEqual(parseMovieName("Tears.of.Steel.2012.2160p.BluRay.x265.mkv"), { title: "Tears of Steel", year: 2012 });
  assert.deepEqual(parseMovieName("Elephants Dream 1080p WEB-DL.mkv"), { title: "Elephants Dream", year: null });
  assert.deepEqual(parseEpisodeName("Show.Name.S01E02.The.Train.Job.1080p.WEB-DL.x264-GRP.mkv"), { season: 1, episode: 2, title: "The Train Job" });
  assert.deepEqual(parseEpisodeName("Charlotte's Web - S01E03 - The Web.mkv"), { season: 1, episode: 3, title: "The Web" });
  assert.deepEqual(parseEpisodeName("The Daily Show - 2024-06-01 - Guest Night.mp4"), { season: 2024, episode: 601, title: "Guest Night" });
  assert.deepEqual(parseEpisodeName("05 - Five.mkv", "Season 2"), { season: 2, episode: 5, title: "Five" });
  assert.equal(stripReleaseJunk("Pilot 720p HDTV x264"), "Pilot");
  assert.equal(isoDate("20240601"), "2024-06-01");
  assert.equal(isoDate("2024-13-01"), undefined);
  assert.deepEqual(splitNames(["Drama / Crime", "drama", "Sci-Fi"]), ["Drama", "Crime", "Sci-Fi"]);
});

test("episode row: NFO beats the name, name beats position", () => {
  const nfo = parseNfo("<episodedetails><title>Serenity</title><season>1</season><episode>1</episode><aired>2002-12-20</aired><rating>8.9</rating><credits>Joss Whedon</credits></episodedetails>");
  const r = episodeRowData({ fileName: "Firefly - S01E11 - Serenity.mkv", nfo, fallbackIndex: 0 });
  assert.equal(r.episodeNumber, 1);
  assert.equal(r.title, "Serenity");
  assert.equal(r.airDate?.toISOString(), "2002-12-20T00:00:00.000Z");
  assert.equal(r.rating, 8.9);
  assert.equal(r.writers, JSON.stringify(["Joss Whedon"]));
  const byName = episodeRowData({ fileName: "Firefly - S01E11 - Trash.mkv", fallbackIndex: 4 });
  assert.deepEqual([byName.seasonNumber, byName.episodeNumber, byName.title, byName.airDate], [1, 11, "Trash", null]);
  const byPos = episodeRowData({ fileName: "random.mkv", fallbackIndex: 4 });
  assert.deepEqual([byPos.seasonNumber, byPos.episodeNumber, byPos.title], [1, 5, "random"]);
});

test("artwork: episode -thumb, show poster/fanart/landscape", () => {
  assert.equal(episodeThumb(["Ep - S01E01.mkv", "Ep - S01E01-thumb.jpg"], "Ep - S01E01"), "Ep - S01E01-thumb.jpg");
  assert.equal(episodeThumb(["a.mkv", "a.JPG"], "a"), "a.JPG");
  assert.deepEqual(folderArtwork(["Poster.jpg", "landscape.png", "tvshow.nfo"]), { poster: "Poster.jpg", backdrop: "landscape.png" });
});

test("genres merge case-insensitively and stay capped", () => {
  assert.equal(mergeGenres(JSON.stringify(["Education"]), ["education", "Science & Technology"]), JSON.stringify(["Education", "Science & Technology"]));
  assert.equal(mergeGenres(null, []), null);
  assert.equal(JSON.parse(mergeGenres(null, ["a", "b", "c", "d", "e", "f", "g", "h", "i"])!).length, 8);
});

test("sidecar signature changes when a sidecar is edited, added or removed, not otherwise", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tfs-sig-"));
  try {
    writeFileSync(path.join(dir, "m.nfo"), "<movie/>");
    const a = await sidecarSignature(dir, ["m.nfo", "poster.jpg"]);
    assert.equal(await sidecarSignature(dir, ["poster.jpg", "m.nfo", "m.nfo"]), a, "order and duplicates don't matter");
    writeFileSync(path.join(dir, "poster.jpg"), "jpg");
    const b = await sidecarSignature(dir, ["m.nfo", "poster.jpg"]);
    assert.notEqual(b, a, "new poster");
    const t = new Date(Date.now() + 5000);
    utimesSync(path.join(dir, "m.nfo"), t, t);
    assert.notEqual(await sidecarSignature(dir, ["m.nfo", "poster.jpg"]), b, "edited NFO");
    assert.equal(await sidecarSignature(dir, []), "-");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
