import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contentRatingParts,
  createProgrammeBodies,
  episodeProgrammeBody,
  escapeXml,
  guideDescription,
  lengthElement,
  movieProgrammeBody,
  nameList,
  placeholderProgrammeBody,
  sizedArtwork,
  starRating,
  xmltvDay,
  type GuideEpisode,
  type GuideMovie,
} from "./xmltv-programme";

const link = (u: string) => `https://tv.example/${u.replace(/^\//, "")}`;
const programme = (b: { head: string; tail: string }, ms = 25 * 60000) =>
  `<programme start="20260101000000 +0000" channel="x">\n${b.head}${lengthElement(ms)}${b.tail}</programme>`;
const children = (xml: string) => [...xml.matchAll(/^ {4}<([a-z-]+)/gm)].map((m) => m[1]);

// XMLTV DTD order for <programme> children.
const DTD = ["title", "sub-title", "desc", "credits", "date", "category", "keyword", "language", "orig-language", "length", "icon", "url", "country", "episode-num", "video", "audio", "previously-shown", "premiere", "last-chance", "new", "subtitles", "rating", "star-rating", "review", "image"];
function assertDtdOrder(xml: string) {
  const idx = children(xml).map((c) => DTD.indexOf(c));
  assert.ok(idx.every((i) => i >= 0), `unknown element in ${children(xml)}`);
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `out of DTD order: ${children(xml)}`);
}

const plexEpisode: GuideEpisode = {
  title: "Trick or Treat",
  summary: "Granny wants to go home.",
  seasonNumber: 1,
  episodeNumber: 6,
  airDate: new Date(Date.UTC(1962, 9, 31)),
  rating: 9,
  directors: '["Richard Whorf"]',
  writers: '["Paul Henning"]',
  thumb: "http://plex:32400/library/metadata/23/thumb/1?X-Plex-Token=abc",
  show: {
    title: "The Beverly Hillbillies",
    summary: "A rural family moves to Beverly Hills.",
    poster: "http://plex:32400/library/metadata/20/thumb/1?X-Plex-Token=abc",
    genres: '["Comedy","Family"]',
    actors: '["Buddy Ebsen","Irene Ryan"]',
    countries: '["United States of America"]',
    contentRating: "TV-G",
    rating: 6.9,
    year: 1962,
  },
};

test("episode: show name is the title, episode name the sub-title, nothing baked in", () => {
  const xml = programme(episodeProgrammeBody(plexEpisode, link));
  assert.match(xml, /<title lang="en">The Beverly Hillbillies<\/title>/);
  assert.match(xml, /<sub-title lang="en">Trick or Treat<\/sub-title>/);
  assert.doesNotMatch(xml, /S01E06<\/title>|- S01E06/);
  assert.match(xml, /<desc lang="en">Granny wants to go home.<\/desc>/);
  assert.match(xml, /<episode-num system="xmltv_ns">0\.5\.<\/episode-num>/);
  assert.match(xml, /<episode-num system="onscreen">S01E06<\/episode-num>/);
  assert.match(xml, /<date>19621031<\/date>/);
  assert.match(xml, /<previously-shown start="19621031" \/>/);
  assert.deepEqual([...xml.matchAll(/<category lang="en">([^<]+)</g)].map((m) => m[1]), ["Comedy", "Family", "Series"]);
  assert.match(xml, /<director>Richard Whorf<\/director>\n {6}<actor>Buddy Ebsen<\/actor>\n {6}<actor>Irene Ryan<\/actor>\n {6}<writer>Paul Henning<\/writer>/);
  assert.match(xml, /<rating system="VCHIP">\n {6}<value>TV-G<\/value>/);
  assert.match(xml, /<star-rating>\n {6}<value>9\/10<\/value>/); // episode rating wins over the show's
  assert.match(xml, /<country>United States of America<\/country>/);
  assert.match(xml, /<length units="minutes">25<\/length>/);
  assert.doesNotMatch(xml, /<live|<new/);
  assertDtdOrder(xml);
  // Plex shows use the show poster; one icon per programme.
  const icons = [...xml.matchAll(/<icon src="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(icons.length, 1);
  assert.match(icons[0], /metadata\/20\//);
  const noPoster = programme(episodeProgrammeBody({ ...plexEpisode, show: { ...plexEpisode.show, poster: null } }, link));
  assert.match(noPoster, /<icon src="[^"]*metadata\/23\//);
});

test("episode without its own summary or air date falls back to the show", () => {
  const xml = programme(episodeProgrammeBody({ ...plexEpisode, summary: "  ", airDate: null, rating: null }, link));
  assert.match(xml, /<desc lang="en">A rural family moves to Beverly Hills.<\/desc>/);
  assert.match(xml, /<date>1962<\/date>/);
  assert.match(xml, /<previously-shown \/>/);
  assert.match(xml, /<value>6\.9\/10<\/value>/);
});

test("YouTube (Youtarr) episode: channel title, video sub-title, video thumbnail first, trimmed description", () => {
  const description = [
    "We visit Adam's cave to see how he organises the tool wall.",
    "",
    "Subscribe: https://www.youtube.com/@tested",
    "https://patreon.com/tested",
    "Merch -> https://store.tested.com",
    "Read the full build log at https://tested.com/builds and tell us what you think about it.",
  ].join("\n");
  const ep: GuideEpisode = {
    title: "Inside Adam's Cave: Tool Wall Tour",
    summary: description,
    seasonNumber: 2024,
    episodeNumber: 2,
    airDate: Date.UTC(2024, 5, 1),
    thumb: "/images/local/ep123/poster",
    show: { title: "Adam Savage's Tested", poster: "/images/local/show9/poster", genres: '["Science & Technology"]', year: 2023 },
  };
  const xml = programme(episodeProgrammeBody(ep, link));
  assert.match(xml, /<title lang="en">Adam Savage&apos;s Tested<\/title>/);
  assert.match(xml, /<sub-title lang="en">Inside Adam&apos;s Cave: Tool Wall Tour<\/sub-title>/);
  assert.match(xml, /<episode-num system="onscreen">S2024E02<\/episode-num>/);
  assert.match(xml, /<episode-num system="xmltv_ns">2023\.1\.<\/episode-num>/);
  assert.match(xml, /<date>20240601<\/date>/);
  assert.deepEqual([...xml.matchAll(/<category lang="en">([^<]+)</g)].map((m) => m[1]), ["Science &amp; Technology", "Series"]);
  const desc = xml.match(/<desc lang="en">([\s\S]*?)<\/desc>/)![1];
  assert.doesNotMatch(desc, /Subscribe|patreon|Merch/);
  assert.match(desc, /tool wall\.\n\nRead the full build log at https:\/\/tested\.com\/builds/);
  const icons = [...xml.matchAll(/<icon src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(icons, ["https://tv.example/images/local/ep123/poster"]);
  assertDtdOrder(xml);
});

test("episode title equal to the show title is not repeated as a sub-title; specials get onscreen only", () => {
  const xml = programme(episodeProgrammeBody({ ...plexEpisode, title: "The Beverly Hillbillies", seasonNumber: 0, episodeNumber: 3 }, link));
  assert.doesNotMatch(xml, /<sub-title/);
  assert.doesNotMatch(xml, /xmltv_ns/);
  assert.match(xml, /<episode-num system="onscreen">S00E03<\/episode-num>/);
});

const movie: GuideMovie = {
  title: "Spring",
  summary: "Spring is the story of a shepherd girl and her dog.",
  year: 2019,
  originallyAvailableAt: new Date(Date.UTC(2019, 3, 4)),
  genres: '["Animation","Adventure"]',
  actors: '["Rik Hoek"]',
  directors: '["Andreas Goralczyk"]',
  writers: '["Andreas Goralczyk"]',
  countries: '["Netherlands"]',
  contentRating: "PG",
  rating: 7.25,
  poster: "/images/local/mv1/poster",
  imdbId: "tt9811326",
};

test("movie: summary only in desc, credits/date/Movie category/url/ratings as elements", () => {
  const xml = programme(movieProgrammeBody(movie, link), 8 * 60000);
  assert.match(xml, /<title lang="en">Spring<\/title>/);
  assert.match(xml, /<desc lang="en">Spring is the story of a shepherd girl and her dog.<\/desc>/);
  assert.doesNotMatch(xml, /Director:|Cast:/);
  assert.match(xml, /<director>Andreas Goralczyk<\/director>\n {6}<actor>Rik Hoek<\/actor>\n {6}<writer>Andreas Goralczyk<\/writer>/);
  assert.match(xml, /<date>20190404<\/date>/);
  assert.deepEqual([...xml.matchAll(/<category lang="en">([^<]+)</g)].map((m) => m[1]), ["Animation", "Adventure", "Movie"]);
  assert.match(xml, /<url>https:\/\/www\.imdb\.com\/title\/tt9811326\/<\/url>/);
  assert.match(xml, /<rating system="MPAA">\n {6}<value>PG<\/value>/);
  assert.match(xml, /<value>7\.3\/10<\/value>/);
  assert.match(xml, /<previously-shown \/>/);
  assert.doesNotMatch(xml, /<episode-num|<sub-title/);
  assertDtdOrder(xml);
});

test("movie with only a year and no art still writes a valid body", () => {
  const xml = programme(movieProgrammeBody({ title: "Sintel", year: 2010 }, link));
  assert.deepEqual(children(xml), ["title", "date", "category", "length", "previously-shown"]);
  assert.match(xml, /<date>2010<\/date>/);
});

test("placeholder body has a title so the programme stays valid", () => {
  assert.equal(placeholderProgrammeBody("Lab & Co").head, '    <title lang="en">Lab &amp; Co</title>\n');
});

test("bodies are built once per item and shared", () => {
  let calls = 0;
  const bodies = createProgrammeBodies((u) => (calls++, u));
  const a = bodies.episode("e1", plexEpisode);
  const b = bodies.episode("e1", { ...plexEpisode, title: "ignored, cached" });
  assert.equal(a, b);
  assert.equal(calls, 1); // one icon link, made once
  assert.notEqual(bodies.movie("m1", movie), a);
});

test("escapeXml removes characters XML 1.0 forbids and escapes markup", () => {
  assert.equal(escapeXml("a\u0000b\u0007c\u001Fd\uFFFE & <x> \"q\" 'a' \ud83d\ude00"), "abcd &amp; &lt;x&gt; &quot;q&quot; &apos;a&apos; \ud83d\ude00");
  assert.equal(escapeXml("lone \ud83d surrogate"), "lone  surrogate");
  assert.equal(escapeXml("tab\tnew\nline"), "tab\tnew\nline");
});

test("nameList reads JSON arrays, old comma lists and Plex tag objects, without repeats", () => {
  assert.deepEqual(nameList('["Comedy"," Family ","comedy",""]'), ["Comedy", "Family"]);
  assert.deepEqual(nameList("Drama, Crime"), ["Drama", "Crime"]);
  assert.deepEqual(nameList('[{"tag":"Ann"},{"tag":"Bob"}]'), ["Ann", "Bob"]);
  assert.deepEqual(nameList(null), []);
  assert.deepEqual(nameList("[]"), []);
});

test("guideDescription cuts long text at a sentence boundary", () => {
  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
  const out = guideDescription(long, 300);
  assert.ok(out.length <= 300, String(out.length));
  assert.match(out, /here\.…$/);
  assert.equal(guideDescription("Short.\r\n\r\n\r\n\r\nNext."), "Short.\n\nNext.");
  assert.equal(guideDescription(null), "");
  const oneWord = "x".repeat(2000);
  assert.equal(guideDescription(oneWord, 100).length, 100);
});

test("xmltvDay, ratings and stars", () => {
  assert.equal(xmltvDay(new Date(Date.UTC(2024, 0, 9))), "20240109");
  assert.equal(xmltvDay(-229305600000), "19620926");
  assert.equal(xmltvDay(null), "");
  assert.equal(xmltvDay("not a date"), "");
  assert.deepEqual(contentRatingParts("TV-14"), { system: "VCHIP", value: "TV-14" });
  assert.deepEqual(contentRatingParts("PG-13"), { system: "MPAA", value: "PG-13" });
  assert.deepEqual(contentRatingParts("us/R"), { system: "MPAA", value: "R" });
  assert.deepEqual(contentRatingParts("gb/15"), { system: "gb", value: "15" });
  assert.deepEqual(contentRatingParts("12"), { value: "12" });
  assert.equal(contentRatingParts(""), null);
  assert.equal(starRating(6.94), "6.9/10");
  assert.equal(starRating(0), "");
  assert.equal(starRating(null), "");
  assert.equal(starRating(12), "10/10");
});

test("sizedArtwork asks Plex's transcoder or the local resizer for guide-sized art", () => {
  assert.equal(sizedArtwork("/images/local/abc/poster"), "/images/local/abc/poster?w=480");
  assert.equal(sizedArtwork("/images/local/abc/poster?w=160"), "/images/local/abc/poster?w=160");
  assert.equal(
    sizedArtwork("http://plex:32400/library/metadata/20/thumb/1796650211?X-Plex-Token=secret"),
    "http://plex:32400/photo/:/transcode?width=480&height=960&upscale=0&url=%2Flibrary%2Fmetadata%2F20%2Fthumb%2F1796650211",
  );
  assert.equal(sizedArtwork("https://image.tmdb.org/t/p/w500/x.jpg"), "https://image.tmdb.org/t/p/w500/x.jpg");
});
