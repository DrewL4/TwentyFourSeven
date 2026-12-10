/**
 * Pure helpers for the Schedule tab: turn generated programs (guide.channel rows plus the
 * on-air row from channels.listSummary) into positioned timeline blocks.
 */

export type ScheduleProgram = {
  id: string;
  startTime: string | Date;
  duration: number; // ms
  episode?: {
    title?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
    show?: { id?: string | null; title?: string | null } | null;
  } | null;
  movie?: { id?: string | null; title?: string | null; year?: number | null } | null;
};

export type TimelineBlock = {
  id: string;
  start: Date;
  end: Date;
  title: string;
  subtitle: string | null;
  /** Programs of the same show (or movie) share a color. */
  colorKey: string;
  colorIndex: number;
  leftPct: number;
  widthPct: number;
  isNow: boolean;
};

export const TIMELINE_PALETTE_SIZE = 8;

export function programTitle(p: ScheduleProgram): string {
  return p.episode?.show?.title?.trim() || p.episode?.title?.trim() || p.movie?.title?.trim() || "Untitled";
}

export function programSubtitle(p: ScheduleProgram): string | null {
  if (p.episode) {
    const s = p.episode.seasonNumber;
    const e = p.episode.episodeNumber;
    const code = s != null && e != null ? `S${s}E${e}` : null;
    const title = p.episode.title?.trim();
    const parts = [code, title && title !== p.episode.show?.title ? title : null].filter(Boolean);
    return parts.length ? parts.join(" · ") : null;
  }
  if (p.movie?.year) return String(p.movie.year);
  return null;
}

export function colorIndexFor(key: string, size = TIMELINE_PALETTE_SIZE): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % size;
}

/** Window start: the top of the current hour, so the now-marker sits near the left edge. */
export function timelineWindow(now: Date, hours = 24): { start: Date; end: Date } {
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  return { start, end: new Date(start.getTime() + hours * 3_600_000) };
}

/**
 * Programs clipped to [windowStart, windowEnd), de-duplicated by id, sorted by start. Blocks that
 * overlap the previous one (should not happen, the generator avoids it) are kept but clipped so
 * the timeline never draws one program on top of another.
 */
export function buildTimelineBlocks(
  programs: readonly ScheduleProgram[],
  windowStart: Date,
  windowEnd: Date,
  now: Date = new Date(),
): TimelineBlock[] {
  const ws = windowStart.getTime();
  const we = windowEnd.getTime();
  const span = we - ws;
  if (span <= 0) return [];
  const seen = new Set<string>();
  const sorted = programs
    .filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    })
    .map((p) => {
      const start = new Date(p.startTime).getTime();
      return { p, start, end: start + Math.max(0, p.duration || 0) };
    })
    .filter(({ start, end }) => Number.isFinite(start) && end > ws && start < we && end > start)
    .sort((a, b) => a.start - b.start);

  const blocks: TimelineBlock[] = [];
  let cursor = ws;
  for (const { p, start, end } of sorted) {
    const s = Math.max(start, ws, cursor);
    const e = Math.min(end, we);
    if (e <= s) continue;
    cursor = e;
    // Title first: guide.channel rows carry no show id, the on-air row from listSummary does.
    const colorKey = p.episode?.show?.title || p.movie?.title || p.episode?.show?.id || p.movie?.id || p.id;
    blocks.push({
      id: p.id,
      start: new Date(start),
      end: new Date(end),
      title: programTitle(p),
      subtitle: programSubtitle(p),
      colorKey,
      colorIndex: colorIndexFor(colorKey),
      leftPct: ((s - ws) / span) * 100,
      widthPct: ((e - s) / span) * 100,
      isNow: start <= now.getTime() && now.getTime() < end,
    });
  }
  return blocks;
}

export function nowOffsetPct(now: Date, windowStart: Date, windowEnd: Date): number | null {
  const span = windowEnd.getTime() - windowStart.getTime();
  const off = now.getTime() - windowStart.getTime();
  if (span <= 0 || off < 0 || off > span) return null;
  return (off / span) * 100;
}

export function formatTimeRange(start: Date, end: Date, locale?: string): string {
  const fmt = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}
