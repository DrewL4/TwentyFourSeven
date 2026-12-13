"use client";

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties } from "react";
import { DragDropContext, Draggable, Droppable, type DropResult } from "@hello-pangea/dnd";
import { List, type ListImperativeAPI, type RowComponentProps } from "react-window";
import { ArrowUpDown, CheckSquare, ChevronDown, ChevronRight, ListChecks, Plus, Radio, Rewind, Search, Tag, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { ChannelSummary } from "@/types/channels";
import {
  CHANNEL_FILTERS,
  buildRailRows,
  filterChannels,
  filterCounts,
  groupChannels,
  moveItem,
  planRenumber,
  visibleChannelIds,
  type ChannelFilter,
  type RailRow,
} from "@/utils/channel-filters";
import { useElementHeight } from "@/hooks/use-element-height";
import { cn } from "@/lib/utils";
import { CHANNEL_ROW_HEIGHT, ChannelRow } from "./ChannelRow";
import { ConfirmDialog } from "./ConfirmDialog";

const HEADER_ROW_HEIGHT = 36;
export const VIRTUALIZE_THRESHOLD = 30;
const COLLAPSED_KEY = "tfs.channels.collapsedGroups";

type Mode = "browse" | "select" | "reorder";

export type ChannelListRailHandle = { focusSearch: () => void };

export interface ChannelListRailProps {
  channels: ChannelSummary[];
  selectedChannelId: string | null;
  isLoading: boolean;
  error: Error | null;
  existingGroups: string[];
  onSelect: (channelId: string) => void;
  onEdit: (channel: ChannelSummary) => void;
  onAddChannel: () => void;
  onPrefetch?: (channelId: string) => void;
  onVisibleIdsChange?: (ids: string[]) => void;
  onReorder: (orderedIds: string[]) => Promise<unknown>;
  reorderPending?: boolean;
  onBulkDelete: (ids: string[]) => Promise<unknown>;
  onBulkSetGroup: (ids: string[], groupTitle: string) => Promise<unknown>;
  onBulkSetCatchup: (ids: string[], enabled: boolean) => Promise<unknown>;
  /** Fired when the rail switches between browse, select and reorder. */
  onModeChange?: (mode: "browse" | "select" | "reorder") => void;
  className?: string;
}

function readCollapsed(): Set<string> {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(COLLAPSED_KEY) : null;
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

type RowData = {
  rows: RailRow<ChannelSummary>[];
  mode: Mode;
  selectedChannelId: string | null;
  checked: Set<string>;
  onSelect: (id: string) => void;
  onToggleCheck: (id: string) => void;
  onToggleGroup: (key: string) => void;
  onEdit: (c: ChannelSummary) => void;
  onPrefetch?: (id: string) => void;
};

function GroupHeader({ row, onToggle, style }: { row: Extract<RailRow<ChannelSummary>, { kind: "header" }>; onToggle: (key: string) => void; style?: CSSProperties }) {
  const key = row.key.slice("group:".length);
  return (
    <div style={style} className="px-2">
      <button
        type="button"
        onClick={() => onToggle(key)}
        aria-expanded={!row.collapsed}
        className="flex h-9 w-full items-center gap-1.5 rounded-lg px-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground hover:bg-muted/60 touch-manipulation"
      >
        {row.collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        <span className="truncate" title={row.label}>{row.label}</span>
        <span className="ml-auto tabular-nums">{row.count}</span>
      </button>
    </div>
  );
}

type RowArgs<T> = { index: number; style: CSSProperties; data: T };

// react-window 2 memoizes row components itself; RailItemMemo is for the short (non-virtual) list.
function RailItem({ index, style, data }: RowArgs<RowData>) {
  const row = data.rows[index];
  if (row.kind === "header") return <GroupHeader row={row} onToggle={data.onToggleGroup} style={style} />;
  return (
    <ChannelRow
      channel={row.channel}
      mode={data.mode === "select" ? "select" : "browse"}
      selected={row.channel.id === data.selectedChannelId}
      checked={data.checked.has(row.channel.id)}
      onSelect={data.onSelect}
      onToggleCheck={data.onToggleCheck}
      onEdit={data.onEdit}
      onPrefetch={data.onPrefetch}
      style={style}
    />
  );
}
const RailItemMemo = memo(RailItem);

type ReorderData = { items: ChannelSummary[]; numbers: number[] };

const railRowHeight = (index: number, props: { data: RowData }) =>
  props.data.rows[index]?.kind === "header" ? HEADER_ROW_HEIGHT : CHANNEL_ROW_HEIGHT;

function ReorderItem({ index, style, data }: RowComponentProps<{ data: ReorderData }>) {
  const channel = data.items[index];
  if (!channel) return null;
  // react-window 2 positions rows with transform; the drag library owns transform while dragging,
  // so place the row with top like react-window 1 did.
  const rowStyle: CSSProperties = { ...style, transform: undefined, top: index * CHANNEL_ROW_HEIGHT };
  return (
    <Draggable draggableId={channel.id} index={index} key={channel.id}>
      {(provided, snapshot) => (
        <ChannelRow
          channel={channel}
          mode="reorder"
          style={rowStyle}
          dragRef={provided.innerRef}
          draggableProps={provided.draggableProps as any}
          dragHandleProps={provided.dragHandleProps as any}
          isDragging={snapshot.isDragging}
          previewNumber={data.numbers[index]}
        />
      )}
    </Draggable>
  );
}

/**
 * The Channels rail (desktop left column, phone list screen): search, filter chips, collapsible
 * groups, status dots, multi-select bulk actions and drag-to-reorder. Virtualized above 30 rows.
 */
export const ChannelListRail = forwardRef<ChannelListRailHandle, ChannelListRailProps>(function ChannelListRail(
  {
    channels,
    selectedChannelId,
    isLoading,
    error,
    existingGroups,
    onSelect,
    onEdit,
    onAddChannel,
    onPrefetch,
    onVisibleIdsChange,
    onReorder,
    reorderPending,
    onBulkDelete,
    onBulkSetGroup,
    onBulkSetCatchup,
    onModeChange,
    className,
  },
  ref,
) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ChannelFilter>("all");
  const [mode, setMode] = useState<Mode>("browse");
  useEffect(() => {
    onModeChange?.(mode);
  }, [mode, onModeChange]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<ChannelSummary[] | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [groupDialog, setGroupDialog] = useState(false);
  const [groupValue, setGroupValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<ListImperativeAPI>(null);
  const { ref: listAreaRef, height: listHeight } = useElementHeight<HTMLDivElement>();

  useImperativeHandle(ref, () => ({ focusSearch: () => searchRef.current?.focus() }), []);

  useEffect(() => setCollapsed(readCollapsed()), []);

  const toggleGroup = useCallback((key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* storage full or blocked: still works for this visit */
      }
      return next;
    });
  }, []);

  const counts = useMemo(() => filterCounts(channels), [channels]);
  const filtered = useMemo(() => filterChannels(channels, { search, filter }), [channels, search, filter]);
  // Searching shows every match, even inside a collapsed group.
  const effectiveCollapsed = useMemo(() => (search.trim() ? new Set<string>() : collapsed), [search, collapsed]);
  const rows = useMemo(() => buildRailRows(groupChannels(filtered), effectiveCollapsed), [filtered, effectiveCollapsed]);
  const visibleIds = useMemo(() => visibleChannelIds(rows), [rows]);

  useEffect(() => {
    onVisibleIdsChange?.(visibleIds);
  }, [visibleIds, onVisibleIdsChange]);

  // react-window 2 re-measures row heights whenever rowProps (rows) change; no reset call needed.

  // Keep the selected channel in view when it changes (keyboard prev/next, deep link).
  useEffect(() => {
    if (!selectedChannelId || mode !== "browse") return;
    const index = rows.findIndex((r) => r.kind === "channel" && r.channel.id === selectedChannelId);
    if (index >= 0) listRef.current?.scrollToRow({ index, align: "smart" });
  }, [selectedChannelId, rows, mode]);

  const toggleCheck = useCallback((id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const rowData = useMemo<RowData>(
    () => ({ rows, mode, selectedChannelId, checked, onSelect, onToggleCheck: toggleCheck, onToggleGroup: toggleGroup, onEdit, onPrefetch }),
    [rows, mode, selectedChannelId, checked, onSelect, toggleCheck, toggleGroup, onEdit, onPrefetch],
  );

  const sortedByNumber = useMemo(() => [...channels].sort((a, b) => a.number - b.number), [channels]);
  const numbers = useMemo(() => sortedByNumber.map((c) => c.number), [sortedByNumber]);
  const reorderItems = draft ?? sortedByNumber;
  const pendingChanges = useMemo(() => (draft ? planRenumber(channels, draft.map((c) => c.id)) : []), [draft, channels]);

  const startReorder = () => {
    setMode("reorder");
    setDraft(sortedByNumber);
  };
  const exitMode = () => {
    setMode("browse");
    setDraft(null);
    setChecked(new Set());
  };
  const onDragEnd = (result: DropResult) => {
    if (!result.destination || !draft) return;
    setDraft(moveItem(draft, result.source.index, result.destination.index));
  };
  const saveOrder = async () => {
    if (!draft) return;
    await onReorder(draft.map((c) => c.id));
    exitMode();
  };

  const checkedIds = useMemo(() => [...checked], [checked]);
  const checkedNames = useMemo(
    () => channels.filter((c) => checked.has(c.id)).sort((a, b) => a.number - b.number).map((c) => `${c.number} · ${c.name}`),
    [channels, checked],
  );
  const allVisibleChecked = visibleIds.length > 0 && visibleIds.every((id) => checked.has(id));

  const runBulk = async (fn: () => Promise<unknown>) => {
    setBulkBusy(true);
    try {
      await fn();
      setChecked(new Set());
    } finally {
      setBulkBusy(false);
    }
  };

  const itemSize = (index: number) => (rows[index]?.kind === "header" ? HEADER_ROW_HEIGHT : CHANNEL_ROW_HEIGHT);
  const listRowProps = useMemo(() => ({ data: rowData }), [rowData]);

  const renderBrowseList = () => {
    if (rows.length === 0) {
      return (
        <div className="p-6 text-center text-sm text-muted-foreground">
          No channels match{search ? ` “${search}”` : ""}.{" "}
          <button type="button" className="text-accent-text underline-offset-2 hover:underline" onClick={() => { setSearch(""); setFilter("all"); }}>
            Clear filters
          </button>
        </div>
      );
    }
    if (rows.length > VIRTUALIZE_THRESHOLD) {
      return (
        <List
          listRef={listRef}
          style={{ height: listHeight, width: "100%", flexGrow: 0, maxHeight: "none", willChange: "transform" }}
          defaultHeight={listHeight}
          rowCount={rows.length}
          rowHeight={railRowHeight}
          rowComponent={RailItem}
          rowProps={listRowProps}
          rowKey={(index, props) => props.data.rows[index].key}
          overscanCount={6}
        />
      );
    }
    return (
      <div className="h-full overflow-y-auto pb-2">
        {rows.map((row, index) => (
          <RailItemMemo key={row.key} index={index} style={{ height: itemSize(index) }} data={rowData} />
        ))}
      </div>
    );
  };

  const renderReorderList = () => (
    <DragDropContext onDragEnd={onDragEnd}>
      <Droppable
        droppableId="channel-order"
        mode="virtual"
        renderClone={(provided, snapshot, rubric) => (
          <ChannelRow
            channel={reorderItems[rubric.source.index]}
            mode="reorder"
            dragRef={provided.innerRef}
            draggableProps={provided.draggableProps as any}
            dragHandleProps={provided.dragHandleProps as any}
            isDragging={snapshot.isDragging}
            previewNumber={numbers[rubric.source.index]}
          />
        )}
      >
        {(provided, snapshot) => (
          <List
            listRef={(api) => provided.innerRef(api?.element ?? null)}
            style={{ height: listHeight, width: "100%", flexGrow: 0, maxHeight: "none", willChange: "transform" }}
            defaultHeight={listHeight}
            rowCount={reorderItems.length + (snapshot.isUsingPlaceholder ? 1 : 0)}
            rowHeight={CHANNEL_ROW_HEIGHT}
            rowComponent={ReorderItem}
            rowProps={{ data: { items: reorderItems, numbers } }}
            overscanCount={8}
          />
        )}
      </Droppable>
    </DragDropContext>
  );

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      {/* Header: title + add */}
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <h2 className="min-w-0 truncate text-lg font-semibold tracking-[-0.03em]">Channels</h2>
        <div className="flex shrink-0 items-center gap-1">
          {mode === "browse" ? (
            <>
              <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => setMode("select")} disabled={channels.length === 0} aria-label="Select channels" title="Select channels">
                <ListChecks className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="sm" className="h-8 px-2" onClick={startReorder} disabled={channels.length < 2} aria-label="Reorder channels" title="Reorder channels">
                <ArrowUpDown className="h-4 w-4" />
              </Button>
              <Button size="sm" onClick={onAddChannel} className="hidden h-8 px-2.5 md:inline-flex" aria-label="Add Channel" title="Add channel (N)">
                <Plus className="h-4 w-4" />
                <span>Add</span>
              </Button>
            </>
          ) : (
            <Button variant="ghost" size="sm" className="h-8" onClick={exitMode}>
              <X className="h-4 w-4" />
              Done
            </Button>
          )}
        </div>
      </div>

      {mode === "reorder" ? (
        <p className="px-4 pb-2 pt-1 text-xs text-muted-foreground">
          Drag channels into the order you want. They keep the same numbers, handed out top to bottom.
        </p>
      ) : (
        <div className="space-y-2 px-4 pb-2 pt-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearch("");
                  (e.target as HTMLInputElement).blur();
                }
              }}
              placeholder="Search name or number"
              aria-label="Search channels"
              className="h-9 pl-9"
              type="search"
            />
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="radiogroup" aria-label="Filter channels">
            {CHANNEL_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={filter === f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  "inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-xs font-medium transition-colors touch-manipulation",
                  filter === f.value ? "bg-primary text-primary-foreground" : "tfs-btn-quiet",
                )}
              >
                {f.label}
                <span className={cn("tabular-nums", filter === f.value ? "opacity-80" : "text-muted-foreground")}>{counts[f.value]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {mode === "select" && (
        <div className="flex items-center justify-between gap-2 px-4 pb-2 text-xs">
          <span className="text-muted-foreground">{checked.size} selected</span>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium text-accent-text"
            onClick={() => setChecked(allVisibleChecked ? new Set() : new Set(visibleIds))}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            {allVisibleChecked ? "Clear" : `Select all (${visibleIds.length})`}
          </button>
        </div>
      )}

      {/* List */}
      <div ref={listAreaRef} className="min-h-0 flex-1">
        {isLoading ? (
          <div className="space-y-2 p-4" aria-busy="true" aria-label="Loading channels">
            {[...Array(6)].map((_, i) => (
              <Skeleton key={i} className="h-14 rounded-xl" />
            ))}
          </div>
        ) : error ? (
          <div className="p-4 text-center">
            <p className="text-destructive">Error loading channels</p>
          </div>
        ) : channels.length === 0 ? (
          <div className="p-8 text-center">
            <Radio className="mx-auto mb-3 h-12 w-12 text-muted-foreground" />
            <h3 className="mb-2 font-semibold">No channels yet</h3>
            <p className="mb-4 text-sm text-muted-foreground">Create your first channel to get started</p>
            <Button size="sm" onClick={onAddChannel} className="touch-manipulation">
              <Plus className="mr-2 h-4 w-4" />
              Create Channel
            </Button>
          </div>
        ) : mode === "reorder" ? (
          renderReorderList()
        ) : (
          renderBrowseList()
        )}
      </div>

      {/* Mode footers */}
      {mode === "reorder" && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {pendingChanges.length ? `${pendingChanges.length} channel${pendingChanges.length === 1 ? "" : "s"} will be renumbered` : "No changes yet"}
          </span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={exitMode} disabled={reorderPending}>
              Cancel
            </Button>
            <Button size="sm" onClick={saveOrder} disabled={!pendingChanges.length || reorderPending}>
              {reorderPending ? "Saving…" : "Save order"}
            </Button>
          </div>
        </div>
      )}
      {mode === "select" && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-4 py-3">
          <Button
            variant="outline"
            size="sm"
            disabled={!checked.size || bulkBusy}
            onClick={() => {
              setGroupValue("");
              setGroupDialog(true);
            }}
          >
            <Tag className="h-4 w-4" />
            Group
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" disabled={!checked.size || bulkBusy}>
                <Rewind className="h-4 w-4" />
                Catchup
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => runBulk(() => onBulkSetCatchup(checkedIds, true))}>Turn catchup on</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => runBulk(() => onBulkSetCatchup(checkedIds, false))}>Turn catchup off</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="destructive" size="sm" className="ml-auto" disabled={!checked.size || bulkBusy} onClick={() => setConfirmDelete(true)}>
            <Trash2 className="h-4 w-4" />
            Delete
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${checked.size} channel${checked.size === 1 ? "" : "s"}?`}
        description="Their lineups and generated programs are deleted too. This can't be undone."
        items={checkedNames}
        confirmLabel={`Delete ${checked.size}`}
        destructive
        pending={bulkBusy}
        onConfirm={async () => {
          await runBulk(() => onBulkDelete(checkedIds));
          setConfirmDelete(false);
        }}
      />

      <Dialog open={groupDialog} onOpenChange={setGroupDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Change group</DialogTitle>
            <DialogDescription>
              Set the group for {checked.size} channel{checked.size === 1 ? "" : "s"}. Leave it empty to remove them from their group.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="bulk-group">Group Title</Label>
            <Input id="bulk-group" list="bulk-group-options" value={groupValue} onChange={(e) => setGroupValue(e.target.value)} placeholder="Entertainment" />
            <datalist id="bulk-group-options">
              {existingGroups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            {existingGroups.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {existingGroups.map((g) => (
                  <button key={g} type="button" onClick={() => setGroupValue(g)} className="tfs-btn-quiet inline-flex h-7 items-center rounded-full px-3 text-xs font-medium">
                    {g}
                  </button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setGroupDialog(false)} disabled={bulkBusy}>
              Cancel
            </Button>
            <Button
              disabled={bulkBusy}
              onClick={async () => {
                await runBulk(() => onBulkSetGroup(checkedIds, groupValue.trim()));
                setGroupDialog(false);
              }}
            >
              {groupValue.trim() ? "Set group" : "Remove group"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
});
