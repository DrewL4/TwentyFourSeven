"use client";

import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { runPaced } from "@/utils/paced-calls";
import { client, orpc } from "@/utils/orpc";
import type { ChannelSummary } from "@/types/channels";
import { invalidateChannelDetail, prefetchChannelLineup } from "@/utils/channel-query-helpers";
import { existingGroupTitles, nextChannelNumber } from "@/utils/channel-filters";

type CreatedChannel = Awaited<ReturnType<typeof client.channels.create>>;
type UpdatedChannel = Awaited<ReturnType<typeof client.channels.update>>;

export type UseChannelsCallbacks = {
  onCreated?: (channel: CreatedChannel) => void;
  onUpdated?: (channel: UpdatedChannel) => void;
  onDeleted?: (channelId: string) => void;
};

const listKey = () => orpc.channels.listSummary.queryOptions().queryKey;

function summaryFromChannel(data: CreatedChannel | UpdatedChannel): ChannelSummary {
  return {
    id: data.id,
    number: data.number,
    name: data.name,
    icon: data.icon ?? null,
    groupTitle: data.groupTitle ?? null,
    stealth: data.stealth ?? false,
    catchupEnabled: data.catchupEnabled ?? true,
    catchupWindowHours: data.catchupWindowHours ?? 24,
    programCount: 0,
    channelShowCount: 0,
    channelMovieCount: 0,
    currentProgram: null,
    nextProgram: null,
  };
}

/**
 * Channel list (channels.listSummary) + the channel-level mutations: create, update, delete,
 * reorder and the bulk actions of the rail's multi-select mode.
 */
export function useChannels(callbacks: UseChannelsCallbacks = {}) {
  const queryClient = useQueryClient();
  const channelsQuery = useQuery(orpc.channels.listSummary.queryOptions());
  const channels = useMemo(() => (channelsQuery.data as ChannelSummary[] | undefined) ?? [], [channelsQuery.data]);
  const existingGroups = useMemo(() => existingGroupTitles(channels), [channels]);
  const getNextChannelNumber = useCallback(() => nextChannelNumber(channels), [channels]);

  const prefetchChannel = useCallback(
    (channelId: string) => {
      void prefetchChannelLineup(queryClient, channelId);
    },
    [queryClient],
  );

  const invalidateList = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: listKey() });
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "guide" });
    void queryClient.invalidateQueries({ queryKey: orpc.guide.key() });
  }, [queryClient]);

  const createChannelMutation = useMutation(
    orpc.channels.create.mutationOptions({
      onSuccess: (data) => {
        // Put the new channel in the list right away so its panel can render,
        // then refetch to get the real data from the server.
        queryClient.setQueryData(listKey(), (old) => {
          const list = (old ?? []) as ChannelSummary[];
          if (list.some((ch) => ch.id === data.id)) return old;
          return [...list, summaryFromChannel(data)].sort((a, b) => a.number - b.number) as typeof old;
        });
        invalidateList();
        callbacks.onCreated?.(data);
        toast.success(`Channel "${data.name}" created successfully!`);
      },
      onError: () => {
        toast.error("Failed to create channel");
      },
    }),
  );

  const updateChannelMutation = useMutation(
    orpc.channels.update.mutationOptions({
      onMutate: async (variables) => {
        const channelsQueryKey = listKey();
        const lineupQueryKey = orpc.channels.getLineup.queryOptions({ input: { id: variables.id } }).queryKey;
        const selectedChannelQueryKey = orpc.channels.get.queryOptions({ input: { id: variables.id } }).queryKey;
        await queryClient.cancelQueries({ queryKey: channelsQueryKey });
        await queryClient.cancelQueries({ queryKey: lineupQueryKey });
        await queryClient.cancelQueries({ queryKey: selectedChannelQueryKey });
        const previousChannels = queryClient.getQueryData(channelsQueryKey);
        const previousLineup = queryClient.getQueryData(lineupQueryKey);
        const previousSelectedChannel = queryClient.getQueryData(selectedChannelQueryKey);
        // Optimistically update channels list, lineup and legacy detail
        queryClient.setQueryData(channelsQueryKey, (old: any) =>
          old?.map((channel: any) => (channel.id === variables.id ? { ...channel, ...variables } : channel)),
        );
        queryClient.setQueryData(lineupQueryKey, (old: any) => (old ? { ...old, ...variables } : old));
        queryClient.setQueryData(selectedChannelQueryKey, (old: any) => (old ? { ...old, ...variables } : old));
        return { previousChannels, previousLineup, previousSelectedChannel, channelsQueryKey, lineupQueryKey, selectedChannelQueryKey };
      },
      onError: (_err, _variables, context) => {
        toast.error("Failed to update channel");
        if (context?.previousChannels && context?.channelsQueryKey) {
          queryClient.setQueryData(context.channelsQueryKey, context.previousChannels);
        }
        if (context?.previousLineup && context?.lineupQueryKey) {
          queryClient.setQueryData(context.lineupQueryKey, context.previousLineup);
        }
        if (context?.previousSelectedChannel && context?.selectedChannelQueryKey) {
          queryClient.setQueryData(context.selectedChannelQueryKey, context.previousSelectedChannel);
        }
      },
      onSuccess: (data) => {
        queryClient.setQueryData(listKey(), (old) => {
          const list = (old ?? []) as ChannelSummary[];
          if (list.some((ch) => ch.id === data.id)) return old;
          return [...list, summaryFromChannel(data)].sort((a, b) => a.number - b.number) as typeof old;
        });
        invalidateList();
        void invalidateChannelDetail(queryClient, data.id);
        callbacks.onUpdated?.(data);
        toast.success(`Channel "${data.name}" updated successfully!`);
      },
    }),
  );

  const deleteChannelMutation = useMutation(
    orpc.channels.delete.mutationOptions({
      onMutate: async (variables) => {
        const queryKey = listKey();
        await queryClient.cancelQueries({ queryKey });
        const previousChannels = queryClient.getQueryData(queryKey);
        queryClient.setQueryData(queryKey, (old: any) => (old ? old.filter((channel: any) => channel.id !== variables.id) : []));
        return { previousChannels, queryKey };
      },
      onError: (_err, _variables, context) => {
        if (context?.previousChannels && context?.queryKey) {
          queryClient.setQueryData(context.queryKey, context.previousChannels);
        }
        toast.error("Failed to delete channel");
      },
      onSuccess: (data, variables) => {
        invalidateList();
        callbacks.onDeleted?.(variables.id);
        toast.success(`Channel "${data?.name ?? ""}" deleted`.replace(' ""', ""));
      },
    }),
  );

  /** One transaction on the server; the rail previews the same renumber plan. */
  const reorderChannelsMutation = useMutation(
    orpc.channels.reorder.mutationOptions({
      onSuccess: (data) => {
        invalidateList();
        toast.success(data.updated ? `Saved channel order: ${data.updated} channel${data.updated === 1 ? "" : "s"} renumbered` : "Channel order unchanged");
      },
      onError: (err) => {
        toast.error(`Failed to save channel order${err instanceof Error && err.message ? `: ${err.message}` : ""}`);
      },
    }),
  );

  /** Runs one call per channel; a failure on one channel doesn't stop the rest. */
  const runBulk = useCallback(
    async (ids: string[], label: string, run: (id: string) => Promise<unknown>) => {
      const toastId = ids.length > 3 ? toast.loading(`${label}: 0 of ${ids.length}…`) : undefined;
      let n = 0;
      const { done, failed } = await runPaced(ids, async (id) => {
        await run(id);
        n++;
        if (toastId !== undefined) toast.loading(`${label}: ${n} of ${ids.length}…`, { id: toastId });
      });
      invalidateList();
      if (failed.length === 0) toast.success(`${label}: ${ids.length} channel${ids.length === 1 ? "" : "s"}`, { id: toastId });
      else toast.error(`${label}: ${done.length} done, ${failed.length} failed`, { id: toastId });
      return { ok: done.length, failed: failed.length, done };
    },
    [invalidateList],
  );

  const bulkDelete = useCallback(
    async (ids: string[]) => {
      const out = await runBulk(ids, "Deleted", (id) => client.channels.delete({ id }));
      out.done.forEach((id) => callbacks.onDeleted?.(id));
      return out;
    },
    [runBulk, callbacks],
  );
  const bulkSetGroup = useCallback(
    (ids: string[], groupTitle: string) => runBulk(ids, groupTitle ? `Moved to "${groupTitle}"` : "Removed from group", (id) => client.channels.update({ id, groupTitle })),
    [runBulk],
  );
  const bulkSetCatchup = useCallback(
    (ids: string[], catchupEnabled: boolean) => runBulk(ids, catchupEnabled ? "Catchup on" : "Catchup off", (id) => client.channels.update({ id, catchupEnabled })),
    [runBulk],
  );

  return {
    channelsQuery,
    channels,
    existingGroups,
    getNextChannelNumber,
    prefetchChannel,
    createChannelMutation,
    updateChannelMutation,
    deleteChannelMutation,
    reorderChannelsMutation,
    bulkDelete,
    bulkSetGroup,
    bulkSetCatchup,
  };
}
