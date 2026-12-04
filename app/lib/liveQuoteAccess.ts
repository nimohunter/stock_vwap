/**
 * Who may receive Tiingo overnight prices.
 *
 * Tiingo's free plan is licensed for internal use only, and the Vercel site is public.
 * So on Vercel, Tiingo data goes only to a browser that sends LIVE_QUOTE_SECRET.
 *
 * - No LIVE_QUOTE_SECRET, running locally   → 'open'      (local dev keeps working without setup)
 * - No LIVE_QUOTE_SECRET, running on Vercel → 'disabled'  (fail closed: a forgotten secret never exposes data)
 * - Secret set, request sends none          → 'locked'
 * - Secret set, request sends a wrong one   → 'denied'
 * - Secret set, request sends the right one → 'granted'
 */
import { createHash, timingSafeEqual } from 'crypto';

export type OvernightAccess = 'open' | 'disabled' | 'locked' | 'denied' | 'granted';

/** Request header that carries the owner's secret. */
export const SECRET_HEADER = 'x-live-quote-secret';

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

export function overnightAccess(sent: string | null, secret: string | undefined, onVercel: boolean): OvernightAccess {
  if (!secret) return onVercel ? 'disabled' : 'open';
  if (!sent) return 'locked';
  // Compare fixed-length digests in constant time, so response timing reveals nothing about the secret.
  return timingSafeEqual(digest(sent), digest(secret)) ? 'granted' : 'denied';
}

/** Owner-only feeds (Tiingo overnight, FlashAlpha refresh) may be used. */
export const mayUseOwnerFeed = (a: OvernightAccess) => a === 'open' || a === 'granted';
