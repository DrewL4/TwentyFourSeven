"use client";

import { useQuery } from "@tanstack/react-query";
import { orpc } from "@/utils/orpc";
import { HEAVY_QUERY_OPTIONS, LIBRARY_LIST_OPTIONS } from "@/utils/query-options";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  LibraryGridSection,
  type LibraryGridFilters,
  type LibrarySort,
} from "@/components/library/LibraryGridSection";
import { LibraryActiveFilters } from "@/components/library/LibraryActiveFilters";
import {
  LibraryStatsRow,
  type CollectionSummaryItem,
  type LibrarySummaryItem,
  type ServerSummaryItem,
} from "@/components/library/LibraryStatsRow";
import type { LibraryContentView } from "@/types/library-filters";
import { Library, Plus, Video, Search, Loader2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useDebounce } from "use-debounce";

const SEARCH_MIN_LENGTH = 2;

const SORT_OPTIONS: { value: LibrarySort; label: string }[] = [
  { value: "title", label: "Title A–Z" },
  { value: "added", label: "Recently added" },
  { value: "year", label: "Newest first" },
  { value: "rating", label: "Highest rated" },
];

type LibraryServerRow = {
  id: string;
  name: string;
  type: string;
  active: boolean;
  libraries: {
    id: string;
    name: string;
    type: string;
    _count: { shows: number; movies: number };
  }[];
};

export default function LibraryPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch] = useDebounce(searchQuery, 300);
  const [selectedLibrary, setSelectedLibrary] = useState<string>("");
  const [selectedCollection, setSelectedCollection] = useState<string | null>(null);
  const [contentView, setContentView] = useState<LibraryContentView>("all");
  const [collectionsMenuOpen, setCollectionsMenuOpen] = useState(false);
  const [sort, setSort] = useState<LibrarySort>("title");
  const [genre, setGenre] = useState("");
  const [counts, setCounts] = useState<Record<"show" | "movie", { total: number | null; loading: boolean }>>({
    show: { total: null, loading: true },
    movie: { total: null, loading: true },
  });
  const contentRef = useRef<HTMLDivElement>(null);

  const isSearchMode = debouncedSearch.trim().length >= SEARCH_MIN_LENGTH;
  const collectionFilter = selectedCollection ?? undefined;

  const filterInput = {
    libraryId: selectedLibrary || undefined,
    search: isSearchMode ? debouncedSearch.trim() : undefined,
    collection: collectionFilter,
  };

  const scrollToContent = useCallback(() => {
    contentRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const statsQuery = useQuery({
    ...orpc.library.stats.queryOptions({ input: filterInput }),
    ...LIBRARY_LIST_OPTIONS,
  });

  const serversQuery = useQuery({
    ...orpc.servers.listForLibrary.queryOptions(),
    ...LIBRARY_LIST_OPTIONS,
  });

  const showShowsSection = contentView === "all" || contentView === "shows";
  const showMoviesSection = contentView === "all" || contentView === "movies";

  const gridFilters: LibraryGridFilters = useMemo(
    () => ({
      libraryId: selectedLibrary || undefined,
      search: isSearchMode ? debouncedSearch.trim() : undefined,
      collection: collectionFilter,
      genre: genre || undefined,
      sort,
    }),
    [selectedLibrary, isSearchMode, debouncedSearch, collectionFilter, genre, sort],
  );

  const showGenresQuery = useQuery({
    ...orpc.library.genres.queryOptions({ input: { kind: "show", libraryId: selectedLibrary || undefined } }),
    ...LIBRARY_LIST_OPTIONS,
    enabled: showShowsSection,
  });
  const movieGenresQuery = useQuery({
    ...orpc.library.genres.queryOptions({ input: { kind: "movie", libraryId: selectedLibrary || undefined } }),
    ...LIBRARY_LIST_OPTIONS,
    enabled: showMoviesSection,
  });
  const genreOptions = useMemo(() => {
    const merged = new Map<string, number>();
    for (const g of [...(showShowsSection ? showGenresQuery.data ?? [] : []), ...(showMoviesSection ? movieGenresQuery.data ?? [] : [])]) {
      merged.set(g.name, (merged.get(g.name) ?? 0) + g.count);
    }
    return [...merged.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [showGenresQuery.data, movieGenresQuery.data, showShowsSection, showMoviesSection]);

  const handleCount = useCallback((kind: "show" | "movie", total: number | null, loading: boolean) => {
    setCounts((prev) =>
      prev[kind].total === total && prev[kind].loading === loading ? prev : { ...prev, [kind]: { total, loading } },
    );
  }, []);

  const collectionsQuery = useQuery({
    ...orpc.library.collections.queryOptions({
      input: { limit: 200 },
    }),
    ...HEAVY_QUERY_OPTIONS,
    enabled:
      collectionsMenuOpen ||
      selectedCollection !== null ||
      (statsQuery.data?.collectionCount ?? 0) > 0,
  });

  // Paging restarts on its own: each filter combination is its own query.
  const resetPagination = useCallback(() => {}, []);

  const handleContentViewChange = useCallback(
    (view: LibraryContentView) => {
      setContentView(view);
      setSelectedCollection(null);
      resetPagination();
      scrollToContent();
    },
    [resetPagination, scrollToContent],
  );

  const handleLibrarySelect = useCallback(
    (libraryId: string) => {
      setSelectedLibrary(libraryId);
      resetPagination();
      scrollToContent();
    },
    [resetPagination, scrollToContent],
  );

  const handleCollectionSelect = useCallback(
    (collectionName: string | null) => {
      setSelectedCollection(collectionName);
      setContentView("all");
      resetPagination();
      scrollToContent();
    },
    [resetPagination, scrollToContent],
  );

  const clearAllFilters = useCallback(() => {
    setSearchQuery("");
    setSelectedLibrary("");
    setSelectedCollection(null);
    setContentView("all");
    setGenre("");
    resetPagination();
  }, [resetPagination]);

  const servers = (serversQuery.data ?? []) as LibraryServerRow[];
  const allLibraries = servers.flatMap((server) => server.libraries ?? []);

  const stats = statsQuery.data ?? {
    showCount: 0,
    movieCount: 0,
    episodeCount: 0,
    libraryCount: 0,
    serverCount: 0,
    collectionCount: 0,
  };

  const librarySummaries: LibrarySummaryItem[] = allLibraries.map((library) => ({
    id: library.id,
    name: library.name,
    type: library.type,
    showCount: library._count?.shows ?? 0,
    movieCount: library._count?.movies ?? 0,
  }));

  const serverSummaries: ServerSummaryItem[] = servers
    .filter((server) => server.type === "PLEX")
    .map((server) => ({
      name: server.name,
      type: server.type,
      active: server.active,
      libraryCount: server.libraries?.length ?? 0,
    }));

  const collectionSummaries: CollectionSummaryItem[] =
    (collectionsQuery.data as CollectionSummaryItem[] | undefined) ?? [];

  const selectedLibraryName =
    allLibraries.find((lib) => lib.id === selectedLibrary)?.name ?? "";

  const hasError = statsQuery.error || serversQuery.error;
  const sectionsLoading =
    (showShowsSection && counts.show.loading) || (showMoviesSection && counts.movie.loading);
  const nothingFound =
    !sectionsLoading &&
    (!showShowsSection || counts.show.total === 0) &&
    (!showMoviesSection || counts.movie.total === 0);
  const gridMode = contentView === "all" ? "preview" : "full";

  if (hasError) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-purple-600 rounded-lg flex items-center justify-center">
              <Library className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-[-0.03em]">Media Library</h1>
              <p className="text-muted-foreground">Browse the movies and TV shows WatchTower 24/7 can play</p>
            </div>
          </div>
        </div>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mb-4">
              <Library className="w-8 h-8 text-red-600" />
            </div>
            <h3 className="text-xl font-semibold mb-2">Error Loading Library</h3>
            <p className="text-muted-foreground text-center mb-6 max-w-md">
              There was an error loading your media library. Please check your Plex server connection and try again.
            </p>
            <Button
              onClick={() => {
                statsQuery.refetch();
                serversQuery.refetch();
              }}
            >
              Try Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-600 rounded-lg flex items-center justify-center">
            <Library className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.03em]">Media Library</h1>
            <p className="text-muted-foreground">Browse the movies and TV shows WatchTower 24/7 can play</p>
          </div>
        </div>
      </div>

      <LibraryStatsRow
        stats={stats}
        libraries={librarySummaries}
        servers={serverSummaries}
        collections={collectionSummaries}
        collectionsLoading={collectionsQuery.isLoading}
        contentView={contentView}
        activeLibraryId={selectedLibrary}
        activeCollection={selectedCollection}
        isLoading={statsQuery.isLoading}
        onContentViewChange={handleContentViewChange}
        onLibrarySelect={handleLibrarySelect}
        onCollectionSelect={handleCollectionSelect}
        onCollectionsOpenChange={setCollectionsMenuOpen}
      />

      {allLibraries.length === 0 && !serversQuery.isLoading ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Library className="w-16 h-16 text-muted-foreground mb-4" />
            <h3 className="text-xl font-semibold mb-2">No Libraries Found</h3>
            <p className="text-muted-foreground text-center mb-6 max-w-md">
              Tell WatchTower 24/7 where your videos are (your movie and TV folders, or Plex) in Settings to see them here.
            </p>
            <Button asChild>
              <a href="/settings">
                <Plus className="w-4 h-4 mr-2" />
                Add Plex Server
              </a>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <LibraryActiveFilters
            contentView={contentView}
            libraryName={selectedLibraryName}
            collectionName={selectedCollection}
            onClearContentView={() => handleContentViewChange("all")}
            onClearLibrary={() => handleLibrarySelect("")}
            onClearCollection={() => handleCollectionSelect(null)}
            onClearAll={clearAllFilters}
          />

          <div className="flex flex-col gap-3 sm:flex-row sm:gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search shows and movies..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  resetPagination();
                }}
                className="pl-10"
              />
            </div>
            <select
              value={selectedLibrary}
              onChange={(e) => {
                handleLibrarySelect(e.target.value);
              }}
              className="tfs-field h-10 min-h-11 w-full rounded-lg border px-3 text-sm sm:w-auto md:min-h-0"
              aria-label="Library"
              disabled={serversQuery.isLoading}
            >
              <option value="">All Libraries</option>
              {allLibraries.map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name} ({library.type})
                </option>
              ))}
            </select>
            <select
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="tfs-field h-10 min-h-11 w-full rounded-lg border px-3 text-sm sm:w-auto md:min-h-0"
              aria-label="Genre"
            >
              <option value="">All Genres</option>
              {genreOptions.map(([name, count]) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as LibrarySort)}
              className="tfs-field h-10 min-h-11 w-full rounded-lg border px-3 text-sm sm:w-auto md:min-h-0"
              aria-label="Sort"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>


          <div ref={contentRef} className="space-y-8 scroll-mt-4">
          {selectedCollection && (
            <p className="text-sm text-muted-foreground">
              Items in collection{" "}
              <span className="font-medium text-foreground">{selectedCollection}</span>
            </p>
          )}

          {showShowsSection && (
            <LibraryGridSection
              kind="show"
              filters={gridFilters}
              mode={gridMode}
              onSeeAll={() => handleContentViewChange("shows")}
              onCount={handleCount}
            />
          )}

          {showMoviesSection && (
            <LibraryGridSection
              kind="movie"
              filters={gridFilters}
              mode={gridMode}
              onSeeAll={() => handleContentViewChange("movies")}
              onCount={handleCount}
            />
          )}

          {stats.collectionCount > 0 && (
            <div>
              <h2 className="text-lg font-semibold mb-3">Collections</h2>
              {collectionsQuery.isLoading && collectionSummaries.length === 0 ? (
                <div className="flex items-center gap-2 text-muted-foreground py-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span className="text-sm">Loading collections…</span>
                </div>
              ) : collectionSummaries.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {collectionSummaries.map((col) => (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() => handleCollectionSelect(col.name)}
                      className="inline-flex"
                    >
                      <Badge
                        variant={selectedCollection === col.name ? "default" : "outline"}
                        className="px-3 py-1 text-sm cursor-pointer hover:bg-accent"
                      >
                        {col.name}{" "}
                        <span className="ml-1 opacity-80">({col.count})</span>
                      </Badge>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Click the collections icon above to browse collections.
                </p>
              )}
            </div>
          )}
          </div>

          {nothingFound && allLibraries.length > 0 && (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-16">
                  <Video className="w-16 h-16 text-muted-foreground mb-4" />
                  <h3 className="text-xl font-semibold mb-2">No Content Found</h3>
                  <p className="text-muted-foreground text-center mb-6 max-w-md">
                    {searchQuery || selectedLibrary || selectedCollection || genre || contentView !== "all"
                      ? "No shows or movies match your current filters. Try adjusting or clearing them."
                      : "Your video source is set up but nothing has been found yet. Check Settings for a status message."}
                  </p>
                  {(searchQuery ||
                    selectedLibrary ||
                    selectedCollection ||
                    genre ||
                    contentView !== "all") && (
                    <Button onClick={clearAllFilters}>Clear Filters</Button>
                  )}
                </CardContent>
              </Card>
            )}
        </div>
      )}
    </div>
  );
}
