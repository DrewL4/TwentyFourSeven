import { parsePlexImageReference } from "./plex-image";

/**
 * XMLTV <programme> bodies for the 24/7 guide (/media.xml).
 *
 * Every field goes in its own XMLTV element, in DTD order, so guide apps (WatchTower Guide's
 * "Guide look" templates in particular) can arrange title / episode / season / year / cast
 * themselves: the show name is <title>, the episode name is <sub-title>, and nothing is baked
 * into the title or description.
 *
 * A guide repeats the same episode or movie many times, so the parts of a programme that only
 * depend on the item are built once per item (`createProgrammeBodies`) and reused; only the
 * times and <length> are written per airing.
 */

/** Characters XML 1.0 does not allow (control characters, lone surrogates, U+FFFE/U+FFFF). */
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

export function escapeXml(text: string | number): string {
  return String(text)
    .replace(INVALID_XML, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Names stored as a JSON array (older rows: comma-separated). Trimmed, no blanks, no repeats. */
export function nameList(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  let values: unknown[];
  try {
    const parsed = JSON.parse(raw);
    values = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    values = raw.split(",");
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const name = typeof v === "string" ? v.trim() : v && typeof v === "object" && typeof (v as any).tag === "string" ? (v as any).tag.trim() : "";
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

export const DESCRIPTION_MAX = 1000;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const HAS_URL = /\b(?:https?:\/\/|www\.)\S+/i;

/**
 * A guide-sized description. Lines that are only links ("Subscribe: https://…", which YouTube
 * descriptions are full of) are dropped, blank runs collapse, and long text is cut at a
 * paragraph, sentence or word boundary with an ellipsis.
 */
export function guideDescription(text: string | null | undefined, max = DESCRIPTION_MAX): string {
  if (!text) return "";
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/g, ""));
  const kept = lines.filter((line) => {
    if (!HAS_URL.test(line)) return true;
    const rest = line.replace(URL_RE, "").replace(/[\s:|\-–—•·>→▶►]+/g, " ").trim();
    return rest.length >= 40; // a sentence that merely contains a link stays
  });
  const clean = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const floor = Math.floor(max * 0.6);
  const para = cut.lastIndexOf("\n\n");
  if (para >= floor) return `${cut.slice(0, para).trimEnd()}…`;
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf(".\n"));
  if (sentence >= floor) return `${cut.slice(0, sentence + 1)}…`;
  const word = cut.lastIndexOf(" ");
  return `${(word >= floor ? cut.slice(0, word) : cut).trimEnd()}…`;
}

/** XMLTV calendar date (YYYYMMDD, UTC) or "" for a missing/invalid date. */
export function xmltvDay(value: Date | string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getUTCFullYear();
  if (y < 1800 || y > 2200) return "";
  return `${y}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

const MPAA = /^(G|PG|PG-13|R|NC-17|X|NR|UR|Not Rated|Unrated|Approved|Passed)$/i;

/** Content rating -> XMLTV system + value. US TV is VCHIP, US film is MPAA; "gb/15" keeps its country. */
export function contentRatingParts(raw: string | null | undefined): { system?: string; value: string } | null {
  const value = (raw || "").trim();
  if (!value) return null;
  const prefixed = value.match(/^([a-z]{2})\/(.+)$/i);
  if (prefixed) {
    const [, country, rest] = prefixed;
    if (country.toLowerCase() !== "us") return { system: country.toLowerCase(), value: rest.trim() };
    return contentRatingParts(rest);
  }
  if (/^TV-/i.test(value)) return { system: "VCHIP", value: value.toUpperCase() };
  if (MPAA.test(value)) return { system: "MPAA", value };
  return { value };
}

/** Plex / NFO ratings are out of 10. */
export function starRating(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  const r = Math.min(10, Math.round(value * 10) / 10);
  return `${r}/10`;
}

export type GuideShow = {
  title: string;
  summary?: string | null;
  poster?: string | null;
  genres?: string | null;
  actors?: string | null;
  countries?: string | null;
  contentRating?: string | null;
  rating?: number | null;
  year?: number | null;
};

export type GuideEpisode = {
  title?: string | null;
  summary?: string | null;
  seasonNumber: number;
  episodeNumber: number;
  airDate?: Date | string | number | null;
  rating?: number | null;
  directors?: string | null;
  writers?: string | null;
  thumb?: string | null;
  show: GuideShow;
};

export type GuideMovie = {
  title: string;
  summary?: string | null;
  year?: number | null;
  originallyAvailableAt?: Date | string | number | null;
  genres?: string | null;
  actors?: string | null;
  directors?: string | null;
  writers?: string | null;
  countries?: string | null;
  contentRating?: string | null;
  rating?: number | null;
  poster?: string | null;
  imdbId?: string | null;
};

/** One item's programme XML, split around the per-airing <length> (DTD order: length sits in the middle). */
export type ProgrammeBody = { head: string; tail: string };

export const GUIDE_IMAGE_WIDTH = 480;
const PLEX_LIBRARY_ART = /^\/library\/(metadata|collections)\/\d+\/(thumb|art|composite)(\/\d+)?$/;

/**
 * Stored artwork asked for at guide size: Plex artwork through Plex's photo transcoder, local
 * art with `?w=` (both are what the Library uses). Anything else comes back unchanged.
 */
export function sizedArtwork(stored: string, width = GUIDE_IMAGE_WIDTH): string {
  if (stored.startsWith("/images/local/")) {
    return /[?&]w=/.test(stored) ? stored : `${stored}${stored.includes("?") ? "&" : "?"}w=${width}`;
  }
  const target = parsePlexImageReference(stored);
  if (!target || !PLEX_LIBRARY_ART.test(target.path)) return stored;
  return `${target.origin}/photo/:/transcode?width=${width}&height=${width * 2}&upscale=0&url=${encodeURIComponent(target.path)}`;
}

/** Turns stored artwork (Plex URL, /images/local/…) into the absolute link a player can load, or null. */
export type ArtworkLink = (stored: string) => string | null;

const MAX_ACTORS = 10;
const MAX_CREW = 5;
const I = "    ";

function credits(directors: string[], actors: string[], writers: string[]): string[] {
  if (!directors.length && !actors.length && !writers.length) return [];
  const out = [`${I}<credits>`];
  for (const d of directors.slice(0, MAX_CREW)) out.push(`${I}  <director>${escapeXml(d)}</director>`);
  for (const a of actors.slice(0, MAX_ACTORS)) out.push(`${I}  <actor>${escapeXml(a)}</actor>`);
  for (const w of writers.slice(0, MAX_CREW)) out.push(`${I}  <writer>${escapeXml(w)}</writer>`);
  out.push(`${I}</credits>`);
  return out;
}

function categories(genres: string[], kind: "Series" | "Movie"): string[] {
  const list = genres.filter((g) => g.toLowerCase() !== kind.toLowerCase());
  list.push(kind);
  return list.map((c) => `${I}<category lang="en">${escapeXml(c)}</category>`);
}

/**
 * One <icon>: the first usable candidate. Guide apps show one picture per programme, and a
 * second link would add ~350 bytes to every airing of a big guide.
 */
function icon(candidates: (string | null | undefined)[], link: ArtworkLink): string[] {
  for (const u of candidates) {
    const src = u ? link(u) : null;
    if (src) return [`${I}<icon src="${escapeXml(src)}" />`];
  }
  return [];
}

function ratings(content: string | null | undefined, stars: number | null | undefined): string[] {
  const out: string[] = [];
  const parts = contentRatingParts(content);
  if (parts) {
    const system = parts.system ? ` system="${escapeXml(parts.system)}"` : "";
    out.push(`${I}<rating${system}>`, `${I}  <value>${escapeXml(parts.value)}</value>`, `${I}</rating>`);
  }
  const star = starRating(stars);
  if (star) out.push(`${I}<star-rating>`, `${I}  <value>${star}</value>`, `${I}</star-rating>`);
  return out;
}

const join = (lines: string[]) => (lines.length ? `${lines.join("\n")}\n` : "");

export function episodeProgrammeBody(episode: GuideEpisode, link: ArtworkLink): ProgrammeBody {
  const show = episode.show;
  const showTitle = show.title?.trim() || episode.title?.trim() || "TwentyFourSeven";
  const episodeTitle = episode.title?.trim() || "";
  const desc = guideDescription(episode.summary?.trim() || show.summary || "");
  const aired = xmltvDay(episode.airDate);
  const date = aired || (show.year ? String(show.year) : "");
  const { seasonNumber: s, episodeNumber: e } = episode;

  const head = [`${I}<title lang="en">${escapeXml(showTitle)}</title>`];
  if (episodeTitle && episodeTitle.toLowerCase() !== showTitle.toLowerCase()) {
    head.push(`${I}<sub-title lang="en">${escapeXml(episodeTitle)}</sub-title>`);
  }
  if (desc) head.push(`${I}<desc lang="en">${escapeXml(desc)}</desc>`);
  head.push(...credits(nameList(episode.directors), nameList(show.actors), nameList(episode.writers)));
  if (date) head.push(`${I}<date>${date}</date>`);
  head.push(...categories(nameList(show.genres), "Series"));

  // YouTube-style local shows have one thumbnail per video; Plex shows use the show poster
  // (the episode still when there is none).
  const localThumb = !!episode.thumb && episode.thumb.startsWith("/images/local/");
  const tail = icon(localThumb ? [episode.thumb, show.poster] : [show.poster, episode.thumb], link);
  for (const c of nameList(show.countries)) tail.push(`${I}<country>${escapeXml(c)}</country>`);
  if (s >= 1 && e >= 1) tail.push(`${I}<episode-num system="xmltv_ns">${s - 1}.${e - 1}.</episode-num>`);
  if (s >= 0 && e >= 1) {
    tail.push(`${I}<episode-num system="onscreen">S${String(s).padStart(2, "0")}E${String(e).padStart(2, "0")}</episode-num>`);
  }
  // Everything on a 24/7 channel is a repeat; `start` is when it first aired, when known.
  tail.push(aired ? `${I}<previously-shown start="${aired}" />` : `${I}<previously-shown />`);
  tail.push(...ratings(show.contentRating, episode.rating ?? show.rating));
  return { head: join(head), tail: join(tail) };
}

export function movieProgrammeBody(movie: GuideMovie, link: ArtworkLink): ProgrammeBody {
  const desc = guideDescription(movie.summary);
  const date = xmltvDay(movie.originallyAvailableAt) || (movie.year ? String(movie.year) : "");
  const head = [`${I}<title lang="en">${escapeXml(movie.title?.trim() || "TwentyFourSeven")}</title>`];
  if (desc) head.push(`${I}<desc lang="en">${escapeXml(desc)}</desc>`);
  head.push(...credits(nameList(movie.directors), nameList(movie.actors), nameList(movie.writers)));
  if (date) head.push(`${I}<date>${date}</date>`);
  head.push(...categories(nameList(movie.genres), "Movie"));

  const tail = icon([movie.poster], link);
  const imdb = movie.imdbId?.trim();
  if (imdb && /^tt\d{5,10}$/.test(imdb)) tail.push(`${I}<url>https://www.imdb.com/title/${imdb}/</url>`);
  for (const c of nameList(movie.countries)) tail.push(`${I}<country>${escapeXml(c)}</country>`);
  tail.push(`${I}<previously-shown />`);
  tail.push(...ratings(movie.contentRating, movie.rating));
  return { head: join(head), tail: join(tail) };
}

/** Fallback for a programme whose episode/movie row is gone: still a valid <programme>. */
export function placeholderProgrammeBody(channelName: string): ProgrammeBody {
  return { head: `${I}<title lang="en">${escapeXml(channelName || "TwentyFourSeven")}</title>\n`, tail: "" };
}

/** Per-item cache so a guide with thousands of airings builds each item's XML once. */
export function createProgrammeBodies(link: ArtworkLink) {
  const episodes = new Map<string, ProgrammeBody>();
  const movies = new Map<string, ProgrammeBody>();
  return {
    episode(id: string, episode: GuideEpisode): ProgrammeBody {
      let body = episodes.get(id);
      if (!body) episodes.set(id, (body = episodeProgrammeBody(episode, link)));
      return body;
    },
    movie(id: string, movie: GuideMovie): ProgrammeBody {
      let body = movies.get(id);
      if (!body) movies.set(id, (body = movieProgrammeBody(movie, link)));
      return body;
    },
  };
}

/** `<length>` for one airing (minutes), or "" when under half a minute. */
export function lengthElement(durationMs: number): string {
  const minutes = Math.round(durationMs / 60000);
  return minutes > 0 ? `${I}<length units="minutes">${minutes}</length>\n` : "";
}
