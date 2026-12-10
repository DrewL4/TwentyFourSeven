/**
 * Pure helpers for the Channels rail: search, filter chips, grouping, the flattened rows the
 * virtualized list renders, reorder previews and prev/next navigation. No React, no I/O, so
 * every rule here is covered by channel-filters.test.ts.
 */

export type ChannelFilter = "all" | "empty" | "catchup" | "stealth";

export const CHANNEL_FILTERS: { value: ChannelFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "empty", label: "Empty" },
  { value: "catchup", label: "Catchup" },
  { value: "stealth", label: "Stealth" },
];

/** The fields the rail reads; ChannelSummary satisfies this. */
export type FilterableChannel = {
  id: string;
  number: number;
  name: string;
  groupTitle?: string | null;
  stealth: boolean;
  catchupEnabled: boolean;
  channelShowCount: number;
  channelMovieCount: number;
  programCount?: number;
  currentProgram?: unknown | null;
  nextProgram?: unknown | null;
};

export const UNGROUPED_KEY = "";
export const UNGROUPED_LABEL = "Ungrouped";

export function channelItemCount(c: Pick<FilterableChannel, "channelShowCount" | "channelMovieCount">): number {
  return (c.channelShowCount ?? 0) + (c.channelMovieCount ?? 0);
}

export function groupKeyOf(c: Pick<FilterableChannel, "groupTitle">): string {
  return c.groupTitle?.trim() || UNGROUPED_KEY;
}

/**
 * Name (case-insensitive, anywhere) or number. A query that is all digits (optionally with a
 * leading "#") matches channel numbers that start with it, so "1" finds 1, 10, 101.
 */
export function matchesChannelSearch(c: Pick<FilterableChannel, "name" | "number">, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const numeric = q.replace(/^#/, "");
  if (/^\d+$/.test(numeric) && String(c.number).startsWith(numeric)) return true;
  return c.name.toLowerCase().includes(q);
}

export function matchesChannelFilter(c: FilterableChannel, filter: ChannelFilter): boolean {
  switch (filter) {
    case "empty":
      return channelItemCount(c) === 0;
    case "catchup":
      return c.catchupEnabled;
    case "stealth":
      return c.stealth;
    default:
      return true;
  }
}

export function filterChannels<T extends FilterableChannel>(
  channels: readonly T[],
  opts: { search?: string; filter?: ChannelFilter },
): T[] {
  const filter = opts.filter ?? "all";
  const search = opts.search ?? "";
  return channels.filter((c) => matchesChannelFilter(c, filter) && matchesChannelSearch(c, search));
}

export function filterCounts(channels: readonly FilterableChannel[]): Record<ChannelFilter, number> {
  const counts: Record<ChannelFilter, number> = { all: 0, empty: 0, catchup: 0, stealth: 0 };
  for (const c of channels) {
    counts.all += 1;
    if (matchesChannelFilter(c, "empty")) counts.empty += 1;
    if (c.catchupEnabled) counts.catchup += 1;
    if (c.stealth) counts.stealth += 1;
  }
  return counts;
}

export type ChannelGroup<T> = { key: string; label: string; channels: T[] };

/** Groups by groupTitle, groups ordered by their lowest channel number; Ungrouped last. */
export function groupChannels<T extends FilterableChannel>(channels: readonly T[]): ChannelGroup<T>[] {
  const byKey = new Map<string, T[]>();
  for (const c of [...channels].sort((a, b) => a.number - b.number)) {
    const key = groupKeyOf(c);
    const list = byKey.get(key);
    if (list) list.push(c);
    else byKey.set(key, [c]);
  }
  const groups = [...byKey.entries()].map(([key, list]) => ({
    key,
    label: key === UNGROUPED_KEY ? UNGROUPED_LABEL : key,
    channels: list,
  }));
  return groups.sort((a, b) => {
    if (a.key === UNGROUPED_KEY) return 1;
    if (b.key === UNGROUPED_KEY) return -1;
    return a.channels[0].number - b.channels[0].number;
  });
}

export type RailRow<T> =
  | { kind: "header"; key: string; label: string; count: number; collapsed: boolean }
  | { kind: "channel"; key: string; channel: T };

/**
 * Rows for the (virtualized) rail. With one group only (e.g. nobody uses groups) the header is
 * skipped so the list looks like it always did.
 */
export function buildRailRows<T extends FilterableChannel>(
  groups: readonly ChannelGroup<T>[],
  collapsed: ReadonlySet<string>,
): RailRow<T>[] {
  const showHeaders = groups.length > 1 || (groups.length === 1 && groups[0].key !== UNGROUPED_KEY);
  const rows: RailRow<T>[] = [];
  for (const g of groups) {
    const isCollapsed = showHeaders && collapsed.has(g.key);
    if (showHeaders) {
      rows.push({ kind: "header", key: `group:${g.key}`, label: g.label, count: g.channels.length, collapsed: isCollapsed });
    }
    if (!isCollapsed) {
      for (const c of g.channels) rows.push({ kind: "channel", key: c.id, channel: c });
    }
  }
  return rows;
}

/** Ids in the order the rail shows them (collapsed groups left out). */
export function visibleChannelIds<T extends FilterableChannel>(rows: readonly RailRow<T>[]): string[] {
  return rows.flatMap((r) => (r.kind === "channel" ? [r.channel.id] : []));
}

export function neighborIds(ids: readonly string[], currentId: string | null): { prevId: string | null; nextId: string | null } {
  if (!currentId) return { prevId: null, nextId: null };
  const i = ids.indexOf(currentId);
  if (i === -1) return { prevId: null, nextId: null };
  return { prevId: i > 0 ? ids[i - 1] : null, nextId: i < ids.length - 1 ? ids[i + 1] : null };
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Renumber plan for a new channel order: the channels keep the SAME set of numbers (gaps stay,
 * e.g. 100/101/205), handed out in the new order. Returns only the channels whose number changes.
 * Mirrors apps/server/src/lib/channel-reorder.ts so the rail can preview what Save will do.
 */
export function planRenumber(
  channels: readonly { id: string; number: number }[],
  orderedIds: readonly string[],
): { id: string; from: number; to: number }[] {
  const byId = new Map(channels.map((c) => [c.id, c]));
  const numbers = channels.map((c) => c.number).sort((a, b) => a - b);
  const changes: { id: string; from: number; to: number }[] = [];
  orderedIds.forEach((id, i) => {
    const c = byId.get(id);
    if (c && c.number !== numbers[i]) changes.push({ id, from: c.number, to: numbers[i] });
  });
  return changes;
}

/** Title of a program row from channels.listSummary (episode → "Show — Episode", movie → title). */
export function programLabel(program: unknown): string | null {
  if (!program || typeof program !== "object") return null;
  const p = program as {
    episode?: { title?: string | null; show?: { title?: string | null } | null } | null;
    movie?: { title?: string | null } | null;
  };
  if (p.episode) {
    const show = p.episode.show?.title?.trim();
    const ep = p.episode.title?.trim();
    if (show && ep && ep !== show) return `${show} — ${ep}`;
    return show || ep || null;
  }
  return p.movie?.title?.trim() || null;
}

export type ChannelStatus = "live" | "empty" | "idle";

/** live: something is on now; empty: no shows/movies; idle: has content but nothing scheduled now. */
export function channelStatus(c: FilterableChannel): ChannelStatus {
  if (channelItemCount(c) === 0) return "empty";
  if (c.currentProgram) return "live";
  return "idle";
}

export function existingGroupTitles(channels: readonly Pick<FilterableChannel, "groupTitle">[]): string[] {
  const groups = new Set<string>();
  for (const c of channels) {
    const g = c.groupTitle?.trim();
    if (g) groups.add(g);
  }
  return [...groups].sort();
}

export function nextChannelNumber(channels: readonly Pick<FilterableChannel, "number">[]): number {
  if (channels.length === 0) return 1;
  return Math.max(...channels.map((c) => c.number)) + 1;
}

/** True when a keyboard event comes from a place where typing a letter must not trigger a shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== "string") return false;
  const el = target as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable) return true;
  const role = el.getAttribute?.("role");
  return role === "textbox" || role === "combobox" || role === "searchbox";
}
