import { NextRequest, NextResponse } from 'next/server';
import { loadOptionsSummary, OptionsSummary, parseOptionsSummary } from '@/app/lib/optionsData';
import { mayUseOwnerFeed, overnightAccess, SECRET_HEADER } from '@/app/lib/liveQuoteAccess';
import { decideRefresh, emptyLedger, OptionsRefreshStatus, recordRefresh, RefreshLedger } from '@/app/lib/optionsRefresh';
import optionsTickers from '@/app/lib/optionsTickers.json';

export const dynamic = 'force-dynamic';

const FLASHALPHA_KEY = process.env.FLASHALPHA_API_KEY;
const LIVE_QUOTE_SECRET = process.env.LIVE_QUOTE_SECRET;
const ON_VERCEL = process.env.VERCEL === '1';
const ENTITLED = new Set<string>(optionsTickers);

// Server memory only: refreshed data is never written to app/data (that would conflict
// with the nightly data commits). See optionsRefresh.ts for the quota warning.
let ledger: RefreshLedger = emptyLedger();
// After FlashAlpha answers 429, do not call it again before its reset time.
let quotaBlockedUntil = 0;

/** Unix seconds header → Unix ms, or null. */
const headerMs = (res: Response, name: string) => {
  const v = Number(res.headers.get(name));
  return Number.isFinite(v) && v > 0 ? v * 1000 : null;
};
const headerInt = (res: Response, name: string) => {
  const raw = res.headers.get(name);
  const v = raw === null ? NaN : Number(raw);
  return Number.isInteger(v) && v >= 0 ? v : null;
};
const fresh = new Map<string, OptionsSummary>();

/** The newer of the server-memory copy and the daily file. */
function current(symbol: string): OptionsSummary | null {
  const file = loadOptionsSummary(symbol);
  const mem = fresh.get(symbol) ?? null;
  if (!mem) return file;
  if (!file) return mem;
  return mem.asOf > file.asOf ? mem : file;
}

async function refresh(symbol: string, req: NextRequest): Promise<OptionsRefreshStatus> {
  if (!ENTITLED.has(symbol)) return { status: 'not-entitled' };
  const access = overnightAccess(req.headers.get(SECRET_HEADER), LIVE_QUOTE_SECRET, ON_VERCEL);
  if (!FLASHALPHA_KEY || access === 'disabled') return { status: 'off' };
  if (!mayUseOwnerFeed(access)) return { status: access === 'denied' ? 'denied' : 'locked' };

  const now = Date.now();
  if (now < quotaBlockedUntil) return { status: 'quota', resetAt: quotaBlockedUntil };
  const decision = decideRefresh(ledger, symbol, now);
  if (!decision.ok) return { status: decision.reason === 'interval' ? 'throttled' : 'daily-cap', nextAt: decision.nextAt };

  ledger = recordRefresh(ledger, symbol, now);
  try {
    const res = await fetch(`https://lab.flashalpha.com/v1/stock/${symbol.toLowerCase()}/summary`, {
      headers: { 'X-Api-Key': FLASHALPHA_KEY },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 429) {
      const resetAt = headerMs(res, 'x-ratelimit-reset');
      // Without a reset header, wait for the next UTC midnight (FlashAlpha's documented reset).
      quotaBlockedUntil = resetAt ?? Date.parse(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z') + 86400000;
      return { status: 'quota', resetAt: quotaBlockedUntil };
    }
    if (!res.ok) return { status: 'error', message: `FlashAlpha HTTP ${res.status}` };
    const parsed = parseOptionsSummary(await res.json());
    if (!parsed) return { status: 'error', message: 'unexpected FlashAlpha response' };
    fresh.set(symbol, parsed);
    return { status: 'refreshed', remaining: headerInt(res, 'x-ratelimit-remaining') };
  } catch (e) {
    return { status: 'error', message: (e as Error).message };
  }
}

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });

  if (req.nextUrl.searchParams.get('refresh') === '1') {
    // Owner-only, quota-guarded live refresh. Never cached: the answer depends on the secret header.
    const refreshStatus = await refresh(symbol, req);
    return NextResponse.json(
      { symbol, options: current(symbol), refresh: refreshStatus },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Reads the local daily cache (plus any refreshed copy in memory) — never hits the upstream API.
  return NextResponse.json(
    { symbol, options: current(symbol) },
    { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600' } }
  );
}
