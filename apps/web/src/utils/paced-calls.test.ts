import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runPaced, withRetry } from "./paced-calls";

const noWait = async () => {};

describe("runPaced", () => {
  it("runs one call at a time, in order, with a gap between calls", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const order: number[] = [];
    const waits: number[] = [];
    const out = await runPaced([1, 2, 3], async (k) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      order.push(k);
      inFlight--;
    }, { gapMs: 50, wait: async (ms) => { waits.push(ms); } });
    assert.deepEqual(order, [1, 2, 3]);
    assert.equal(maxInFlight, 1);
    assert.deepEqual(waits, [50, 50]);
    assert.deepEqual(out, { done: [1, 2, 3], failed: [] });
  });

  it("retries a refused call and reports keys that keep failing", async () => {
    const tries = new Map<string, number>();
    const out = await runPaced(["ok", "flaky", "dead"], async (k) => {
      const n = (tries.get(k) ?? 0) + 1;
      tries.set(k, n);
      if (k === "dead" || (k === "flaky" && n < 3)) throw new Error("503");
    }, { gapMs: 0, delays: [1, 1, 1], wait: noWait });
    assert.deepEqual(out, { done: ["ok", "flaky"], failed: ["dead"] });
    assert.equal(tries.get("flaky"), 3);
    assert.equal(tries.get("dead"), 4);
  });
});

describe("withRetry", () => {
  it("returns the first success and rethrows after the last delay", async () => {
    let n = 0;
    assert.equal(await withRetry(async () => (++n < 2 ? Promise.reject(new Error("x")) : "v"), [1], noWait), "v");
    await assert.rejects(withRetry(async () => { throw new Error("nope"); }, [1, 1], noWait), /nope/);
  });
});
