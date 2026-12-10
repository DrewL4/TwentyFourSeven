"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Crosshair, RotateCcw } from "lucide-react";
import { orpc } from "@/utils/orpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChannelSummary } from "@/types/channels";
import {
  buildTimelineBlocks,
  formatTimeRange,
  nowOffsetPct,
  timelineWindow,
  type ScheduleProgram,
  type TimelineBlock,
} from "@/utils/channel-schedule";
import { cn } from "@/lib/utils";

const HOURS = 24;
// Soft tints in the ESPG/WatchTower guide style; one per show.
const PALETTE = [
  "bg-sky-500/15 border-sky-500/40 dark:bg-sky-400/20",
  "bg-emerald-500/15 border-emerald-500/40 dark:bg-emerald-400/20",
  "bg-amber-500/15 border-amber-500/40 dark:bg-amber-400/20",
  "bg-violet-500/15 border-violet-500/40 dark:bg-violet-400/20",
  "bg-rose-500/15 border-rose-500/40 dark:bg-rose-400/20",
  "bg-teal-500/15 border-teal-500/40 dark:bg-teal-400/20",
  "bg-orange-500/15 border-orange-500/40 dark:bg-orange-400/20",
  "bg-indigo-500/15 border-indigo-500/40 dark:bg-indigo-400/20",
];

interface ChannelScheduleTimelineProps {
  channel: ChannelSummary;
  onRegenerate: () => void;
  regenerating?: boolean;
}

const Block = memo(function Block({
  block,
  selected,
  onSelect,
}: {
  block: TimelineBlock;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const range = formatTimeRange(block.start, block.end);
  return (
    <button
      type="button"
      onClick={() => onSelect(block.id)}
      title={`${block.title}${block.subtitle ? ` · ${block.subtitle}` : ""}\n${range}`}
      aria-label={`${block.title}, ${range}`}
      aria-pressed={selected}
      className={cn(
        "absolute top-0 bottom-0 overflow-hidden rounded-lg border px-2 py-1.5 text-left transition-shadow touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        PALETTE[block.colorIndex % PALETTE.length],
        selected && "ring-2 ring-primary",
        block.isNow && "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.4)]",
      )}
      style={{ left: `calc(${block.leftPct}% + 1px)`, width: `calc(${block.widthPct}% - 2px)` }}
    >
      <span className="block truncate text-xs font-semibold leading-tight">{block.title}</span>
      {block.subtitle && <span className="block truncate text-[11px] leading-tight text-muted-foreground">{block.subtitle}</span>}
      <span className="block truncate text-[11px] leading-tight text-muted-foreground tabular-nums">{range}</span>
    </button>
  );
});

/**
 * Schedule tab: the next 24 hours of generated programs as a horizontal timeline (same data
 * as the guide: guide.channel + the on-air program from channels.listSummary).
 */
export function ChannelScheduleTimeline({ channel, onRegenerate, regenerating }: ChannelScheduleTimelineProps) {
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { start, end } = useMemo(() => timelineWindow(now, HOURS), [now]);

  // Tick the now-marker every minute.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const scheduleQuery = useQuery({
    ...orpc.guide.channel.queryOptions({ input: { channelId: channel.id, hours: HOURS + 1 } }),
    staleTime: 60_000,
  });

  const programs = useMemo(() => {
    const list = [...((scheduleQuery.data as unknown as ScheduleProgram[] | undefined) ?? [])];
    if (channel.currentProgram) list.push(channel.currentProgram as ScheduleProgram);
    return list;
  }, [scheduleQuery.data, channel.currentProgram]);

  const blocks = useMemo(() => buildTimelineBlocks(programs, start, end, now), [programs, start, end, now]);
  const nowPct = nowOffsetPct(now, start, end);
  const selected = blocks.find((b) => b.id === selectedId) ?? blocks.find((b) => b.isNow) ?? null;

  const hours = useMemo(
    () => Array.from({ length: HOURS }, (_, i) => new Date(start.getTime() + i * 3_600_000)),
    [start],
  );
  const hourFmt = useMemo(() => new Intl.DateTimeFormat(undefined, { hour: "numeric" }), []);

  const scrollToNow = () => {
    const el = scrollRef.current;
    if (!el || nowPct == null) return;
    el.scrollTo({ left: Math.max(0, (el.scrollWidth * nowPct) / 100 - 48), behavior: "smooth" });
  };
  useEffect(() => {
    if (blocks.length) requestAnimationFrame(scrollToNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks.length > 0, channel.id]);

  const regenerate = () => {
    onRegenerate();
    setTimeout(() => void queryClient.invalidateQueries({ queryKey: orpc.guide.channel.key() }), 1200);
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-5 w-5" />
              Program Schedule
            </CardTitle>
            <CardDescription>Next 24 hours, as the guide shows it.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {blocks.length > 0 && (
              <Button variant="outline" size="sm" onClick={scrollToNow}>
                <Crosshair className="h-4 w-4" />
                Now
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={regenerate} disabled={regenerating}>
              <RotateCcw className={cn("h-4 w-4", regenerating && "animate-spin")} />
              {regenerating ? "Regenerating..." : "Regenerate"}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {scheduleQuery.isLoading ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : scheduleQuery.error ? (
          <div className="py-8 text-center">
            <p className="mb-3 text-sm text-destructive">Couldn&apos;t load the schedule.</p>
            <Button variant="outline" size="sm" onClick={() => scheduleQuery.refetch()}>
              Try again
            </Button>
          </div>
        ) : blocks.length === 0 ? (
          <div className="py-8 text-center sm:py-12">
            <Clock className="mx-auto mb-4 h-12 w-12 text-muted-foreground sm:h-16 sm:w-16" />
            <h3 className="mb-2 text-lg font-semibold sm:text-xl">No programs scheduled</h3>
            <p className="mb-4 text-sm text-muted-foreground sm:text-base">
              {channel.channelShowCount + channel.channelMovieCount > 0
                ? "This channel has content but nothing is scheduled for the next 24 hours."
                : "Add shows or movies, then generate the schedule."}
            </p>
            <Button onClick={regenerate} disabled={regenerating} className="touch-manipulation">
              <RotateCcw className={cn("mr-2 h-4 w-4", regenerating && "animate-spin")} />
              Regenerate schedule
            </Button>
          </div>
        ) : (
          <>
            <div
              ref={scrollRef}
              className="overflow-x-auto overscroll-x-contain rounded-xl border border-border/60 bg-muted/20 [-webkit-overflow-scrolling:touch]"
              role="region"
              aria-label="24 hour timeline"
            >
              <div className="relative w-[2880px] md:w-[3840px]" style={{ contain: "layout paint" }}>
                <div className="relative flex h-7 border-b border-border/60 text-[11px] text-muted-foreground">
                  {hours.map((h) => (
                    <div key={h.getTime()} className="flex-1 border-l border-border/40 px-1.5 pt-1.5 tabular-nums first:border-l-0">
                      {hourFmt.format(h)}
                    </div>
                  ))}
                </div>
                <div className="relative h-[76px] my-2">
                  {blocks.map((b) => (
                    <Block key={b.id} block={b} selected={selected?.id === b.id} onSelect={setSelectedId} />
                  ))}
                </div>
                {nowPct != null && (
                  <div className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-red-500" style={{ left: `${nowPct}%` }} aria-hidden="true">
                    <span className="absolute -left-1 top-0 h-2.5 w-2.5 rounded-full bg-red-500" />
                  </div>
                )}
              </div>
            </div>

            {selected && (
              <div className="tfs-glass-panel flex items-start justify-between gap-3 rounded-xl px-4 py-3" aria-live="polite">
                <div className="min-w-0">
                  <p className="truncate font-medium">{selected.title}</p>
                  {selected.subtitle && <p className="truncate text-sm text-muted-foreground">{selected.subtitle}</p>}
                  <p className="text-sm text-muted-foreground tabular-nums">{formatTimeRange(selected.start, selected.end)}</p>
                </div>
                {selected.isNow && <span className="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-600 dark:text-red-400">On now</span>}
              </div>
            )}

            <ol className="divide-y divide-border/60 text-sm" aria-label="Upcoming programs">
              {blocks.slice(0, 12).map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => setSelectedId(b.id)} className="flex w-full items-center gap-3 py-2 text-left hover:bg-muted/40">
                    <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full border", PALETTE[b.colorIndex % PALETTE.length])} />
                    <span className="w-32 shrink-0 text-muted-foreground tabular-nums">{formatTimeRange(b.start, b.end)}</span>
                    <span className="min-w-0 flex-1 truncate">
                      {b.title}
                      {b.subtitle ? <span className="text-muted-foreground"> · {b.subtitle}</span> : null}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </>
        )}
      </CardContent>
    </Card>
  );
}
