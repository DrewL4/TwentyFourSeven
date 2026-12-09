/** Small display helpers for the Library item page. */

/** Dates are stored as UTC midnight (no time zone): show them as that calendar day. */
export function formatDay(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** "1h 52m" / "48m" from milliseconds. */
export function formatRuntime(ms: number | null | undefined): string | null {
  if (!ms || ms <= 0) return null;
  const mins = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

export function formatResolution(width: number | null | undefined, height: number | null | undefined): string | null {
  if (!width || !height) return null;
  const label = height >= 2000 || width >= 3800 ? "4K" : height >= 1000 || width >= 1900 ? "1080p" : height >= 700 || width >= 1260 ? "720p" : height >= 560 ? "576p" : `${height}p`;
  return `${label} (${width}×${height})`;
}

export function formatBytes(n: number | null | undefined): string | null {
  if (!n || n <= 0) return null;
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function episodeCode(season: number, episode: number): string {
  return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
}

export function seasonLabel(season: number, isYearSeasons: boolean): string {
  if (season === 0) return "Specials";
  return isYearSeasons ? String(season) : `Season ${season}`;
}
