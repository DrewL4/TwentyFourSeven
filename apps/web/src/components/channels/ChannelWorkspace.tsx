"use client";

import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ChannelSummary } from "@/types/channels";
import type { ChannelLineupState } from "@/hooks/channels/use-channel-lineup";
import { ChannelActionsMenu } from "./ChannelActionsMenu";
import { ChannelDetailHeader } from "./ChannelDetailHeader";
import { ChannelFillerTab } from "./ChannelFillerTab";
import { ChannelProgrammingTab } from "./ChannelProgrammingTab";
import { ChannelRulesPanel } from "./ChannelRulesPanel";
import { ChannelScheduleTimeline } from "./ChannelScheduleTimeline";
import { TabErrorBoundary } from "./TabErrorBoundary";

export type ChannelTab = "programming" | "schedule" | "filler" | "rules";

interface ChannelWorkspaceProps {
  channel: ChannelSummary;
  state: ChannelLineupState;
  tab: ChannelTab;
  onTabChange: (tab: ChannelTab) => void;
  /** Phone detail screen: sticky Back / prev / next bar. */
  mobile?: boolean;
  onBack?: () => void;
  prevChannel?: ChannelSummary | null;
  nextChannel?: ChannelSummary | null;
  onNavigate?: (channelId: string) => void;
  onAddContent: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  duplicating?: boolean;
  onDelete: () => void;
  deleting?: boolean;
}

/** Right-hand workspace (desktop) / detail screen (phone) for one channel. */
export function ChannelWorkspace({
  channel,
  state,
  tab,
  onTabChange,
  mobile,
  onBack,
  prevChannel,
  nextChannel,
  onNavigate,
  onAddContent,
  onEdit,
  onDuplicate,
  duplicating,
  onDelete,
  deleting,
}: ChannelWorkspaceProps) {
  const { lineup, lineupReady, lineupItems, regenerateScheduleMutation, handleRegenerateSchedule } = state;
  const counts = lineupReady && lineup
    ? {
        shows: lineup.channelShows?.length ?? 0,
        movies: lineup.channelMovies?.length ?? 0,
        items: lineupItems.length,
        programs: channel.programCount ?? 0,
      }
    : null;

  return (
    <div className="space-y-4">
      {mobile && (
        <div className="tfs-topbar sticky -top-4 z-30 -mx-4 -mt-4 flex h-12 items-center gap-1 px-2">
          <Button variant="ghost" size="sm" className="h-9 px-2" onClick={onBack} aria-label="Back to channels">
            <ArrowLeft className="h-5 w-5" />
            <span>Channels</span>
          </Button>
          <div className="min-w-0 flex-1 truncate text-center text-sm font-semibold" title={channel.name}>
            <span className="tabular-nums text-muted-foreground">{channel.number}</span> {channel.name}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-9 p-0"
            disabled={!prevChannel}
            onClick={() => prevChannel && onNavigate?.(prevChannel.id)}
            aria-label={prevChannel ? `Previous channel: ${prevChannel.name}` : "No previous channel"}
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-9 w-9 p-0"
            disabled={!nextChannel}
            onClick={() => nextChannel && onNavigate?.(nextChannel.id)}
            aria-label={nextChannel ? `Next channel: ${nextChannel.name}` : "No next channel"}
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
        </div>
      )}

      <ChannelDetailHeader
        channel={channel}
        counts={counts}
        onAddContent={onAddContent}
        onRegenerate={handleRegenerateSchedule}
        regenerating={regenerateScheduleMutation.isPending}
        onEdit={onEdit}
        onDuplicate={onDuplicate}
        duplicating={duplicating}
        onDelete={onDelete}
        deleting={deleting}
        actions={<ChannelActionsMenu state={state} onFranchisePicked={() => onTabChange("rules")} />}
      />

      <Tabs value={tab} onValueChange={(v) => onTabChange(v as ChannelTab)} className="space-y-4">
        <TabsList className="grid w-full grid-cols-4">
          <TabsTrigger value="programming" className="touch-manipulation px-0.5 text-[13px] sm:px-1 sm:text-sm">Programming</TabsTrigger>
          <TabsTrigger value="schedule" className="touch-manipulation px-0.5 text-[13px] sm:px-1 sm:text-sm">Schedule</TabsTrigger>
          <TabsTrigger value="filler" className="touch-manipulation px-0.5 text-[13px] sm:px-1 sm:text-sm">Filler</TabsTrigger>
          <TabsTrigger value="rules" className="touch-manipulation px-0.5 text-[13px] sm:px-1 sm:text-sm">Rules</TabsTrigger>
        </TabsList>
        <TabsContent value="programming" className="mt-0">
          <TabErrorBoundary label="Programming" resetKey={channel.id}>
            <ChannelProgrammingTab channelId={channel.id} state={state} onAddContent={onAddContent} />
          </TabErrorBoundary>
        </TabsContent>
        <TabsContent value="schedule" className="mt-0">
          <TabErrorBoundary label="Schedule" resetKey={channel.id}>
            <ChannelScheduleTimeline
              channel={channel}
              onRegenerate={handleRegenerateSchedule}
              regenerating={regenerateScheduleMutation.isPending}
            />
          </TabErrorBoundary>
        </TabsContent>
        <TabsContent value="filler" className="mt-0">
          <TabErrorBoundary label="Filler" resetKey={channel.id}>
            <ChannelFillerTab />
          </TabErrorBoundary>
        </TabsContent>
        <TabsContent value="rules" className="mt-0">
          <TabErrorBoundary label="Rules" resetKey={channel.id}>
            <ChannelRulesPanel state={state} />
          </TabErrorBoundary>
        </TabsContent>
      </Tabs>
    </div>
  );
}
