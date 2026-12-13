"use client";

import { mediaImageSrc } from "@/utils/media-image";
import { useEffect, useMemo, useState, type HTMLAttributes, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { DragDropContext, Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { List, type RowComponentProps } from "react-window";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronRight,
  Film,
  MoreVertical,
  Move,
  Shuffle,
  Trash2,
  Video,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChannelLineup, ChannelShowEpisode } from "@/types/channels";
import {
  buildLineupItems,
  formatDuration,
  type LineupItem,
} from "@/utils/channel-lineup";
import { channelShowEpisodesQueryOptions } from "@/utils/channel-query-helpers";

const EPISODE_ROW_HEIGHT = 52;
const EPISODE_VIRTUALIZE_THRESHOLD = 40;

interface ChannelProgrammingListProps {
  channelId: string;
  lineup: ChannelLineup;
  onLineupDragEnd: (items: LineupItem[]) => void;
  onEpisodeDragEnd: (showId: string, episodes: ChannelShowEpisode[]) => void;
  onRemoveShow: (showId: string) => void;
  onRemoveMovie: (movieId: string) => void;
  onToggleShuffle?: (item: LineupItem) => void;
  onMoveToTop?: (item: LineupItem) => void;
  isReorderPending?: boolean;
  /** "lineup": play order, drag to reorder. "grouped": TV Shows / Movies sections with sticky headers. */
  view?: "lineup" | "grouped";
}

function EpisodeRows({
  episodes,
  showId,
  channelId,
  onEpisodeDragEnd,
}: {
  episodes: ChannelShowEpisode[];
  showId: string;
  channelId: string;
  onEpisodeDragEnd: (showId: string, episodes: ChannelShowEpisode[]) => void;
}) {
  const onDragEnd = (result: DropResult) => {
    if (!result.destination) return;
    const sourceIndex = result.source.index;
    const destIndex = result.destination.index;
    if (sourceIndex === destIndex) return;

    const reordered = Array.from(episodes);
    const [removed] = reordered.splice(sourceIndex, 1);
    reordered.splice(destIndex, 0, removed);
    onEpisodeDragEnd(showId, reordered);
  };

  const renderEpisodeRow = (episode: ChannelShowEpisode, index: number) => (
    <div className="flex items-center gap-2 py-2 px-3 bg-muted/30 rounded border text-sm">
      <Move className="w-3 h-3 text-muted-foreground flex-shrink-0" />
      <Badge variant="outline" className="text-xs flex-shrink-0">
        S{episode.seasonNumber}E{episode.episodeNumber}
      </Badge>
      <span className="truncate flex-1">{episode.title}</span>
      <span className="text-xs text-muted-foreground flex-shrink-0">
        {formatDuration(episode.duration)}
      </span>
    </div>
  );

  if (episodes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground py-2 px-3">No episodes found.</p>
    );
  }

  if (episodes.length > EPISODE_VIRTUALIZE_THRESHOLD) {
    return (
      <List
        style={{ height: Math.min(320, episodes.length * EPISODE_ROW_HEIGHT), width: "100%", flexGrow: 0, maxHeight: "none", willChange: "transform" }}
        defaultHeight={Math.min(320, episodes.length * EPISODE_ROW_HEIGHT)}
        rowCount={episodes.length}
        rowHeight={EPISODE_ROW_HEIGHT}
        rowComponent={EpisodeVirtualRow}
        rowProps={{ episodes, renderRow: renderEpisodeRow }}
        className="border rounded"
      />
    );
  }

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <Droppable droppableId={`episodes-${showId}`}>
        {(provided) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className="space-y-1 max-h-80 overflow-y-auto"
          >
            {episodes.map((episode, index) => (
              <Draggable
                key={episode.id}
                draggableId={`${channelId}-${showId}-${episode.id}`}
                index={index}
              >
                {(dragProvided) => (
                  <div
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    {...dragProvided.dragHandleProps}
                  >
                    {renderEpisodeRow(episode, index)}
                  </div>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </DragDropContext>
  );
}

function ExpandedShowEpisodes({
  channelId,
  showId,
  onEpisodeDragEnd,
}: {
  channelId: string;
  showId: string;
  onEpisodeDragEnd: (showId: string, episodes: ChannelShowEpisode[]) => void;
}) {
  const episodesQuery = useQuery({
    ...channelShowEpisodesQueryOptions(channelId, showId),
  });

  if (episodesQuery.isLoading) {
    return (
      <div className="py-3 px-3 space-y-2">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="h-10 bg-muted animate-pulse rounded" />
        ))}
      </div>
    );
  }

  if (episodesQuery.error) {
    return (
      <p className="text-sm text-destructive py-2 px-3">Failed to load episodes.</p>
    );
  }

  return (
    <EpisodeRows
      episodes={episodesQuery.data ?? []}
      showId={showId}
      channelId={channelId}
      onEpisodeDragEnd={onEpisodeDragEnd}
    />
  );
}

export function ChannelProgrammingList({
  channelId,
  lineup,
  onLineupDragEnd,
  onEpisodeDragEnd,
  onRemoveShow,
  onRemoveMovie,
  onToggleShuffle,
  onMoveToTop,
  isReorderPending = false,
  view = "lineup",
}: ChannelProgrammingListProps) {
  const [expandedShowId, setExpandedShowId] = useState<string | null>(null);
  const lineupItems = useMemo(() => buildLineupItems(lineup), [lineup]);

  useEffect(() => {
    setExpandedShowId(null);
  }, [channelId]);

  const onDragEnd = (result: DropResult) => {
    if (!result.destination || isReorderPending) return;
    const sourceIndex = result.source.index;
    const destIndex = result.destination.index;
    if (sourceIndex === destIndex) return;

    const reordered = Array.from(lineupItems);
    const [removed] = reordered.splice(sourceIndex, 1);
    reordered.splice(destIndex, 0, removed);
    onLineupDragEnd(reordered);
  };

  const toggleShow = (showId: string) => {
    setExpandedShowId((prev) => (prev === showId ? null : showId));
  };

  if (lineupItems.length === 0) {
    return null;
  }

  const remove = (item: LineupItem) =>
    item.type === "show" ? onRemoveShow(item.showId) : onRemoveMovie(item.movieId);

  const renderRow = (
    item: LineupItem,
    position: number,
    handleProps?: HTMLAttributes<HTMLDivElement> | null,
  ) => (
    <>
      <div className="flex items-center gap-2 p-3">
        {handleProps !== undefined ? (
          <div
            {...(handleProps ?? {})}
            className="cursor-grab active:cursor-grabbing touch-manipulation"
            title="Drag to reorder"
          >
            <Move className="w-4 h-4 text-muted-foreground" />
          </div>
        ) : null}

        <Badge variant="outline" className="text-xs flex-shrink-0 tabular-nums" title="Play order">
          {position}
        </Badge>

        {item.type === "show" ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 flex-shrink-0"
            onClick={() => toggleShow(item.showId)}
            aria-expanded={expandedShowId === item.showId}
            aria-label={`Episodes of ${item.title}`}
          >
            {expandedShowId === item.showId ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </Button>
        ) : (
          <div className="w-8 flex-shrink-0 flex justify-center">
            <Film className="w-4 h-4 text-accent-text" />
          </div>
        )}

        <img
          src={mediaImageSrc(item.poster) || "/placeholder.svg"}
          alt=""
          loading="lazy"
          className="hidden min-[400px]:block w-10 h-14 object-cover rounded border flex-shrink-0"
        />

        <div className="flex-1 min-w-0">
          <h4 className="font-medium text-sm line-clamp-2 break-words sm:line-clamp-1" title={item.title}>{item.title}</h4>
          <div className="flex items-center gap-2 mt-1 flex-wrap">
            {item.type === "show" ? (
              <Badge variant="secondary" className="text-xs whitespace-nowrap">
                <Video className="w-3 h-3 mr-1" />
                {item.episodeCount} episodes
              </Badge>
            ) : (
              <>
                <Badge variant="secondary" className="text-xs">
                  {item.year ?? "Movie"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {formatDuration(item.duration)}
                </span>
              </>
            )}
            {item.shuffle && (
              <Badge variant="outline" className="text-xs">
                <Shuffle className="w-3 h-3 mr-1" />
                Shuffle
              </Badge>
            )}
          </div>
        </div>

        <Button
          variant="ghost"
          size="sm"
          className="hidden sm:inline-flex h-8 w-8 p-0 text-destructive flex-shrink-0"
          onClick={() => remove(item)}
          aria-label={`Remove ${item.title}`}
        >
          <Trash2 className="w-4 h-4" />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-8 w-8 p-0 flex-shrink-0" aria-label={`More for ${item.title}`}>
              <MoreVertical className="w-4 h-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onMoveToTop?.(item)} disabled={!onMoveToTop || position === 1 || isReorderPending}>
              <ArrowUpToLine className="w-4 h-4" />
              Move to top
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onToggleShuffle?.(item)} disabled={!onToggleShuffle}>
              <Shuffle className="w-4 h-4" />
              {item.shuffle ? "Turn shuffle off" : "Turn shuffle on"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => remove(item)}>
              <Trash2 className="w-4 h-4" />
              Remove from channel
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {item.type === "show" && expandedShowId === item.showId && (
        <div className="border-t px-3 pb-3 pt-2">
          <ExpandedShowEpisodes
            channelId={channelId}
            showId={item.showId}
            onEpisodeDragEnd={onEpisodeDragEnd}
          />
        </div>
      )}
    </>
  );

  if (view === "grouped") {
    const positions = new Map(lineupItems.map((item, i) => [item.id, i + 1]));
    const sections = [
      { key: "shows", label: "TV Shows", icon: Video, items: lineupItems.filter((i) => i.type === "show") },
      { key: "movies", label: "Movies", icon: Film, items: lineupItems.filter((i) => i.type === "movie") },
    ].filter((sec) => sec.items.length > 0);
    return (
      <div className="space-y-4">
        {sections.map(({ key, label, icon: Icon, items }) => (
          <section key={key} aria-label={label}>
            <h3 className="sticky top-0 z-10 -mx-1 mb-2 flex items-center gap-2 rounded-lg bg-background/85 px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground backdrop-blur">
              <Icon className="h-3.5 w-3.5" />
              {label}
              <span className="ml-auto tabular-nums">{items.length}</span>
            </h3>
            <div className="space-y-2">
              {items.map((item) => (
                <div key={item.id} className="bg-background border rounded-lg overflow-hidden">
                  {renderRow(item, positions.get(item.id) ?? 0)}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <Droppable droppableId={`lineup-${channelId}`}>
        {(provided) => (
          <div
            ref={provided.innerRef}
            {...provided.droppableProps}
            className="space-y-2"
          >
            {lineupItems.map((item, index) => (
              <Draggable
                key={item.id}
                draggableId={item.id}
                index={index}
                isDragDisabled={isReorderPending}
              >
                {(dragProvided, snapshot) => (
                  <div
                    ref={dragProvided.innerRef}
                    {...dragProvided.draggableProps}
                    className={`bg-background border rounded-lg overflow-hidden transition-shadow ${
                      snapshot.isDragging ? "shadow-lg ring-2 ring-primary/20" : ""
                    }`}
                  >
                    {renderRow(item, index + 1, dragProvided.dragHandleProps)}
                  </div>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </DragDropContext>
  );
}

function EpisodeVirtualRow({
  index,
  style,
  episodes,
  renderRow,
}: RowComponentProps<{ episodes: ChannelShowEpisode[]; renderRow: (episode: ChannelShowEpisode, index: number) => ReactNode }>) {
  return (
    <div style={style} className="px-1">
      {renderRow(episodes[index], index)}
    </div>
  );
}
