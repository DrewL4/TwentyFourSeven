"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { orpc } from "@/utils/orpc";
import { HEAVY_QUERY_OPTIONS } from "@/utils/query-options";
import { Button } from "@/components/ui/button";
import { LibraryMediaCard, LIBRARY_MEDIA_GRID_CLASS } from "@/components/library/LibraryMediaCard";
import { formatMinutes } from "@/utils/format-duration";
import { ChevronRight } from "lucide-react";

export type LibrarySort = "title" | "year" | "added" | "rating";

export type LibraryGridFilters = {
  libraryId?: string;
  search?: string;
  collection?: string;
  genre?: string;
  sort: LibrarySort;
};

type BrowseItem = {
  id: string;
  title: string;
  year: number | null;
  poster: string | null;
  rating: number | null;
  contentRating: string | null;
  episodeCount?: number;
  duration?: number;
  library: { id: string; name: string };
};

const FULL_PAGE = 60;
const PREVIEW_PAGE = 24;

function subtitleFor(kind: "show" | "movie", item: BrowseItem): string {
  const parts: string[] = [];
  if (item.year) parts.push(String(item.year));
  if (kind === "show") parts.push(`${item.episodeCount ?? 0} ep`);
  else {
    const m = formatMinutes(item.duration);
    if (m) parts.push(m);
  }
  return parts.join(" · ") || item.library?.name || "";
}

function GridSkeleton() {
  return (
    <div className={LIBRARY_MEDIA_GRID_CLASS}>
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-md border border-border/50">
          <div className="aspect-[2/3] bg-muted animate-pulse" />
          <div className="px-2 py-1.5 space-y-1">
            <div className="h-3 bg-muted rounded animate-pulse" />
            <div className="h-2.5 bg-muted rounded w-2/3 animate-pulse" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * One poster grid (TV shows or movies), paged from the server. "full" keeps
 * loading as the end of the grid scrolls into view; "preview" shows the first
 * row or two with a "See all" link (used when both kinds share the page).
 */
export function LibraryGridSection({
  kind,
  filters,
  mode,
  onSeeAll,
  onCount,
}: {
  kind: "show" | "movie";
  filters: LibraryGridFilters;
  mode: "full" | "preview";
  onSeeAll?: () => void;
  onCount?: (kind: "show" | "movie", total: number | null, loading: boolean) => void;
}) {
  const pageSize = mode === "full" ? FULL_PAGE : PREVIEW_PAGE;
  const query = useInfiniteQuery({
    ...orpc.library.browse.infiniteOptions({
      input: (cursor: number | undefined) => ({
        kind,
        libraryId: filters.libraryId || undefined,
        search: filters.search || undefined,
        collection: filters.collection || undefined,
        genre: filters.genre || undefined,
        sort: filters.sort,
        cursor,
        limit: pageSize,
      }),
      initialPageParam: undefined as number | undefined,
      getNextPageParam: (last: { nextCursor: number | null }) => last.nextCursor ?? undefined,
    }),
    ...HEAVY_QUERY_OPTIONS,
  });

  const pages = query.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items as BrowseItem[]);
  const total = pages[0]?.total ?? null;

  useEffect(() => {
    onCount?.(kind, total, query.isLoading);
  }, [kind, total, query.isLoading, onCount]);

  // Load the next page when the end of the grid comes near (full mode only).
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (mode !== "full" || !hasNextPage) return;
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [mode, hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  const label = kind === "show" ? "TV Shows" : "Movies";
  if (query.isLoading) {
    return (
      <div>
        <div className="h-7 bg-muted rounded w-28 mb-3 animate-pulse" />
        <GridSkeleton />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="rounded-md border border-destructive/40 p-4 text-sm">
        Couldn&apos;t load {label.toLowerCase()}.{" "}
        <Button variant="link" className="px-1" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (items.length === 0) return null;

  return (
    <section aria-label={label} data-testid={`library-section-${kind}`}>
      <div className="flex items-center justify-between mb-3 gap-2">
        <h2 className="text-lg font-semibold">{label}</h2>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>
            {mode === "full" ? `Showing ${items.length} of ${total ?? items.length}` : `${total ?? items.length} total`}
          </span>
          {mode === "preview" && hasNextPage && onSeeAll && (
            <Button variant="ghost" size="sm" onClick={onSeeAll} className="h-7 px-2">
              See all <ChevronRight className="w-4 h-4" />
            </Button>
          )}
        </div>
      </div>
      <div className={LIBRARY_MEDIA_GRID_CLASS}>
        {items.map((item, index) => (
          <LibraryMediaCard
            key={item.id}
            id={item.id}
            title={item.title}
            poster={item.poster}
            type={kind}
            subtitle={subtitleFor(kind, item)}
            priority={index < 8}
          />
        ))}
      </div>
      {mode === "full" && hasNextPage && (
        <div ref={sentinel} className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}>
            {isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </section>
  );
}
