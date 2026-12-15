import type { RetentionLimits, Store } from "./store.js";

const hour = 3_600_000;

/** Purges the store now, and then every hour until stopped. */
export function startRetention(store: Store, limits: RetentionLimits): { stop(): void } {
  store.purge(limits);
  const timer = setInterval(() => store.purge(limits), hour);
  return { stop: () => clearInterval(timer) };
}
