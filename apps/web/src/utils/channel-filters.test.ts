import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildRailRows,
  channelStatus,
  existingGroupTitles,
  filterChannels,
  filterCounts,
  groupChannels,
  isTypingTarget,
  matchesChannelSearch,
  moveItem,
  neighborIds,
  nextChannelNumber,
  planRenumber,
  programLabel,
  visibleChannelIds,
  type FilterableChannel,
} from "./channel-filters";
import { buildTimelineBlocks, colorIndexFor, nowOffsetPct, timelineWindow } from "./channel-schedule";

const ch = (o: Partial<FilterableChannel> & { id: string; number: number }): FilterableChannel => ({
  name: `Channel ${o.number}`,
  groupTitle: null,
  stealth: false,
  catchupEnabled: false,
  channelShowCount: 1,
  channelMovieCount: 0,
  ...o,
});

const sample = [
  ch({ id: "a", number: 1, name: "Cartoons", groupTitle: "Kids", catchupEnabled: true }),
  ch({ id: "b", number: 10, name: "Movies Plus", groupTitle: "Movies", channelShowCount: 0, channelMovieCount: 3 }),
  ch({ id: "c", number: 101, name: "Secret Lab", stealth: true }),
  ch({ id: "d", number: 2, name: "Empty One", groupTitle: "Kids", channelShowCount: 0 }),
  ch({ id: "e", number: 50, name: "Sitcoms", groupTitle: " Kids " }),
];

describe("channel search", () => {
  it("matches names case-insensitively anywhere", () => {
    assert.equal(matchesChannelSearch(sample[1], "plus"), true);
    assert.equal(matchesChannelSearch(sample[1], "MOV"), true);
    assert.equal(matchesChannelSearch(sample[1], "zzz"), false);
  });
  it("matches numbers by prefix, with or without #", () => {
    assert.deepEqual(filterChannels(sample, { search: "1" }).map((c) => c.id), ["a", "b", "c"]);
    assert.deepEqual(filterChannels(sample, { search: "#10" }).map((c) => c.id), ["b", "c"]);
    assert.deepEqual(filterChannels(sample, { search: "  " }).length, sample.length);
  });
});

describe("filter chips", () => {
  it("filters empty / catchup / stealth", () => {
    assert.deepEqual(filterChannels(sample, { filter: "empty" }).map((c) => c.id), ["d"]);
    assert.deepEqual(filterChannels(sample, { filter: "catchup" }).map((c) => c.id), ["a"]);
    assert.deepEqual(filterChannels(sample, { filter: "stealth" }).map((c) => c.id), ["c"]);
    assert.equal(filterChannels(sample, { filter: "all" }).length, 5);
  });
  it("combines search and filter", () => {
    assert.deepEqual(filterChannels(sample, { filter: "empty", search: "one" }).map((c) => c.id), ["d"]);
    assert.deepEqual(filterChannels(sample, { filter: "empty", search: "cart" }).map((c) => c.id), []);
  });
  it("counts each chip", () => {
    assert.deepEqual(filterCounts(sample), { all: 5, empty: 1, catchup: 1, stealth: 1 });
  });
});

describe("grouping", () => {
  it("groups by trimmed groupTitle, ordered by lowest number, Ungrouped last", () => {
    const groups = groupChannels(sample);
    assert.deepEqual(groups.map((g) => g.label), ["Kids", "Movies", "Ungrouped"]);
    assert.deepEqual(groups[0].channels.map((c) => c.number), [1, 2, 50]);
  });
  it("builds rows with headers and skips collapsed groups", () => {
    const rows = buildRailRows(groupChannels(sample), new Set(["Movies"]));
    assert.deepEqual(
      rows.map((r) => (r.kind === "header" ? `[${r.label}${r.collapsed ? "+" : ""}]` : r.channel.id)),
      ["[Kids]", "a", "d", "e", "[Movies+]", "[Ungrouped]", "c"],
    );
    assert.deepEqual(visibleChannelIds(rows), ["a", "d", "e", "c"]);
  });
  it("hides headers when nobody uses groups", () => {
    const rows = buildRailRows(groupChannels([ch({ id: "x", number: 3 }), ch({ id: "y", number: 1 })]), new Set());
    assert.deepEqual(rows.map((r) => r.kind), ["channel", "channel"]);
    assert.deepEqual(visibleChannelIds(rows), ["y", "x"]);
  });
  it("lists existing group titles", () => {
    assert.deepEqual(existingGroupTitles(sample), ["Kids", "Movies"]);
  });
});

describe("navigation and reorder", () => {
  it("finds prev/next", () => {
    assert.deepEqual(neighborIds(["a", "b", "c"], "b"), { prevId: "a", nextId: "c" });
    assert.deepEqual(neighborIds(["a", "b", "c"], "a"), { prevId: null, nextId: "b" });
    assert.deepEqual(neighborIds(["a", "b", "c"], "zz"), { prevId: null, nextId: null });
    assert.deepEqual(neighborIds(["a"], null), { prevId: null, nextId: null });
  });
  it("moves items without mutating", () => {
    const list = ["a", "b", "c", "d"];
    assert.deepEqual(moveItem(list, 0, 2), ["b", "c", "a", "d"]);
    assert.deepEqual(moveItem(list, 3, 0), ["d", "a", "b", "c"]);
    assert.deepEqual(moveItem(list, 1, 9), list);
    assert.deepEqual(list, ["a", "b", "c", "d"]);
  });
  it("plans a renumber that keeps the same numbers (gaps stay)", () => {
    const chans = [{ id: "a", number: 100 }, { id: "b", number: 101 }, { id: "c", number: 205 }];
    assert.deepEqual(planRenumber(chans, ["c", "a", "b"]), [
      { id: "c", from: 205, to: 100 },
      { id: "a", from: 100, to: 101 },
      { id: "b", from: 101, to: 205 },
    ]);
    assert.deepEqual(planRenumber(chans, ["a", "b", "c"]), []);
  });
  it("next channel number", () => {
    assert.equal(nextChannelNumber([]), 1);
    assert.equal(nextChannelNumber(sample), 102);
  });
});

describe("status and labels", () => {
  it("derives status dots", () => {
    assert.equal(channelStatus(sample[3]), "empty");
    assert.equal(channelStatus({ ...sample[0], currentProgram: { id: "p" } }), "live");
    assert.equal(channelStatus(sample[0]), "idle");
  });
  it("labels programs", () => {
    assert.equal(programLabel({ episode: { title: "Pilot", show: { title: "Lost" } } }), "Lost — Pilot");
    assert.equal(programLabel({ episode: { title: "Lost", show: { title: "Lost" } } }), "Lost");
    assert.equal(programLabel({ movie: { title: "Sintel" } }), "Sintel");
    assert.equal(programLabel(null), null);
  });
  it("detects typing targets for keyboard shortcuts", () => {
    const el = (tagName: string, extra: Record<string, unknown> = {}) =>
      ({ tagName, isContentEditable: false, getAttribute: () => null, ...extra }) as unknown as EventTarget;
    assert.equal(isTypingTarget(el("INPUT")), true);
    assert.equal(isTypingTarget(el("TEXTAREA")), true);
    assert.equal(isTypingTarget(el("DIV", { isContentEditable: true })), true);
    assert.equal(isTypingTarget(el("BUTTON", { getAttribute: () => "combobox" })), true);
    assert.equal(isTypingTarget(el("BUTTON")), false);
    assert.equal(isTypingTarget(null), false);
  });
});

describe("schedule timeline", () => {
  const ws = new Date("2026-12-10T10:00:00Z");
  const we = new Date("2026-12-10T12:00:00Z");
  const p = (id: string, start: string, minutes: number, show?: string) => ({
    id,
    startTime: start,
    duration: minutes * 60_000,
    ...(show ? { episode: { title: `${show} ep`, seasonNumber: 1, episodeNumber: 2, show: { title: show } } } : { movie: { title: id, year: 2008 } }),
  });
  it("clips to the window, sorts, dedupes and positions blocks", () => {
    const blocks = buildTimelineBlocks(
      [p("b", "2026-12-10T10:30:00Z", 30, "Lost"), p("a", "2026-12-10T09:45:00Z", 30, "Lost"), p("b", "2026-12-10T10:30:00Z", 30, "Lost"), p("late", "2026-12-10T13:00:00Z", 30)],
      ws, we, new Date("2026-12-10T10:40:00Z"),
    );
    assert.deepEqual(blocks.map((b) => b.id), ["a", "b"]);
    assert.equal(blocks[0].leftPct, 0);
    assert.equal(Math.round(blocks[0].widthPct * 100) / 100, 12.5); // 15 of 120 min
    assert.equal(blocks[1].leftPct, 25);
    assert.equal(blocks[1].isNow, true);
    assert.equal(blocks[1].subtitle, "S1E2 · Lost ep");
    assert.equal(blocks[0].colorIndex, blocks[1].colorIndex);
  });
  it("never draws overlapping blocks", () => {
    const blocks = buildTimelineBlocks([p("x", "2026-12-10T10:00:00Z", 60), p("y", "2026-12-10T10:30:00Z", 60)], ws, we);
    assert.equal(blocks[1].leftPct, 50);
    assert.equal(blocks[1].widthPct, 25);
  });
  it("window, now marker and colors", () => {
    const w = timelineWindow(new Date("2026-12-10T10:42:13Z"), 24);
    assert.equal(w.end.getTime() - w.start.getTime(), 24 * 3_600_000);
    assert.equal(w.start.getMinutes(), 0);
    assert.equal(nowOffsetPct(new Date("2026-12-10T11:00:00Z"), ws, we), 50);
    assert.equal(nowOffsetPct(new Date("2026-12-10T13:00:00Z"), ws, we), null);
    assert.equal(colorIndexFor("Lost"), colorIndexFor("Lost"));
    assert.ok(colorIndexFor("Lost") < 8);
  });
});
