// Waiting without a time limit: a slow machine never fails a test; a hang is the CI job's `timeout-minutes` to catch.
import { vi } from 'vitest';

/** Polls until `check` stops throwing. vitest's own default gives up after 1 s; this is the longest a timer can wait. */
export const until = <T>(check: () => T | Promise<T>): Promise<T> => vi.waitFor(check, { timeout: 2 ** 31 - 1, interval: 10 });

/** `run`, remembering each call: `idle` resolves once every one has settled, the ones they started in turn included. */
export function tracked<A extends unknown[], R>(run: (...args: A) => Promise<R>) {
  const runs: Promise<unknown>[] = [];
  return {
    run: (...args: A): Promise<R> => {
      const result = run(...args);
      runs.push(result.catch(() => undefined));
      return result;
    },
    idle: async (): Promise<void> => {
      for (let seen = -1; seen !== runs.length;) {
        seen = runs.length;
        await Promise.all(runs);
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}
