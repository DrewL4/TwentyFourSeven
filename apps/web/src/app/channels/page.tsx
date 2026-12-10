"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Plus, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ChannelSummary } from "@/types/channels";
import { DESKTOP_QUERY, useChannelSelectionUrl, useMediaQuery } from "@/hooks/channels/use-channel-selection";
import { useChannels } from "@/hooks/channels/use-channels";
import { useChannelLineup } from "@/hooks/channels/use-channel-lineup";
import { useDuplicateChannel } from "@/hooks/channels/use-duplicate-channel";
import { isTypingTarget, neighborIds } from "@/utils/channel-filters";
import { ChannelListRail, type ChannelListRailHandle } from "@/components/channels/ChannelListRail";
import { ChannelWorkspace, type ChannelTab } from "@/components/channels/ChannelWorkspace";
import { ChannelFormSheet, type ChannelFormValues, type EditChannelFormValues } from "@/components/channels/ChannelFormSheet";
import { AddContentSheet } from "@/components/channels/AddContentSheet";
import { ConfirmDialog } from "@/components/channels/ConfirmDialog";
import { M3U_PATH } from "@/components/channels/ChannelDetailHeader";
import { cn } from "@/lib/utils";

const RAIL_WIDTH_KEY = "tfs.channels.railWidth";
const RAIL_MIN = 280;
const RAIL_MAX = 420;
const EMPTY_FORM: ChannelFormValues = { number: 1, name: "", icon: "", groupTitle: "", catchupEnabled: true, catchupWindowHours: 24 };

/** Desktop rail width: 280–420px, dragged with the handle, remembered in localStorage. */
function useRailWidth() {
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const saved = Number(window.localStorage.getItem(RAIL_WIDTH_KEY));
    if (saved >= RAIL_MIN && saved <= RAIL_MAX) setWidth(saved);
  }, []);
  const set = useCallback((w: number) => {
    const clamped = Math.round(Math.min(RAIL_MAX, Math.max(RAIL_MIN, w)));
    setWidth(clamped);
    try {
      window.localStorage.setItem(RAIL_WIDTH_KEY, String(clamped));
    } catch {
      /* ignore */
    }
  }, []);
  return [width, set] as const;
}

function ChannelsPageContent() {
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const { channelIdFromUrl, updateChannelInUrl, openChannel, closeChannel } = useChannelSelectionUrl();
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(channelIdFromUrl);
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [newChannel, setNewChannel] = useState<ChannelFormValues>(EMPTY_FORM);
  const [editChannel, setEditChannel] = useState<EditChannelFormValues>({ ...EMPTY_FORM, id: "" });
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [tab, setTab] = useState<ChannelTab>("programming");
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const [railMode, setRailMode] = useState<"browse" | "select" | "reorder">("browse");
  const [railWidth, setRailWidth] = useRailWidth();
  const railRef = useRef<ChannelListRailHandle>(null);

  const select = useCallback(
    (id: string, how: "replace" | "push" = "replace") => {
      setSelectedChannelId(id);
      if (how === "push") openChannel(id);
      else updateChannelInUrl(id);
    },
    [openChannel, updateChannelInUrl],
  );

  const ch = useChannels({
    onCreated: (data) => {
      setNewChannel({ ...EMPTY_FORM, number: data.number + 1 });
      setFormMode(null);
      select(data.id, isDesktop ? "replace" : "push");
    },
    onUpdated: () => setFormMode(null),
    onDeleted: (id) => {
      if (id === selectedChannelId) {
        setSelectedChannelId(null);
        closeChannel();
      }
    },
  });
  const { channels, channelsQuery } = ch;
  const state = useChannelLineup(selectedChannelId);
  const { duplicate, pending: duplicating } = useDuplicateChannel((id) => select(id, isDesktop ? "replace" : "push"));

  // URL → selection. Phones: no ?channelId means the list screen. Desktop: fall back to the
  // first channel so the workspace is never empty.
  const appliedUrlChannelRef = useRef<string | null>(null);
  useEffect(() => {
    if (!channelsQuery.data) return;
    if (channelIdFromUrl) {
      if (channelIdFromUrl !== appliedUrlChannelRef.current && channels.some((c) => c.id === channelIdFromUrl)) {
        appliedUrlChannelRef.current = channelIdFromUrl;
        setSelectedChannelId(channelIdFromUrl);
      }
      return;
    }
    appliedUrlChannelRef.current = null;
    if (!isDesktop) {
      setSelectedChannelId(null);
    } else if (!selectedChannelId && channels.length > 0) {
      select(channels[0].id);
    }
  }, [channelsQuery.data, channels, channelIdFromUrl, isDesktop, selectedChannelId, select]);

  const selectedSummary = useMemo(() => channels.find((c) => c.id === selectedChannelId), [channels, selectedChannelId]);
  const { prevId, nextId } = neighborIds(visibleIds.length ? visibleIds : channels.map((c) => c.id), selectedChannelId);
  const byId = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);

  const openCreate = useCallback(() => {
    setNewChannel((prev) => ({ ...prev, number: ch.getNextChannelNumber() }));
    setFormMode("create");
  }, [ch]);
  const openEdit = useCallback((channel: ChannelSummary) => {
    setEditChannel({
      id: channel.id,
      number: channel.number,
      name: channel.name,
      icon: channel.icon || "",
      groupTitle: channel.groupTitle || "",
      catchupEnabled: channel.catchupEnabled ?? true,
      catchupWindowHours: channel.catchupWindowHours ?? 24,
    });
    setFormMode("edit");
  }, []);

  const handleCreateChannel = () => {
    if (!newChannel.name) return;
    ch.createChannelMutation.mutate({
      number: newChannel.number,
      name: newChannel.name,
      icon: newChannel.icon || undefined,
      groupTitle: newChannel.groupTitle || undefined,
      catchupEnabled: newChannel.catchupEnabled,
      catchupWindowHours: newChannel.catchupWindowHours,
    });
  };
  const handleUpdateChannel = () => {
    if (!editChannel.name || !editChannel.id) return;
    ch.updateChannelMutation.mutate({
      id: editChannel.id,
      number: editChannel.number,
      name: editChannel.name,
      icon: editChannel.icon || undefined,
      groupTitle: editChannel.groupTitle || undefined,
      catchupEnabled: editChannel.catchupEnabled,
      catchupWindowHours: editChannel.catchupWindowHours,
    });
  };

  // Desktop shortcuts: "/" search, "n" new channel, "r" regenerate. Ignored while typing or in a dialog.
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target)) return;
      if (formMode || showAddDialog || confirmDeleteOpen || document.querySelector("[role=dialog]")) return;
      if (e.key === "/") {
        e.preventDefault();
        railRef.current?.focusSearch();
      } else if (e.key === "n") {
        e.preventDefault();
        openCreate();
      } else if (e.key === "r" && selectedChannelId) {
        e.preventDefault();
        state.handleRegenerateSchedule();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDesktop, formMode, showAddDialog, confirmDeleteOpen, selectedChannelId, openCreate, state]);

  const showDetailOnPhone = !isDesktop && !!selectedChannelId && !!channelIdFromUrl;

  const rail = (
    <ChannelListRail
      ref={railRef}
      channels={channels}
      selectedChannelId={selectedChannelId}
      isLoading={channelsQuery.isLoading}
      error={channelsQuery.error ?? null}
      existingGroups={ch.existingGroups}
      onSelect={(id) => select(id, isDesktop ? "replace" : "push")}
      onEdit={openEdit}
      onAddChannel={openCreate}
      onPrefetch={ch.prefetchChannel}
      onVisibleIdsChange={setVisibleIds}
      onReorder={(orderedIds) => ch.reorderChannelsMutation.mutateAsync({ orderedIds })}
      reorderPending={ch.reorderChannelsMutation.isPending}
      onBulkDelete={ch.bulkDelete}
      onBulkSetGroup={ch.bulkSetGroup}
      onBulkSetCatchup={ch.bulkSetCatchup}
      onModeChange={setRailMode}
      className="h-full"
    />
  );

  const workspace = !selectedChannelId ? (
    <Card>
      <CardContent className="p-8 text-center sm:p-12">
        <Radio className="mx-auto mb-4 h-12 w-12 text-muted-foreground sm:h-16 sm:w-16" />
        <h3 className="mb-2 text-lg font-semibold sm:text-xl">Select a channel</h3>
        <p className="text-sm text-muted-foreground sm:text-base">Choose a channel from the list to view and manage its programming</p>
      </CardContent>
    </Card>
  ) : channelsQuery.isLoading && !selectedSummary ? (
    <div className="space-y-4" aria-busy="true">
      <Skeleton className="h-40 rounded-2xl" />
      <Skeleton className="h-10 rounded-[14px]" />
      <Skeleton className="h-80 rounded-2xl" />
    </div>
  ) : !selectedSummary ? (
    <Card>
      <CardContent className="p-8 text-center sm:p-12">
        <h3 className="mb-2 text-lg font-semibold sm:text-xl">Channel not found</h3>
        <Button
          onClick={() => {
            setSelectedChannelId(null);
            closeChannel();
          }}
        >
          Back to Channels
        </Button>
      </CardContent>
    </Card>
  ) : (
    <ChannelWorkspace
      channel={selectedSummary}
      state={state}
      tab={tab}
      onTabChange={setTab}
      mobile={!isDesktop}
      onBack={() => {
        setSelectedChannelId(null);
        closeChannel();
      }}
      prevChannel={prevId ? byId.get(prevId) ?? null : null}
      nextChannel={nextId ? byId.get(nextId) ?? null : null}
      onNavigate={(id) => select(id, "replace")}
      onAddContent={() => setShowAddDialog(true)}
      onEdit={() => openEdit(selectedSummary)}
      onDuplicate={() => duplicate(selectedSummary, channels)}
      duplicating={duplicating}
      onDelete={() => setConfirmDeleteOpen(true)}
      deleting={ch.deleteChannelMutation.isPending}
    />
  );

  return (
    <TooltipProvider delayDuration={300}>
      <div className="mx-auto flex max-w-[1600px] flex-col md:h-[calc(100svh-5.5rem)] lg:h-[calc(100svh-4rem)]">
        {!showDetailOnPhone && (
          <div className="mb-4 flex shrink-0 items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-[-0.03em]">
                <Radio className="h-6 w-6 text-green-600 sm:h-7 sm:w-7" />
                TV Channels
              </h1>
              <p className="mt-1 hidden text-sm text-muted-foreground sm:block">Manage your live TV channels and their programming</p>
            </div>
            <Button variant="outline" size="sm" asChild>
              <a href={M3U_PATH} download="twentyfourseven.m3u">
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export M3U</span>
              </a>
            </Button>
          </div>
        )}

        {isDesktop ? (
          <div className="flex min-h-0 flex-1 gap-0">
            <aside className="tfs-glass-panel relative min-h-0 shrink-0 overflow-hidden rounded-2xl" style={{ width: railWidth }} aria-label="Channel list">
              {rail}
            </aside>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize channel list"
              aria-valuemin={RAIL_MIN}
              aria-valuemax={RAIL_MAX}
              aria-valuenow={railWidth}
              tabIndex={0}
              className="group flex w-4 shrink-0 cursor-col-resize items-center justify-center outline-none"
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") setRailWidth(railWidth - 16);
                if (e.key === "ArrowRight") setRailWidth(railWidth + 16);
              }}
              onPointerDown={(e) => {
                const startX = e.clientX;
                const startW = railWidth;
                const move = (ev: PointerEvent) => setRailWidth(startW + ev.clientX - startX);
                const up = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
              }}
            >
              <span className="h-10 w-1 rounded-full bg-border transition-colors group-hover:bg-muted-foreground/50 group-focus-visible:bg-ring" />
            </div>
            <section className="min-h-0 min-w-0 flex-1 overflow-y-auto pb-6" aria-label="Channel workspace">
              {workspace}
            </section>
          </div>
        ) : showDetailOnPhone ? (
          workspace
        ) : (
          <>
            <div className={cn("tfs-glass-panel h-[calc(100svh-13.5rem)] min-h-[360px] overflow-hidden rounded-2xl")}>{rail}</div>
            {railMode === "browse" && <Button
              onClick={openCreate}
              className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 h-14 rounded-full px-5 shadow-lg"
              aria-label="Add channel"
            >
              <Plus className="h-5 w-5" />
              <span>Add channel</span>
            </Button>}
          </>
        )}
      </div>

      <ChannelFormSheet
        mode={formMode}
        onClose={() => setFormMode(null)}
        existingGroups={ch.existingGroups}
        newChannel={newChannel}
        setNewChannel={setNewChannel}
        editChannel={editChannel}
        setEditChannel={setEditChannel}
        onCreate={handleCreateChannel}
        onUpdate={handleUpdateChannel}
        creating={ch.createChannelMutation.isPending}
        updating={ch.updateChannelMutation.isPending}
      />

      {selectedSummary && (
        <ConfirmDialog
          open={confirmDeleteOpen}
          onOpenChange={setConfirmDeleteOpen}
          title={`Delete channel ${selectedSummary.number}?`}
          description="Its lineup and generated programs are deleted too. This can't be undone."
          items={[`${selectedSummary.number} · ${selectedSummary.name}`]}
          confirmLabel="Delete channel"
          destructive
          pending={ch.deleteChannelMutation.isPending}
          onConfirm={() => ch.deleteChannelMutation.mutate({ id: selectedSummary.id }, { onSettled: () => setConfirmDeleteOpen(false) })}
        />
      )}

      {showAddDialog && selectedChannelId && (
        <AddContentSheet
          isOpen={showAddDialog}
          onClose={() => setShowAddDialog(false)}
          channelId={selectedChannelId}
          existingShows={state.lineup?.channelShows || []}
          existingMovies={state.lineup?.channelMovies || []}
          existingChannelData={state.lineup ?? undefined}
          onAddShows={state.handleAddShow}
          onAddMovies={state.handleAddMovie}
          onSaveAutomation={state.handleSaveAutomation}
        />
      )}
    </TooltipProvider>
  );
}

export default function ChannelsPage() {
  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center">Loading...</div>}>
      <ChannelsPageContent />
    </Suspense>
  );
}
