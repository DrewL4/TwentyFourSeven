
/**
 * Youtarr (and plain yt-dlp with the same template) stores each video in its
 * own folder named "<Channel> - <Video Title> - <11-char YouTube id>":
 *
 *   <root>/<Channel>/<Channel> - <Video Title> - BlXIeqYsa6I/<video>.mp4  (+ .jpg, .nfo, .info.json)
 *
 * Without help the scanner reads each video folder as a movie. Here we spot
 * that layout so each channel becomes one show and each video an episode.
 */

/** Folder name "<something> - <id>", id = exactly 11 YouTube id characters. */
const YT_VIDEO_FOLDER = /^(.+?) - ([A-Za-z0-9_-]{11})$/;

const YOUTUBE_DIR = /^(youtube|youtarr)$/i;

export function parseYoutubeVideoFolder(name: string): { prefix: string; id: string } | null {
  const m = name.trim().match(YT_VIDEO_FOLDER);
  if (!m) return null;
  // Episode-style names ("Show - S01E02") are normal TV, not YouTube.
  if (/^s\d{1,3}e\d{1,4}$/i.test(m[2])) return null;
  return { prefix: m[1].trim(), id: m[2] };
}

export type YoutubeVideo = {
  /** Show folder (the channel), relative to the scan root. */
  showDir: string;
  /** Channel name (last part of showDir). */
  channel: string;
  /** Folder that holds the video file, relative to the scan root. */
  videoDir: string;
  videoId: string;
  /** Video title with the channel prefix and id suffix removed. */
  title: string;
};

const isInfoJson = (f: string) => /\.info\.json$/i.test(f);

/**
 * Is this video (path relative to the scan root, plus the file names in its
 * folder) a Youtarr-style YouTube download? Needs the "<...> - <id>" video
 * folder, and one more sign: a yt-dlp .info.json next to it, a "YouTube"
 * folder above it (or as the root), or the video folder starting with the
 * channel folder's name.
 */
export function detectYoutubeVideo(rel: string, dirFiles: string[], rootName: string): YoutubeVideo | null {
  const parts = rel.split("/");
  if (parts.length < 3) return null; // need <channel>/<video folder>/<file>
  const dirs = parts.slice(0, -1);
  const videoFolder = dirs[dirs.length - 1];
  const parsed = parseYoutubeVideoFolder(videoFolder);
  if (!parsed) return null;
  const channel = dirs[dirs.length - 2];
  const above = [...dirs.slice(0, -1), rootName];
  const inYoutubeDir = above.some((d) => YOUTUBE_DIR.test(d));
  const hasInfo = dirFiles.some(isInfoJson);
  const startsWithChannel = parsed.prefix.toLowerCase().startsWith(`${channel.toLowerCase()} - `) || parsed.prefix.toLowerCase() === channel.toLowerCase();
  if (!inYoutubeDir && !hasInfo && !startsWithChannel) return null;

  let title = parsed.prefix;
  const chanPrefix = `${channel} - `;
  if (title.toLowerCase().startsWith(chanPrefix.toLowerCase())) title = title.slice(chanPrefix.length).trim();
  if (!title) title = parsed.prefix;

  return {
    showDir: dirs.slice(0, -1).join("/"),
    channel,
    videoDir: dirs.join("/"),
    videoId: parsed.id,
    title,
  };
}

/** YYYYMMDD or YYYY-MM-DD → { y, m, d } or null. */
export function parseDateStamp(s: string | null | undefined): { y: number; m: number; d: number } | null {
  if (!s) return null;
  const m = s.trim().match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

export function infoJsonFields(text: string): { uploadDate: string | null; title: string | null } {
  try {
    const data = JSON.parse(text.slice(0, 4 * 1024 * 1024)) as Record<string, unknown>;
    const ud = typeof data.upload_date === "string" ? data.upload_date : null;
    const ts = typeof data.timestamp === "number" ? new Date(data.timestamp * 1000) : null;
    const fromTs = ts && !Number.isNaN(ts.getTime())
      ? `${ts.getUTCFullYear()}${String(ts.getUTCMonth() + 1).padStart(2, "0")}${String(ts.getUTCDate()).padStart(2, "0")}`
      : null;
    return {
      uploadDate: parseDateStamp(ud) ? ud : fromTs,
      title: typeof data.title === "string" && data.title.trim() ? data.title.trim() : null,
    };
  } catch {
    return { uploadDate: null, title: null };
  }
}

export function nfoAired(xml: string): string | null {
  const m = xml.slice(0, 256 * 1024).match(/<(aired|premiered|releasedate)>\s*([^<\s]+)\s*<\/\1>/i);
  return m && parseDateStamp(m[2]) ? m[2] : null;
}

export function findInfoJson(files: string[], videoBase: string): string | undefined {
  const lower = files.map((f) => f.toLowerCase());
  const exact = `${videoBase.toLowerCase()}.info.json`;
  const i = lower.indexOf(exact);
  if (i >= 0) return files[i];
  const j = lower.findIndex(isInfoJson);
  return j >= 0 ? files[j] : undefined;
}

