"use client";

import { CalendarDays, ChevronDown, Film, RotateCcw, Shuffle, SortAsc, SortDesc, Timer, Video, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChannelLineupState } from "@/hooks/channels/use-channel-lineup";

const SMART_SHUFFLE = [
  { value: "shuffle-by-year", label: "Shuffle by Year", icon: CalendarDays },
  { value: "shuffle-by-type", label: "Shuffle by Type", icon: Video },
  { value: "shuffle-by-show", label: "Shuffle by Show", icon: Film },
  { value: "shuffle-by-duration", label: "Shuffle by Duration", icon: Timer },
] as const;

const SORTS = [
  { value: "sort-title-asc", label: "Title A → Z", icon: SortAsc },
  { value: "sort-title-desc", label: "Title Z → A", icon: SortDesc },
  { value: "sort-episode-title-asc", label: "Episode Title A → Z", icon: SortAsc },
  { value: "sort-episode-title-desc", label: "Episode Title Z → A", icon: SortDesc },
  { value: "sort-season-episode", label: "Season & Episode Order", icon: Video },
  { value: "sort-year-newest", label: "Newest First", icon: CalendarDays },
  { value: "sort-year-oldest", label: "Oldest First", icon: CalendarDays },
  { value: "sort-duration-longest", label: "Longest First", icon: Timer },
  { value: "sort-duration-shortest", label: "Shortest First", icon: Timer },
] as const;

interface ChannelActionsMenuProps {
  state: ChannelLineupState;
  /** Picking a franchise opens its preview in the Rules tab. */
  onFranchisePicked?: () => void;
  className?: string;
}

/**
 * "Arrange" menu: the old Quick Actions select (regenerate, quick shuffle, clear auto-sort,
 * smart shuffle, sort, franchise order, reverse) plus Shuffle All.
 */
export function ChannelActionsMenu({ state, onFranchisePicked, className }: ChannelActionsMenuProps) {
  const {
    lineup,
    lineupItems,
    franchisesQuery,
    regenerateScheduleMutation,
    reorderContentMutation,
    sortByFranchiseMutation,
    linkFranchiseMutation,
    handleRegenerateSchedule,
    handleSmartShuffle,
    handleShuffleAllContent,
    getAutoSortDisplayName,
  } = state;
  const empty = lineupItems.length === 0;
  const busy = regenerateScheduleMutation.isPending || reorderContentMutation.isPending;
  const saving = reorderContentMutation.isPending || sortByFranchiseMutation.isPending || linkFranchiseMutation.isPending;
  const label = regenerateScheduleMutation.isPending ? "Regenerating..." : reorderContentMutation.isPending ? "Shuffling..." : "Arrange";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className={className} disabled={busy} aria-label="Arrange and quick actions">
          {saving ? <RotateCcw className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
          <span>{label}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70vh] w-64 overflow-y-auto">
        <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Quick Actions</DropdownMenuLabel>
        <DropdownMenuItem onSelect={handleRegenerateSchedule} disabled={regenerateScheduleMutation.isPending}>
          <RotateCcw className="h-4 w-4" />
          Regenerate Schedule
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => handleSmartShuffle("shuffle-all")} disabled={empty}>
          <Shuffle className="h-4 w-4" />
          Quick Shuffle
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={handleShuffleAllContent} disabled={empty}>
          <Shuffle className="h-4 w-4" />
          Shuffle All…
        </DropdownMenuItem>

        {lineup?.autoSortMethod && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Current Auto-Sort</DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => handleSmartShuffle("clear-auto-sort")}>
              <X className="h-4 w-4" />
              <span className="truncate">Clear Auto-Sort ({getAutoSortDisplayName(lineup.autoSortMethod)})</span>
            </DropdownMenuItem>
          </>
        )}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Smart Shuffle</DropdownMenuLabel>
        {SMART_SHUFFLE.map(({ value, label: text, icon: Icon }) => (
          <DropdownMenuItem key={value} onSelect={() => handleSmartShuffle(value)} disabled={empty}>
            <Icon className="h-4 w-4" />
            {text}
          </DropdownMenuItem>
        ))}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Sort</DropdownMenuLabel>
        {SORTS.map(({ value, label: text, icon: Icon }) => (
          <DropdownMenuItem key={value} onSelect={() => handleSmartShuffle(value)} disabled={empty}>
            <Icon className="h-4 w-4" />
            {text}
          </DropdownMenuItem>
        ))}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Franchises</DropdownMenuLabel>
        {franchisesQuery.isSuccess && (franchisesQuery.data?.length ?? 0) === 0 && (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">None yet. Add one in Settings, then pick it here.</div>
        )}
        {franchisesQuery.data?.map((franchise) => (
          <DropdownMenuItem
            key={franchise.id}
            disabled={empty}
            onSelect={() => {
              handleSmartShuffle(`franchise-sort:${franchise.slug}`);
              onFranchisePicked?.();
            }}
          >
            <Film className="h-4 w-4" />
            <span className="truncate">{franchise.name}</span>
          </DropdownMenuItem>
        ))}

        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.06em] text-muted-foreground">Utility</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => handleSmartShuffle("reverse")} disabled={empty}>
          <RotateCcw className="h-4 w-4" />
          Reverse Order
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
