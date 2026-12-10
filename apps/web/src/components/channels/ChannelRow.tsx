"use client";

import { memo, type CSSProperties, type HTMLAttributes, type Ref } from "react";
import { Edit, EyeOff, GripVertical, Rewind } from "lucide-react";
import { mediaImageSrc } from "@/utils/media-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChannelSummary } from "@/types/channels";
import { channelItemCount, channelStatus, programLabel, type ChannelStatus } from "@/utils/channel-filters";
import { cn } from "@/lib/utils";

export const CHANNEL_ROW_HEIGHT = 68;

const STATUS: Record<ChannelStatus, { dot: string; label: string }> = {
  live: { dot: "bg-emerald-500", label: "On air now" },
  idle: { dot: "bg-muted-foreground/40", label: "Nothing scheduled right now" },
  empty: { dot: "bg-amber-500", label: "No shows or movies yet" },
};

export type ChannelRowMode = "browse" | "select" | "reorder";

interface ChannelRowProps {
  channel: ChannelSummary;
  mode?: ChannelRowMode;
  selected?: boolean;
  checked?: boolean;
  onSelect?: (id: string) => void;
  onToggleCheck?: (id: string) => void;
  onEdit?: (channel: ChannelSummary) => void;
  onPrefetch?: (id: string) => void;
  style?: CSSProperties;
  /** Reorder mode: @hello-pangea/dnd wiring. */
  dragRef?: Ref<HTMLDivElement>;
  draggableProps?: HTMLAttributes<HTMLDivElement> & { style?: CSSProperties };
  dragHandleProps?: HTMLAttributes<HTMLDivElement> | null;
  isDragging?: boolean;
  /** Number shown in reorder mode (the number it will get). */
  previewNumber?: number;
}

/** One channel in the rail: number, logo, name, counts, now/next and status dots. */
export const ChannelRow = memo(function ChannelRow({
  channel,
  mode = "browse",
  selected,
  checked,
  onSelect,
  onToggleCheck,
  onEdit,
  onPrefetch,
  style,
  dragRef,
  draggableProps,
  dragHandleProps,
  isDragging,
  previewNumber,
}: ChannelRowProps) {
  const status = STATUS[channelStatus(channel)];
  const now = programLabel(channel.currentProgram);
  const next = programLabel(channel.nextProgram);
  const items = channelItemCount(channel);
  const number = previewNumber ?? channel.number;
  const activate = () => {
    if (mode === "select") onToggleCheck?.(channel.id);
    else if (mode === "browse") onSelect?.(channel.id);
  };

  return (
    <div
      ref={dragRef}
      {...draggableProps}
      style={{ ...style, ...draggableProps?.style }}
      className="px-2 py-0.5"
      data-channel-row={channel.id}
    >
      <div
        role={mode === "reorder" ? undefined : "button"}
        tabIndex={mode === "reorder" ? undefined : 0}
        aria-current={selected && mode === "browse" ? "true" : undefined}
        aria-label={mode === "reorder" ? undefined : `${channel.number} ${channel.name}`}
        onClick={activate}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            activate();
          }
        }}
        onMouseEnter={() => onPrefetch?.(channel.id)}
        onFocus={() => onPrefetch?.(channel.id)}
        className={cn(
          "group flex h-[64px] items-center gap-3 rounded-xl px-2.5 transition-colors touch-manipulation outline-none focus-visible:ring-2 focus-visible:ring-ring",
          mode !== "reorder" && "cursor-pointer",
          selected && mode === "browse"
            ? "bg-white/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:bg-white/12 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
            : "hover:bg-muted/70",
          checked && "bg-accent",
          isDragging && "bg-background shadow-lg ring-2 ring-primary/20",
        )}
      >
        {mode === "reorder" && (
          <div {...(dragHandleProps ?? {})} className="cursor-grab touch-none active:cursor-grabbing" aria-label={`Drag ${channel.name}`}>
            <GripVertical className="h-4 w-4 text-muted-foreground" />
          </div>
        )}
        {mode === "select" && (
          <Checkbox
            checked={!!checked}
            onCheckedChange={() => onToggleCheck?.(channel.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Select ${channel.name}`}
          />
        )}
        <Badge variant="outline" className="min-w-[2.5rem] justify-center px-2 py-0.5 text-xs tabular-nums">
          {number}
        </Badge>
        <div className="relative h-8 w-8 shrink-0">
          {channel.icon ? (
            <img
              src={mediaImageSrc(channel.icon)}
              alt=""
              loading="lazy"
              className="h-8 w-8 rounded-lg object-cover"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          ) : (
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted text-[11px] font-semibold text-muted-foreground">
              {channel.name.slice(0, 2).toUpperCase()}
            </div>
          )}
          <span
            className={cn("absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background", status.dot)}
            title={status.label}
          >
            <span className="sr-only">{status.label}</span>
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h4 className="truncate text-sm font-medium" title={channel.name}>
              {channel.name}
            </h4>
            {channel.stealth && <EyeOff className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Stealth" />}
            {channel.catchupEnabled && <Rewind className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Catchup on" />}
          </div>
          <p className="truncate text-xs text-muted-foreground" title={now ? `Now: ${now}${next ? ` · Next: ${next}` : ""}` : undefined}>
            {now ? (
              <>
                <span className="font-medium text-foreground/80">Now:</span> {now}
              </>
            ) : next ? (
              <>
                <span className="font-medium text-foreground/80">Next:</span> {next}
              </>
            ) : (
              <>
                {items} item{items === 1 ? "" : "s"}
                {channel.programCount ? ` · ${channel.programCount} programs` : ""}
              </>
            )}
          </p>
        </div>
        {mode === "browse" && onEdit && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 shrink-0 p-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 touch-manipulation"
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(channel);
                }}
                aria-label={`Edit ${channel.name}`}
              >
                <Edit className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <p>Edit channel</p>
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
});
