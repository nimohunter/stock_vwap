/**
 * Quota guard for on-demand FlashAlpha refreshes (free key: 5 queries per day).
 *
 * The nightly CI job uses 1 query per day. The Refresh button may use at most
 * DAILY_CAP more, and at most one per MIN_INTERVAL_MS per symbol.
 *
 * Warning: the state lives in server memory. Locally that is one process, so the
 * cap is exact. On Vercel each server instance has its own memory and a cold start
 * resets it, so the cap there is per instance, not exact. FlashAlpha's own limit
 * still applies: when it refuses (HTTP 429), the route reports "quota used up" and stops
 * calling until FlashAlpha's reset time. FlashAlpha resets the quota at 00:00 UTC
 * (verified from its 429 answer on 2026-12-04), so the day boundary here is the UTC date.
 */
export const MIN_INTERVAL_MS = 30 * 60 * 1000;
export const DAILY_CAP = 3;

export interface RefreshLedger {
  /** UTC date (YYYY-MM-DD) the counter belongs to. */
  day: string;
  count: number;
  /** Last successful or attempted call per symbol, Unix ms. */
  lastAt: Record<string, number>;
}

export type RefreshDecision =
  | { ok: true }
  | { ok: false; reason: 'interval'; nextAt: number }
  | { ok: false; reason: 'daily-cap'; nextAt: number };

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const nextUtcMidnight = (ms: number) => Date.parse(utcDay(ms) + 'T00:00:00Z') + 86400000;

/** Result of one press of Refresh, for the options panel. */
export type OptionsRefreshStatus =
  /** remaining: FlashAlpha's x-ratelimit-remaining header (requests left today), if sent. */
  | { status: 'refreshed'; remaining: number | null }
  | { status: 'throttled'; nextAt: number }
  | { status: 'daily-cap'; nextAt: number }
  /** resetAt: Unix ms when FlashAlpha's quota resets, if known. */
  | { status: 'quota'; resetAt: number | null }
  | { status: 'locked' | 'denied' | 'off' | 'not-entitled' }
  | { status: 'error'; message: string };

export const emptyLedger = (): RefreshLedger => ({ day: '', count: 0, lastAt: {} });

export function decideRefresh(ledger: RefreshLedger, symbol: string, now: number): RefreshDecision {
  const count = ledger.day === utcDay(now) ? ledger.count : 0;
  if (count >= DAILY_CAP) return { ok: false, reason: 'daily-cap', nextAt: nextUtcMidnight(now) };
  const last = ledger.lastAt[symbol];
  if (last !== undefined && now - last < MIN_INTERVAL_MS) {
    return { ok: false, reason: 'interval', nextAt: last + MIN_INTERVAL_MS };
  }
  return { ok: true };
}

/** Record one FlashAlpha call (counted whether it succeeds or fails: a failed call may still use quota). */
export function recordRefresh(ledger: RefreshLedger, symbol: string, now: number): RefreshLedger {
  const day = utcDay(now);
  return {
    day,
    count: (ledger.day === day ? ledger.count : 0) + 1,
    lastAt: { ...ledger.lastAt, [symbol]: now },
  };
}
