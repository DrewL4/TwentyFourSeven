"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { List, type RowComponentProps } from "react-window";
import { ArrowLeft, CalendarDays, Clock, Star, Tv } from "lucide-react";
import { orpc } from "@/utils/orpc";
import { HEAVY_QUERY_OPTIONS } from "@/utils/query-options";
import { mediaImageSrc } from "@/utils/media-image";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OptimizedPoster } from "@/components/ui/optimized-poster";
import {
  episodeCode,
  formatBytes,
  formatDay,
  formatResolution,
  formatRuntime,
  seasonLabel,
} from "@/components/library/library-format";

type CastMember = { name: string; role: string | null };

type Common = {
  id: string;
  title: string;
  year: number | null;
  summary: string | null;
  tagline: string | null;
  poster: string | null;
  backdrop: string | null;
  studio: string | null;
  contentRating: string | null;
  rating: number | null;
  originallyAvailableAt: string | Date | null;
  genres: string[];
  directors: string[];
  writers: string[];
  cast: CastMember[];
  countries: string[];
  collections: string[];
  source: string;
  library: { id: string; name: string; type: string; server: { name: string; type: string } };
  channels: { id: string; name: string; number: number }[];
};

type ShowDetail = Common & {
  episodeCount: number;
  seasons: { seasonNumber: number; episodeCount: number; firstAirDate: string | Date | null; lastAirDate: string | Date | null; totalDurationMs: number }[];
};

type MovieDetail = Common & {
  duration: number;
  imdbId: string | null;
  tmdbId: number | null;
  file: { width: number | null; height: number | null; videoCodec: string | null; audioCodec: string | null; audioChannels: number | null; sizeBytes: number | null } | null;
};

type Episode = {
  id: string;
  title: string;
  summary: string | null;
  duration: number;
  seasonNumber: number;
  episodeNumber: number;
  thumb: string | null;
  airDate: string | Date | null;
  rating: number | null;
  directors: string[];
  writers: string[];
};

const sourceLabel = (s: string) => (s === "LOCAL" ? "Local files" : s === "PLEX" ? "Plex" : s.charAt(0) + s.slice(1).toLowerCase());

export function LibraryItemClient() {
  const params = useSearchParams();
  const type = params.get("type") === "movie" ? "movie" : "show";
  const id = params.get("id") ?? "";

  if (!id) {
    return <NotFound message="No item was picked." />;
  }
  return type === "movie" ? <MoviePage id={id} /> : <ShowPage id={id} />;
}

function NotFound({ message }: { message: string }) {
  return (
    <div className="container mx-auto px-4 py-8">
      <BackLink />
      <Card className="mt-4">
        <CardContent className="py-12 text-center text-muted-foreground">{message}</CardContent>
      </Card>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/library" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="w-4 h-4" /> Library
    </Link>
  );
}

function HeroSkeleton() {
  return (
    <div className="container mx-auto px-4 py-8 space-y-4" aria-busy="true">
      <BackLink />
      <div className="flex gap-6">
        <div className="w-40 sm:w-52 aspect-[2/3] bg-muted rounded-md animate-pulse shrink-0" />
        <div className="flex-1 space-y-3">
          <div className="h-8 w-2/3 bg-muted rounded animate-pulse" />
          <div className="h-4 w-1/3 bg-muted rounded animate-pulse" />
          <div className="h-20 w-full bg-muted rounded animate-pulse" />
        </div>
      </div>
    </div>
  );
}

/* ---------- shared hero ---------- */

function Hero({ item, kind, facts, extra }: { item: Common; kind: "show" | "movie"; facts: (string | null)[]; extra?: ReactNode }) {
  const backdrop = mediaImageSrc(item.backdrop, 1280);
  const factLine = facts.filter(Boolean) as string[];
  return (
    <div className="relative overflow-hidden rounded-xl border border-border/50" data-testid="library-item-hero">
      {backdrop && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={backdrop} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover opacity-25 blur-[1px]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-background via-background/90 to-background/60" />
      <div className="relative flex flex-col sm:flex-row gap-6 p-5 sm:p-6">
        <div className="w-36 sm:w-52 shrink-0">
          <OptimizedPoster src={item.poster} alt={`${item.title} poster`} title={item.title} type={kind} priority imageWidth={480} />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-[-0.02em]" data-testid="library-item-title">
              {item.title}
              {item.year ? <span className="ml-2 text-muted-foreground font-normal">({item.year})</span> : null}
            </h1>
            {item.tagline && <p className="mt-1 italic text-muted-foreground">{item.tagline}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {item.contentRating && <Badge variant="outline">{item.contentRating}</Badge>}
            {item.rating != null && (
              <span className="inline-flex items-center gap-1" title="Rating out of 10">
                <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" /> {item.rating.toFixed(1)}
              </span>
            )}
            {factLine.map((f) => (
              <span key={f}>{f}</span>
            ))}
          </div>
          {item.genres.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="library-item-genres">
              {item.genres.map((g) => (
                <Badge key={g} variant="secondary">
                  {g}
                </Badge>
              ))}
            </div>
          )}
          {item.summary ? (
            <p className="text-sm leading-relaxed whitespace-pre-line max-w-3xl" data-testid="library-item-summary">
              {item.summary}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">No description.</p>
          )}
          {extra}
        </div>
      </div>
    </div>
  );
}

function Credits({ item, rows }: { item: Common; rows?: [string, string | null][] }) {
  const lines: [string, ReactNode][] = [];
  if (item.directors.length) lines.push([item.directors.length > 1 ? "Directors" : "Director", item.directors.join(", ")]);
  if (item.writers.length) lines.push([item.writers.length > 1 ? "Writers" : "Writer", item.writers.join(", ")]);
  if (item.studio) lines.push([item.source === "LOCAL" && item.library.type === "SHOW" ? "Studio / channel" : "Studio", item.studio]);
  if (item.countries.length) lines.push(["Country", item.countries.join(", ")]);
  if (item.collections.length) lines.push(["Collections", item.collections.join(", ")]);
  for (const [k, v] of rows ?? []) if (v) lines.push([k, v]);
  lines.push(["Source", `${sourceLabel(item.source)} · ${item.library.name}`]);
  if (item.channels.length) {
    lines.push([
      "On channels",
      <span key="ch" className="flex flex-wrap gap-1.5">
        {item.channels.map((c) => (
          <Link key={c.id} href={`/channels?channelId=${encodeURIComponent(c.id)}`} className="underline-offset-2 hover:underline">
            {c.number} {c.name}
          </Link>
        ))}
      </span>,
    ]);
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      <dl className="grid content-start grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm" data-testid="library-item-credits">
        {lines.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {item.cast.length > 0 && (
        <div>
          <h2 className="text-sm font-medium mb-2">Cast</h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-3 gap-y-1.5 text-sm" data-testid="library-item-cast">
            {item.cast.slice(0, 40).map((c, i) => (
              <li key={`${c.name}-${i}`} className="min-w-0">
                <div className="truncate">{c.name}</div>
                {c.role && <div className="truncate text-xs text-muted-foreground">{c.role}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ---------- movie ---------- */

function MoviePage({ id }: { id: string }) {
  const q = useQuery({ ...orpc.library.movie.queryOptions({ input: { id } }), ...HEAVY_QUERY_OPTIONS, retry: 1 });
  if (q.isLoading) return <HeroSkeleton />;
  if (q.error || !q.data) return <NotFound message="This movie isn't in the library any more." />;
  const m = q.data as unknown as MovieDetail;
  const f = m.file;
  const fileLine = f
    ? [formatResolution(f.width, f.height), f.videoCodec?.toUpperCase(), f.audioCodec ? `${f.audioCodec.toUpperCase()}${f.audioChannels ? ` ${f.audioChannels}ch` : ""}` : null, formatBytes(f.sizeBytes)]
        .filter(Boolean)
        .join(" · ")
    : null;
  return (
    <div className="container mx-auto px-4 py-8 space-y-6" data-testid="library-movie-page">
      <BackLink />
      <Hero
        item={m}
        kind="movie"
        facts={[
          formatRuntime(m.duration),
          m.originallyAvailableAt ? `Released ${formatDay(m.originallyAvailableAt)}` : null,
        ]}
      />
      <Credits
        item={m}
        rows={[
          ["File", fileLine || null],
          ["IMDb", m.imdbId],
          ["TMDB", m.tmdbId ? String(m.tmdbId) : null],
        ]}
      />
    </div>
  );
}

/* ---------- show ---------- */

function ShowPage({ id }: { id: string }) {
  const q = useQuery({ ...orpc.library.show.queryOptions({ input: { id } }), ...HEAVY_QUERY_OPTIONS, retry: 1 });
  const show = q.data as unknown as ShowDetail | undefined;
  const seasons = show?.seasons ?? [];
  // YouTube channels number seasons by upload year.
  const yearSeasons = seasons.length > 0 && seasons.every((s) => s.seasonNumber >= 1900);
  const [picked, setPicked] = useState<number | null>(null);
  const season = picked ?? (yearSeasons ? seasons[seasons.length - 1]?.seasonNumber : seasons.find((s) => s.seasonNumber > 0)?.seasonNumber ?? seasons[0]?.seasonNumber) ?? null;

  if (q.isLoading) return <HeroSkeleton />;
  if (q.error || !show) return <NotFound message="This show isn't in the library any more." />;

  const first = seasons.map((s) => s.firstAirDate).filter(Boolean)[0] ?? show.originallyAvailableAt;
  return (
    <div className="container mx-auto px-4 py-8 space-y-6" data-testid="library-show-page">
      <BackLink />
      <Hero
        item={show}
        kind="show"
        facts={[
          `${seasons.length} season${seasons.length === 1 ? "" : "s"}`,
          `${show.episodeCount} episode${show.episodeCount === 1 ? "" : "s"}`,
          first ? `First aired ${formatDay(first)}` : null,
        ]}
      />
      <Credits item={show} />

      {seasons.length > 0 && season !== null && (
        <section aria-label="Episodes" className="space-y-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Seasons">
            {seasons.map((s) => (
              <button
                key={s.seasonNumber}
                type="button"
                role="tab"
                aria-selected={s.seasonNumber === season}
                onClick={() => setPicked(s.seasonNumber)}
                className={
                  "rounded-md border px-3 py-1.5 text-sm transition-colors " +
                  (s.seasonNumber === season ? "bg-primary text-primary-foreground border-primary" : "hover:bg-accent")
                }
                data-testid={`season-tab-${s.seasonNumber}`}
              >
                {seasonLabel(s.seasonNumber, yearSeasons)} <span className="opacity-70">({s.episodeCount})</span>
              </button>
            ))}
          </div>
          <SeasonEpisodes
            key={season}
            showId={show.id}
            season={season}
            total={seasons.find((s) => s.seasonNumber === season)?.episodeCount ?? 0}
            yearSeasons={yearSeasons}
          />
        </section>
      )}
    </div>
  );
}

const ROW_HEIGHT = 112;
const VIRTUALIZE_AFTER = 40;
const EPISODE_PAGE = 100;

function SeasonEpisodes({ showId, season, total, yearSeasons }: { showId: string; season: number; total: number; yearSeasons: boolean }) {
  const q = useInfiniteQuery({
    ...orpc.library.seasonEpisodes.infiniteOptions({
      input: (cursor: string | null) => ({ showId, season, cursor, limit: EPISODE_PAGE }),
      initialPageParam: null as string | null,
      getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor ?? undefined,
    }),
    ...HEAVY_QUERY_OPTIONS,
  });
  const episodes = useMemo(() => (q.data?.pages ?? []).flatMap((p) => p.items as unknown as Episode[]), [q.data]);
  const [open, setOpen] = useState<Episode | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;

  // Short seasons render as a plain list; keep fetching until the whole season is in.
  const virtual = total > VIRTUALIZE_AFTER;
  useEffect(() => {
    if (!virtual && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [virtual, hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (q.isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: Math.min(total || 4, 6) }).map((_, i) => (
          <div key={i} className="h-24 rounded-md bg-muted animate-pulse" />
        ))}
      </div>
    );
  }
  if (q.isError) return <p className="text-sm text-destructive">Couldn&apos;t load this season.</p>;

  const header = (
    <p className="text-sm text-muted-foreground" data-testid="season-episode-count">
      {seasonLabel(season, yearSeasons)} · {total} episode{total === 1 ? "" : "s"}
      {episodes.length < total ? ` (showing ${episodes.length})` : ""}
    </p>
  );

  return (
    <div className="space-y-2">
      {header}
      {virtual ? (
        <div className="rounded-md border border-border/50" data-testid="episode-list-virtual">
          <List
            style={{ height: Math.min(ROW_HEIGHT * 7, ROW_HEIGHT * episodes.length), width: "100%", flexGrow: 0, maxHeight: "none", willChange: "transform" }}
            defaultHeight={Math.min(ROW_HEIGHT * 7, ROW_HEIGHT * episodes.length)}
            rowCount={episodes.length}
            rowHeight={ROW_HEIGHT}
            rowComponent={VirtualRow}
            rowProps={{ data: { episodes, onOpen: setOpen } }}
            overscanCount={4}
            onRowsRendered={({ stopIndex }) => {
              if (hasNextPage && !isFetchingNextPage && stopIndex >= episodes.length - 10) void fetchNextPage();
            }}
          />
        </div>
      ) : (
        <ul className="divide-y divide-border/50 rounded-md border border-border/50" data-testid="episode-list">
          {episodes.map((e) => (
            <li key={e.id}>
              <EpisodeRow episode={e} onOpen={setOpen} />
            </li>
          ))}
        </ul>
      )}
      <EpisodeDialog episode={open} onClose={() => setOpen(null)} />
    </div>
  );
}

// react-window 2 memoizes row components itself.
function VirtualRow({ index, style, data }: RowComponentProps<{ data: { episodes: Episode[]; onOpen: (e: Episode) => void } }>) {
  const e = data.episodes[index];
  return (
    <div style={style} className="border-b border-border/50">
      <EpisodeRow episode={e} onOpen={data.onOpen} />
    </div>
  );
}

function EpisodeThumb({ src, title, className }: { src: string | null; title: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = mediaImageSrc(src, 320);
  return (
    <div className={"relative shrink-0 overflow-hidden rounded bg-muted aspect-video " + (className ?? "")}>
      {url && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={`${title} thumbnail`} loading="lazy" decoding="async" onError={() => setFailed(true)} className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          <Tv className="w-6 h-6" />
        </div>
      )}
    </div>
  );
}

function EpisodeRow({ episode: e, onOpen }: { episode: Episode; onOpen: (e: Episode) => void }) {
  const meta = [formatDay(e.airDate), formatRuntime(e.duration), e.rating != null ? `★ ${e.rating.toFixed(1)}` : null].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      className="flex w-full gap-3 p-2 text-left hover:bg-accent/50 focus-visible:outline-none focus-visible:bg-accent/60 h-[111px]"
      data-testid="episode-row"
    >
      <EpisodeThumb src={e.thumb} title={e.title} className="w-[136px] sm:w-[168px]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-xs font-mono text-muted-foreground shrink-0">{episodeCode(e.seasonNumber, e.episodeNumber)}</span>
          <span className="font-medium text-sm truncate" title={e.title}>
            {e.title}
          </span>
        </div>
        {meta && <div className="text-xs text-muted-foreground mt-0.5">{meta}</div>}
        {e.summary && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{e.summary}</p>}
      </div>
    </button>
  );
}

function EpisodeDialog({ episode: e, onClose }: { episode: Episode | null; onClose: () => void }) {
  return (
    <Dialog open={!!e} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        {e && (
          <>
            <DialogHeader>
              <DialogTitle>
                <span className="font-mono text-muted-foreground mr-2 text-base">{episodeCode(e.seasonNumber, e.episodeNumber)}</span>
                {e.title}
              </DialogTitle>
              <DialogDescription className="flex flex-wrap gap-x-3 gap-y-1">
                {e.airDate && (
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="w-3.5 h-3.5" /> {formatDay(e.airDate)}
                  </span>
                )}
                {formatRuntime(e.duration) && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> {formatRuntime(e.duration)}
                  </span>
                )}
                {e.rating != null && (
                  <span className="inline-flex items-center gap-1">
                    <Star className="w-3.5 h-3.5" /> {e.rating.toFixed(1)}
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>
            <EpisodeThumb src={e.thumb} title={e.title} className="w-full" />
            {e.summary ? <p className="text-sm leading-relaxed whitespace-pre-line">{e.summary}</p> : <p className="text-sm text-muted-foreground">No description.</p>}
            {(e.directors.length > 0 || e.writers.length > 0) && (
              <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-sm">
                {e.directors.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">Directed by</dt>
                    <dd>{e.directors.join(", ")}</dd>
                  </>
                )}
                {e.writers.length > 0 && (
                  <>
                    <dt className="text-muted-foreground">Written by</dt>
                    <dd>{e.writers.join(", ")}</dd>
                  </>
                )}
              </dl>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
