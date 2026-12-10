"use client";

import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { ChannelLineupState } from "@/hooks/channels/use-channel-lineup";

/**
 * Rules tab: the old right-rail "Programming Rules" card, the franchise order preview
 * (link & auto-add / sort only / cancel) and the current auto-sort.
 */
export function ChannelRulesPanel({ state }: { state: ChannelLineupState }) {
  const {
    lineup,
    lineupItems,
    defaultEpisodeOrder,
    respectEpisodeOrder,
    blockShuffle,
    handleEpisodeOrderChange,
    handleRespectEpisodeOrderChange,
    handleBlockShuffleChange,
    updateChannelSettingsMutation,
    franchisesQuery,
    franchisePreviewSlug,
    setFranchisePreviewSlug,
    franchisePreviewQuery,
    handleSmartShuffle,
    applyFranchiseSort,
    linkFranchiseToChannel,
    sortByFranchiseMutation,
    linkFranchiseMutation,
    getAutoSortDisplayName,
  } = state;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="text-base">Programming Rules</CardTitle>
          <CardDescription>How episodes are picked when the schedule is generated.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label className="flex items-center gap-1.5 text-xs">
              Default Episode Order
              {updateChannelSettingsMutation.isPending && <RotateCcw className="h-3 w-3 animate-spin" />}
            </Label>
            <Select value={defaultEpisodeOrder} onValueChange={handleEpisodeOrderChange} disabled={updateChannelSettingsMutation.isPending}>
              <SelectTrigger className="h-9 touch-manipulation text-sm" aria-label="Default Episode Order">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sequential">Sequential</SelectItem>
                <SelectItem value="random">Random</SelectItem>
                <SelectItem value="shuffle">Shuffle</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="respect-order" className="text-sm">Respect Episode Order</Label>
            <Switch
              id="respect-order"
              checked={respectEpisodeOrder}
              onCheckedChange={handleRespectEpisodeOrderChange}
              disabled={updateChannelSettingsMutation.isPending}
              className="touch-manipulation"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="block-shuffle" className="text-sm">Block Shuffle</Label>
            <Switch
              id="block-shuffle"
              checked={blockShuffle}
              onCheckedChange={handleBlockShuffleChange}
              disabled={updateChannelSettingsMutation.isPending}
              className="touch-manipulation"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle className="text-base">Order &amp; Franchise</CardTitle>
          <CardDescription>
            {lineup?.autoSortMethod
              ? <>New content follows <span className="font-medium text-foreground">{getAutoSortDisplayName(lineup.autoSortMethod) ?? lineup.autoSortMethod}</span>.</>
              : "No auto-sort: new content goes to the end."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {lineup?.autoSortMethod && (
            <Button variant="outline" size="sm" onClick={() => handleSmartShuffle("clear-auto-sort")}>
              <X className="h-4 w-4" />
              Clear Auto-Sort
            </Button>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">Franchise order</Label>
            {franchisesQuery.isSuccess && (franchisesQuery.data?.length ?? 0) === 0 ? (
              <p className="text-xs text-muted-foreground">None yet. Add one in Settings, then pick it here.</p>
            ) : (
              <Select
                value={franchisePreviewSlug ?? ""}
                onValueChange={(slug) => handleSmartShuffle(`franchise-sort:${slug}`)}
                disabled={lineupItems.length === 0}
              >
                <SelectTrigger className="h-9 text-sm" aria-label="Franchise order">
                  <SelectValue placeholder="Preview a franchise order…" />
                </SelectTrigger>
                <SelectContent>
                  {franchisesQuery.data?.map((f) => (
                    <SelectItem key={f.id} value={f.slug}>
                      {f.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {(sortByFranchiseMutation.isPending || linkFranchiseMutation.isPending) && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <RotateCcw className="h-3 w-3 animate-spin" />
              <span>Saving...</span>
            </div>
          )}
          {franchisePreviewSlug && franchisePreviewQuery.isLoading && (
            <p className="text-xs text-muted-foreground">Loading preview…</p>
          )}
          {franchisePreviewSlug && franchisePreviewQuery.data && (
            <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3" data-testid="franchise-preview">
              <p className="text-xs font-medium">Preview: {franchisePreviewQuery.data.franchise?.name ?? franchisePreviewSlug}</p>
              <p className="text-xs text-muted-foreground">
                {franchisePreviewQuery.data.matched.length} matched · {franchisePreviewQuery.data.unmatched.length} unmatched (movies stay at end). TV shows keep alphabetical order after movies.
              </p>
              {franchisePreviewQuery.data.unmatched.length > 0 && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Unmatched:{" "}
                  {franchisePreviewQuery.data.unmatched
                    .filter((u) => u.type === "movie")
                    .map((u) => u.title)
                    .slice(0, 5)
                    .join(", ")}
                  {franchisePreviewQuery.data.unmatched.length > 5 ? "…" : ""}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="h-7 text-xs" onClick={linkFranchiseToChannel} disabled={linkFranchiseMutation.isPending}>
                  Link franchise &amp; auto-add
                </Button>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={applyFranchiseSort} disabled={sortByFranchiseMutation.isPending}>
                  Sort only
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setFranchisePreviewSlug(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
