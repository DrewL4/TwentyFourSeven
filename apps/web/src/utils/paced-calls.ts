/**
 * The bundled nginx rate-limits /rpc to about 10 requests a second per client, so client-side
 * loops of mutations (bulk edit, bulk delete, duplicate) run one at a time with a small gap and
 * retry briefly when a call is refused, instead of firing all at once.
 */
export const PACE_GAP_MS = 120;
export const RETRY_DELAYS_MS = [1200, 2400, 4800];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withRetry<T>(fn: () => Promise<T>, delays: readonly number[] = RETRY_DELAYS_MS, wait = sleep): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= delays.length) throw err;
      await wait(delays[attempt]);
    }
  }
}

export interface PacedResult<K> {
  done: K[];
  failed: K[];
}

/** Runs `run` for each key in order, one at a time, with retries. Never throws. */
export async function runPaced<K>(
  keys: readonly K[],
  run: (key: K) => Promise<unknown>,
  { gapMs = PACE_GAP_MS, delays = RETRY_DELAYS_MS, wait = sleep }: { gapMs?: number; delays?: readonly number[]; wait?: (ms: number) => Promise<void> } = {},
): Promise<PacedResult<K>> {
  const out: PacedResult<K> = { done: [], failed: [] };
  for (let i = 0; i < keys.length; i++) {
    if (i > 0 && gapMs > 0) await wait(gapMs);
    try {
      await withRetry(() => run(keys[i]), delays, wait);
      out.done.push(keys[i]);
    } catch {
      out.failed.push(keys[i]);
    }
  }
  return out;
}
