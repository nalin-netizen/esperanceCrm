/**
 * Lightweight request/operation timing helpers.
 * Logs only aggregate durations when EOS_PERF_LOG=1 or above slow threshold;
 * never logs tokens, passwords, emails, or record payloads.
 */
import { performance } from "node:perf_hooks";

const DEFAULT_SLOW_THRESHOLD_MS = 250;

export async function withTiming<T>(
  label: string,
  fn: () => Promise<T>,
  options: { slowThresholdMs?: number } = {}
): Promise<{ result: T; durationMs: number }> {
  const start = performance.now();
  const result = await fn();
  const durationMs = Number((performance.now() - start).toFixed(2));
  const threshold = options.slowThresholdMs ?? DEFAULT_SLOW_THRESHOLD_MS;

  if (process.env.EOS_PERF_LOG === "1" || durationMs >= threshold) {
    console.info(`[perf] ${label} duration_ms=${durationMs}`);
  }
  return { result, durationMs };
}
