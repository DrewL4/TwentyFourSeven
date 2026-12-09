/** Names and NFO files → titles, years and episode numbers. No network. */

export const VIDEO_EXTENSIONS = new Set([
  ".mkv", ".mp4", ".m4v", ".mov", ".avi", ".ts", ".m2ts", ".mts", ".wmv", ".webm", ".mpg", ".mpeg", ".flv", ".ogv",
]);
export const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

const SKIP_DIRS = /^(extras?|trailers?|samples?|featurettes?|behind the scenes|deleted scenes|interviews|scenes|shorts|other|\.[^/]*|@eadir|#recycle|\$recycle\.bin|lost\+found|appdata|domains|isos)$/i;

export function isSkippedDir(name: string): boolean {
  return SKIP_DIRS.test(name.trim());
}

export function isSampleFile(name: string): boolean {
  return /(^|[ ._-])(sample|trailer)([ ._-]|$)/i.test(name.replace(/\.[^.]+$/, ""));
}

function clean(s: string): string {
  return s
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const RELEASE_JUNK = /(?:^|[\s._\-\[(])(?:2160p|1080[pi]|720p|576p|480p|4k|hdr10\+?|blu-?ray|bdrip|brrip|remux|web-?dl|web-?rip|webrip|hdtv|dvdrip|amzn|dsnp|hmax|atvp|x26[45]|h\.?26[45]|hevc|xvid|ddp?5\.1|dts-hd|truehd|10bit)(?:[\s._\-\])]|$).*$/i;

/** Drop "1080p WEB-DL x264-GROUP" and the like from the end of a name. */
export function stripReleaseJunk(s: string): string {
  return s.replace(RELEASE_JUNK, "").replace(/[\s._-]+$/, "");
}

/** "Big Buck Bunny (2008)" / "Big.Buck.Bunny.2008.1080p" → title + year. */
export function parseMovieName(name: string): { title: string; year: number | null } {
  const base = name.replace(/\.[a-z0-9]{2,4}$/i, "");
  const paren = base.match(/^(.*?)[\s._-]*\((\d{4})\)/);
  if (paren && paren[1].trim()) {
    return { title: clean(paren[1]), year: Number(paren[2]) };
  }
  const dotted = base.match(/^(.*?)[\s._-]+((?:19|20)\d{2})(?:[\s._-]|$)/);
  if (dotted && dotted[1].trim()) {
    return { title: clean(dotted[1]), year: Number(dotted[2]) };
  }
  return { title: clean(stripReleaseJunk(base)) || clean(base), year: null };
}

/** "S01E02", "1x02", "Season 1/02 - Title" → season/episode + leftover title. */
export function parseEpisodeName(
  fileName: string,
  seasonDir?: string | null,
): { season: number; episode: number; title: string | null } | null {
  const base = fileName.replace(/\.[a-z0-9]{2,4}$/i, "");
  let m = base.match(/[Ss](\d{1,3})[ ._-]?[Ee](\d{1,4})(?:[-Ee]+\d{1,4})*(.*)$/);
  if (!m) m = base.match(/(?:^|[ ._-])(\d{1,2})x(\d{1,3})(.*)$/);
  if (m) {
    const rest = clean(stripReleaseJunk(m[3].replace(/^[\s._-]+/, "")));
    return { season: Number(m[1]), episode: Number(m[2]), title: rest || null };
  }
  // Daily shows: "Show - 2024-06-01 - Title" → season = year, episode = MMDD.
  const daily = base.match(/(?:^|[ ._-])((?:19|20)\d{2})[.\-_ ](\d{2})[.\-_ ](\d{2})(?:[ ._-]+(.*))?$/);
  if (daily && Number(daily[2]) >= 1 && Number(daily[2]) <= 12 && Number(daily[3]) >= 1 && Number(daily[3]) <= 31) {
    const rest = daily[4] ? clean(stripReleaseJunk(daily[4])) : "";
    return { season: Number(daily[1]), episode: Number(daily[2]) * 100 + Number(daily[3]), title: rest || null };
  }
  const seasonMatch = seasonDir?.match(/^(?:season|series|s)[\s._-]*(\d{1,3})$/i);
  const ep = base.match(/^(?:e|ep|episode)?[\s._-]*(\d{1,3})(?:[\s._-]+(.*))?$/i);
  if (seasonMatch && ep) {
    return { season: Number(seasonMatch[1]), episode: Number(ep[1]), title: ep[2] ? clean(ep[2]) : null };
  }
  return null;
}

export function isSeasonDir(name: string): boolean {
  return /^(season|series|s)[\s._-]*\d{1,3}$/i.test(name.trim()) || /^specials$/i.test(name.trim());
}

export type NfoInfo = {
  title?: string;
  year?: number;
  plot?: string;
  tagline?: string;
  studio?: string;
  mpaa?: string;
  /** Out of 10. */
  rating?: number;
  /** YYYY-MM-DD (premiered / aired / releasedate). */
  date?: string;
  /** Minutes. */
  runtime?: number;
  genres: string[];
  actors: string[];
  directors: string[];
  writers: string[];
  countries: string[];
  /** Movie set (<set><name>) as a collection. */
  collections: string[];
  season?: number;
  episode?: number;
  tmdbId?: number;
  imdbId?: string;
};

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(xml: string, name: string): string | undefined {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  const v = m ? decodeXml(m[1]) : "";
  return v || undefined;
}

function tags(xml: string, name: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const v = decodeXml(m[1]);
    if (v && !v.includes("<")) out.push(v);
  }
  return out;
}

/** "Animation, Comedy" / "Drama / Crime" in one tag → separate names, de-duplicated. */
export function splitNames(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    for (const part of v.split(/\s*(?:[,|;]|\s\/\s)\s*/)) {
      const name = part.trim();
      if (!name || name.length > 80) continue;
      const k = name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(name);
    }
  }
  return out;
}

/** YYYY-MM-DD from "2024-06-01", "2024-06-01 12:00:00", "20240601"; undefined otherwise. */
export function isoDate(s: string | undefined | null): string | undefined {
  const m = s?.trim().match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1870 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function nfoRating(text: string): number | undefined {
  // <ratings><rating name="imdb" default="true"><value>7.4</value></rating></ratings>, else the first one, else <rating>7.4</rating>.
  const blocks = text.match(/<rating\s[^>]*>[\s\S]*?<\/rating>/gi) || [];
  const pick = blocks.find((b) => /default="true"/i.test(b)) ?? blocks[0];
  let raw = pick ? tag(pick, "value") : undefined;
  let max = pick ? Number(pick.match(/max="(\d+(?:\.\d+)?)"/i)?.[1]) : NaN;
  if (raw === undefined) {
    const plain = text.match(/<rating>\s*([\d.]+)\s*<\/rating>/i)?.[1];
    raw = plain;
    max = NaN;
  }
  let n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (Number.isFinite(max) && max > 0 && max !== 10) n = (n / max) * 10;
  return n <= 10 ? Math.round(n * 10) / 10 : undefined;
}

/** Kodi-style movie.nfo / tvshow.nfo / episode .nfo (the format Radarr, Sonarr, Jellyfin and ESPG write). */
export function parseNfo(xml: string): NfoInfo {
  let text = xml.slice(0, 256 * 1024);
  // A multi-episode file holds several <episodedetails>: the first one describes this file.
  const firstEp = text.match(/<episodedetails[\s>][\s\S]*?<\/episodedetails>/i);
  if (firstEp) text = firstEp[0];
  const actorBlocks = text.match(/<actor>[\s\S]*?<\/actor>/gi) || [];
  const withoutActors = text.replace(/<actor>[\s\S]*?<\/actor>/gi, "").replace(/<fileinfo>[\s\S]*?<\/fileinfo>/gi, "");
  const date = isoDate(tag(withoutActors, "premiered")) ?? isoDate(tag(withoutActors, "aired")) ?? isoDate(tag(withoutActors, "releasedate"));
  const year = Number(tag(withoutActors, "year") || (date ?? "").slice(0, 4));
  const tmdb = Number(tag(withoutActors, "tmdbid") || withoutActors.match(/<uniqueid[^>]*type="tmdb"[^>]*>(\d+)</i)?.[1]);
  const imdb = tag(withoutActors, "imdbid") || withoutActors.match(/<uniqueid[^>]*type="imdb"[^>]*>(tt\d+)</i)?.[1];
  const seasonRaw = tag(withoutActors, "season");
  const episodeRaw = tag(withoutActors, "episode");
  const season = Number(seasonRaw);
  const episode = Number(episodeRaw);
  const runtime = Number(tag(withoutActors, "runtime"));
  const setBlock = withoutActors.match(/<set>[\s\S]*?<\/set>/i)?.[0];
  const setName = setBlock ? tag(setBlock, "name") ?? (setBlock.includes("<name") ? undefined : tag(withoutActors, "set")) : undefined;
  const studios = splitNames(tags(withoutActors, "studio"));
  return {
    title: tag(withoutActors, "title"),
    year: Number.isFinite(year) && year > 1800 ? year : undefined,
    plot: tag(withoutActors, "plot") || tag(withoutActors, "outline"),
    tagline: tag(withoutActors, "tagline"),
    studio: studios[0] ?? tag(withoutActors, "network"),
    mpaa: tag(withoutActors, "mpaa")?.replace(/^Rated\s+/i, ""),
    rating: nfoRating(withoutActors),
    date,
    runtime: Number.isFinite(runtime) && runtime > 0 ? runtime : undefined,
    genres: splitNames(tags(withoutActors, "genre")),
    actors: actorBlocks.map((b) => tag(b, "name")).filter((v): v is string => !!v),
    directors: splitNames(tags(withoutActors, "director")),
    writers: splitNames([...tags(withoutActors, "credits"), ...tags(withoutActors, "writer")]),
    countries: splitNames(tags(withoutActors, "country")),
    collections: setName ? [setName] : [],
    season: Number.isFinite(season) && seasonRaw ? season : undefined,
    episode: Number.isFinite(episode) && episodeRaw ? episode : undefined,
    tmdbId: Number.isFinite(tmdb) && tmdb > 0 ? tmdb : undefined,
    imdbId: imdb && /^tt\d+$/.test(imdb) ? imdb : undefined,
  };
}

/** Pick poster / backdrop images among a folder's files (names only). */
export function pickArtwork(
  files: string[],
  videoBase?: string,
): { poster?: string; backdrop?: string } {
  const lower = new Map(files.map((f) => [f.toLowerCase(), f]));
  const find = (names: string[]) => {
    for (const n of names) {
      for (const ext of IMAGE_EXTENSIONS) {
        const hit = lower.get(`${n}${ext}`.toLowerCase());
        if (hit) return hit;
      }
    }
    return undefined;
  };
  const vb = videoBase ? [`${videoBase}-poster`, `${videoBase}`] : [];
  return {
    poster: find([...vb, "poster", "folder", "cover", "movie", "show"]),
    backdrop: find([...(videoBase ? [`${videoBase}-fanart`] : []), "fanart", "backdrop", "background", "art"]),
  };
}
