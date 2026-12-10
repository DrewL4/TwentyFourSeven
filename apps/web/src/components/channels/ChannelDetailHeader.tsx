"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Copy, Download, Edit, EyeOff, Link2, MoreHorizontal, Play, Plus, Rewind, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { mediaImageSrc } from "@/utils/media-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChannelSummary } from "@/types/channels";
import { programLabel } from "@/utils/channel-filters";
import { cn } from "@/lib/utils";

export const M3U_PATH = "/media.m3u";

interface ChannelDetailHeaderProps {
  channel: ChannelSummary;
  counts: { shows: number; movies: number; items: number; programs: number } | null;
  onAddContent: () => void;
  onRegenerate: () => void;
  regenerating?: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  duplicating?: boolean;
  onDelete: () => void;
  deleting?: boolean;
  /** The "Arrange" menu (ChannelActionsMenu). */
  actions?: ReactNode;
  className?: string;
}

function StatChip({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <span className="tfs-btn-quiet inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-semibold tabular-nums", accent && "text-accent-text")}>{value}</span>
    </span>
  );
}

/** Hero for the selected channel: identity, now/next, stats and the primary actions. */
export function ChannelDetailHeader({
  channel,
  counts,
  onAddContent,
  onRegenerate,
  regenerating,
  onEdit,
  onDuplicate,
  duplicating,
  onDelete,
  deleting,
  actions,
  className,
}: ChannelDetailHeaderProps) {
  const now = programLabel(channel.currentProgram);
  const next = programLabel(channel.nextProgram);

  const copyM3u = async () => {
    const url = `${window.location.origin}${M3U_PATH}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("M3U link copied");
    } catch {
      toast.message("M3U link", { description: url });
    }
  };

  return (
    <Card className={cn("gap-4 px-4 py-4 sm:px-6 sm:py-5", className)}>
      <div className="flex items-start gap-3 sm:gap-4">
        <div className="relative shrink-0">
          {channel.icon ? (
            <img
              src={mediaImageSrc(channel.icon)}
              alt=""
              className="h-14 w-14 rounded-2xl object-cover sm:h-16 sm:w-16"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-muted text-lg font-semibold text-muted-foreground sm:h-16 sm:w-16">
              {channel.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <Badge variant="outline" className="absolute -bottom-1.5 -right-1.5 bg-background px-1.5 py-0 text-xs tabular-nums">
            {channel.number}
          </Badge>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-semibold tracking-[-0.03em] sm:text-2xl" title={channel.name}>
            {channel.name}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {channel.groupTitle && (
              <Badge variant="secondary" className="max-w-[12rem] truncate text-xs" title={channel.groupTitle}>
                {channel.groupTitle}
              </Badge>
            )}
            {channel.stealth && (
              <Badge variant="outline" className="text-xs">
                <EyeOff className="mr-1 h-3 w-3" />
                Stealth
              </Badge>
            )}
            {channel.catchupEnabled && (
              <Badge variant="outline" className="text-xs">
                <Rewind className="mr-1 h-3 w-3" />
                Catchup {channel.catchupWindowHours}h
              </Badge>
            )}
          </div>
          {(now || next) && (
            <p className="mt-1.5 truncate text-sm text-muted-foreground" title={[now && `Now: ${now}`, next && `Next: ${next}`].filter(Boolean).join(" · ")}>
              {now && (
                <>
                  <span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500 align-middle" aria-hidden="true" />
                  <span className="font-medium text-foreground">Now:</span> {now}
                </>
              )}
              {now && next && <span className="mx-1.5">·</span>}
              {next && (
                <>
                  <span className="font-medium text-foreground">Next:</span> {next}
                </>
              )}
            </p>
          )}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-9 w-9 shrink-0 p-0" aria-label="More channel actions">
              <MoreHorizontal className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={onEdit}>
              <Edit className="h-4 w-4" />
              Edit channel
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate} disabled={duplicating}>
              <Copy className="h-4 w-4" />
              {duplicating ? "Duplicating…" : "Duplicate"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={copyM3u}>
              <Link2 className="h-4 w-4" />
              Copy M3U link
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href={M3U_PATH} download="twentyfourseven.m3u">
                <Download className="h-4 w-4" />
                Export M3U
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete} disabled={deleting}>
              <Trash2 className="h-4 w-4" />
              Delete channel
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex flex-wrap gap-1.5" aria-label="Channel stats">
        <StatChip label="Shows" value={counts?.shows ?? channel.channelShowCount} />
        <StatChip label="Movies" value={counts?.movies ?? channel.channelMovieCount} />
        <StatChip label="Total Items" value={counts?.items ?? channel.channelShowCount + channel.channelMovieCount} />
        <StatChip label="Generated Programs" value={counts?.programs ?? channel.programCount} accent />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" asChild className="touch-manipulation">
          <Link href={`/guide/?play=${channel.number}`}>
            <Play className="h-4 w-4" />
            <span>Watch</span>
          </Link>
        </Button>
        <Button size="sm" onClick={onAddContent} className="touch-manipulation">
          <Plus className="h-4 w-4" />
          <span>Add Content</span>
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline" size="sm" onClick={onRegenerate} disabled={regenerating} className="touch-manipulation">
              <RotateCcw className={cn("h-4 w-4", regenerating && "animate-spin")} />
              <span>{regenerating ? "Regenerating..." : "Regenerate"}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>Regenerate Schedule</p>
          </TooltipContent>
        </Tooltip>
        {actions}
        <span className="ml-auto hidden text-xs text-muted-foreground lg:inline">Changes save automatically — there&apos;s no Save button.</span>
      </div>
    </Card>
  );
}
