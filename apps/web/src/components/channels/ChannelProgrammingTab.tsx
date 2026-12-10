"use client";

import { useState } from "react";
import { ListOrdered, Plus, RotateCcw, Rows3, Shuffle, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChannelLineupState } from "@/hooks/channels/use-channel-lineup";
import { cn } from "@/lib/utils";
import { ChannelProgrammingList } from "./ChannelProgrammingList";

interface ChannelProgrammingTabProps {
  channelId: string;
  state: ChannelLineupState;
  onAddContent: () => void;
}

/** Programming tab: the lineup (drag to reorder, per-row menu) or the TV Shows / Movies view. */
export function ChannelProgrammingTab({ channelId, state, onAddContent }: ChannelProgrammingTabProps) {
  const [view, setView] = useState<"lineup" | "grouped">("lineup");
  const {
    lineup,
    lineupItems,
    lineupReady,
    lineupQuery,
    handleLineupDragEnd,
    handleEpisodeDragEnd,
    handleRemoveShow,
    handleRemoveMovie,
    handleToggleItemShuffle,
    handleMoveToTop,
    handleShuffleAllContent,
    reorderContentMutation,
    reorderEpisodesMutation,
  } = state;

  return (
    <Card className="gap-4">
      <CardHeader className="flex-shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Video className="h-5 w-5" />
            Channel Configuration
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            {lineupItems.length > 0 && (
              <div className="tfs-glass-panel inline-flex h-8 items-center gap-0.5 rounded-[10px] p-0.5" role="radiogroup" aria-label="Lineup view">
                {([
                  { value: "lineup", label: "Play order", icon: ListOrdered },
                  { value: "grouped", label: "By type", icon: Rows3 },
                ] as const).map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={view === value}
                    onClick={() => setView(value)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium transition-colors touch-manipulation",
                      view === value ? "bg-primary text-white shadow-sm" : "text-muted-foreground hover:bg-muted/70",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="outline" size="sm" onClick={handleShuffleAllContent} disabled={lineupItems.length === 0} className="touch-manipulation">
                  <Shuffle className="h-4 w-4" />
                  <span>Shuffle All</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <p>Randomly reorder every show and movie</p>
              </TooltipContent>
            </Tooltip>
            <Button size="sm" onClick={onAddContent} className="touch-manipulation">
              <Plus className="h-4 w-4" />
              <span>Add Content</span>
            </Button>
          </div>
        </div>
        {view === "grouped" && lineupItems.length > 0 && (
          <p className="text-xs text-muted-foreground">Grouped by type. Switch to Play order to drag items.</p>
        )}
      </CardHeader>
      <CardContent>
        {lineupQuery.isFetching && !lineupReady && (
          <div className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
            <RotateCcw className="h-4 w-4 animate-spin" />
            Loading channel…
          </div>
        )}
        {lineupQuery.error && !lineupReady ? (
          <div className="py-8 text-center">
            <p className="mb-3 text-sm text-destructive">Couldn&apos;t load this channel&apos;s lineup.</p>
            <Button variant="outline" size="sm" onClick={() => lineupQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : !lineupReady && lineupQuery.isLoading ? (
          <div className="space-y-3" aria-busy="true">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-[74px] rounded-lg" />
            ))}
          </div>
        ) : lineupReady && lineupItems.length === 0 ? (
          <div className="py-8 text-center sm:py-12">
            <Video className="mx-auto mb-4 h-12 w-12 text-muted-foreground sm:h-16 sm:w-16" />
            <h3 className="mb-2 text-lg font-semibold sm:text-xl">No content in channel</h3>
            <p className="mb-4 text-sm text-muted-foreground sm:text-base">
              Add TV shows and movies to your channel configuration. Programs will be auto-generated for the guide.
            </p>
            <div className="flex items-center justify-center gap-2">
              <Button onClick={onAddContent} className="touch-manipulation">
                <Plus className="mr-2 h-4 w-4" />
                Add Content
              </Button>
            </div>
          </div>
        ) : lineupReady && lineup ? (
          <ChannelProgrammingList
            channelId={channelId}
            lineup={lineup}
            view={view}
            onLineupDragEnd={handleLineupDragEnd}
            onEpisodeDragEnd={handleEpisodeDragEnd}
            onRemoveShow={handleRemoveShow}
            onRemoveMovie={handleRemoveMovie}
            onToggleShuffle={handleToggleItemShuffle}
            onMoveToTop={handleMoveToTop}
            isReorderPending={reorderContentMutation.isPending || reorderEpisodesMutation.isPending}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}
