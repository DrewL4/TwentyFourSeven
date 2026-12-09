import type { PlexMedia } from "./plex";

/**
 * Plex fields the library page shows beyond what the first sync stored:
 * rating, tagline, release / first-aired date. Plex sends dates as
 * "YYYY-MM-DD"; they are stored as UTC midnight (no time zone).
 */

function plexDate(s: string | undefined): Date | null {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function plexRating(m: Pick<PlexMedia, "rating" | "audienceRating">): number | null {
  const r = typeof m.audienceRating === "number" && m.audienceRating > 0 ? m.audienceRating : m.rating;
  return typeof r === "number" && Number.isFinite(r) && r > 0 && r <= 10 ? Math.round(r * 10) / 10 : null;
}

export function plexExtraFields(m: Pick<PlexMedia, "rating" | "audienceRating" | "tagline" | "originallyAvailableAt">) {
  return {
    rating: plexRating(m),
    tagline: m.tagline?.trim() || null,
    originallyAvailableAt: plexDate(m.originallyAvailableAt),
  };
}

const tagList = (v: Array<{ tag: string }> | undefined) => (v?.length ? JSON.stringify(v.map((x) => x.tag)) : null);

export function plexEpisodeExtraFields(e: Pick<PlexMedia, "rating" | "audienceRating" | "originallyAvailableAt" | "Director" | "Writer">) {
  return {
    airDate: plexDate(e.originallyAvailableAt),
    rating: plexRating(e),
    directors: tagList(e.Director),
    writers: tagList(e.Writer),
  };
}

export type PlexCastMember = { name: string; role: string | null };

export type PlexFullMetadata = {
  genres: string[];
  directors: string[];
  writers: string[];
  countries: string[];
  cast: PlexCastMember[];
  studio: string | null;
  tagline: string | null;
  rating: number | null;
  contentRating: string | null;
  originallyAvailableAt: Date | null;
};

/**
 * Plex's library listing (/all) sends only the first few genres and actors.
 * The detail page reads one item's full record (/library/metadata/<key>) for
 * the whole cast with character names. Null when Plex can't be reached.
 */
export function parsePlexFullMetadata(body: unknown): PlexFullMetadata | null {
  const item = (body as { MediaContainer?: { Metadata?: unknown[] } })?.MediaContainer?.Metadata?.[0] as
    | (PlexMedia & { Role?: Array<{ tag: string; role?: string }> })
    | undefined;
  if (!item) return null;
  const tags = (v: Array<{ tag: string }> | undefined) => (v ?? []).map((x) => x.tag).filter(Boolean);
  return {
    genres: tags(item.Genre),
    directors: tags(item.Director),
    writers: tags(item.Writer),
    countries: tags(item.Country),
    cast: (item.Role ?? []).slice(0, 50).map((r) => ({ name: r.tag, role: r.role?.trim() || null })),
    studio: item.studio ?? null,
    contentRating: item.contentRating ?? null,
    ...plexExtraFields(item),
  };
}
