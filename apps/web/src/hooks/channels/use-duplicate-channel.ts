"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { client, orpc } from "@/utils/orpc";
import type { ChannelLineup, ChannelSummary } from "@/types/channels";
import { channelLineupQueryOptions } from "@/utils/channel-query-helpers";
import { nextChannelNumber } from "@/utils/channel-filters";
import { PACE_GAP_MS, withRetry } from "@/utils/paced-calls";

const paced = async <T>(fn: () => Promise<T>) => {
  await new Promise((r) => setTimeout(r, PACE_GAP_MS));
  return withRetry(fn);
};

/**
 * Duplicate a channel with existing APIs only: create (next free number, "… (copy)"), then the
 * same shows/movies in the same order with their shuffle flags, then the automation filters and
 * programming rules. Per-show "auto-add new episodes" is not in the lineup API, so copies start
 * with it off (same as adding a show by hand).
 */
export function useDuplicateChannel(onDone?: (newChannelId: string) => void) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);

  const duplicate = useCallback(
    async (source: ChannelSummary, channels: ChannelSummary[]) => {
      setPending(true);
      const toastId = toast.loading(`Duplicating "${source.name}"…`);
      try {
        const lineup = (await queryClient.fetchQuery(channelLineupQueryOptions(source.id))) as ChannelLineup | null;
        if (!lineup) throw new Error("Channel not found");
        const created = await client.channels.create({
          number: nextChannelNumber(channels),
          name: `${source.name} (copy)`,
          icon: lineup.icon || undefined,
          groupTitle: lineup.groupTitle || undefined,
          stealth: lineup.stealth,
          catchupEnabled: lineup.catchupEnabled,
          catchupWindowHours: lineup.catchupWindowHours,
        });
        for (const cs of lineup.channelShows) {
          await paced(() => client.channels.addShow({ channelId: created.id, showId: cs.showId, order: cs.order }));
          if (cs.shuffle) await paced(() => client.channels.updateShowSettings({ channelId: created.id, showId: cs.showId, settings: { shuffle: true } }));
        }
        for (const cm of lineup.channelMovies) {
          await paced(() => client.channels.addMovie({ channelId: created.id, movieId: cm.movieId, order: cm.order }));
          if (cm.shuffle) await paced(() => client.channels.updateMovieSettings({ channelId: created.id, movieId: cm.movieId, settings: { shuffle: true } }));
        }
        await paced(() => client.channels.updateFilters({
          id: created.id,
          autoFilterEnabled: lineup.autoFilterEnabled,
          filterType: lineup.filterType || "both",
          defaultEpisodeOrder: lineup.defaultEpisodeOrder || "sequential",
          respectEpisodeOrder: lineup.respectEpisodeOrder ?? true,
          blockShuffle: lineup.blockShuffle || false,
          blockShuffleSize: lineup.blockShuffleSize || 1,
          ...(lineup.filterGenres ? { filterGenres: lineup.filterGenres } : {}),
          ...(lineup.filterActors ? { filterActors: lineup.filterActors } : {}),
          ...(lineup.filterDirectors ? { filterDirectors: lineup.filterDirectors } : {}),
          ...(lineup.filterStudios ? { filterStudios: lineup.filterStudios } : {}),
          ...(lineup.filterCollections ? { filterCollections: lineup.filterCollections } : {}),
          ...(lineup.filterYearStart != null ? { filterYearStart: lineup.filterYearStart } : {}),
          ...(lineup.filterYearEnd != null ? { filterYearEnd: lineup.filterYearEnd } : {}),
          ...(lineup.filterRating ? { filterRating: lineup.filterRating } : {}),
          ...(lineup.autoSortMethod ? { autoSortMethod: lineup.autoSortMethod } : {}),
          ...(lineup.franchiseId ? { franchiseId: lineup.franchiseId } : {}),
        }));
        await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
        toast.success(`Created "${created.name}" (channel ${created.number})`, { id: toastId });
        onDone?.(created.id);
        return created;
      } catch (err) {
        toast.error(`Couldn't duplicate "${source.name}"${err instanceof Error && err.message ? `: ${err.message}` : ""}`, { id: toastId });
        await queryClient.invalidateQueries({ queryKey: orpc.channels.listSummary.queryOptions().queryKey });
        return null;
      } finally {
        setPending(false);
      }
    },
    [queryClient, onDone],
  );

  return { duplicate, pending };
}
