import { NextRequest, NextResponse } from 'next/server';
import { LiveQuote, mergeOvernight, parseTiingo, parseYahooChart, TiingoQuote } from '@/app/lib/liveQuote';
import { mayUseOwnerFeed, overnightAccess, SECRET_HEADER } from '@/app/lib/liveQuoteAccess';
import tickers from '@/app/lib/tickers.json';

// Always run on request: this route exists to bypass every cache.
export const dynamic = 'force-dynamic';

const ALLOWED = new Set<string>(tickers);

// Optional, server-side only. Tiingo's free plan is "internal use only". On the public
// Vercel site, Tiingo data goes only to requests carrying LIVE_QUOTE_SECRET (see liveQuoteAccess.ts).
const TIINGO_KEY = process.env.TIINGO_API_KEY;
const LIVE_QUOTE_SECRET = process.env.LIVE_QUOTE_SECRET;
const ON_VERCEL = process.env.VERCEL === '1';
// Free plan: 50 requests/hour. One Tiingo call per symbol per minute at most.
const TIINGO_TTL_MS = 60_000;
const tiingoCache = new Map<string, { at: number; quote: TiingoQuote | null }>();

async function fetchTiingo(symbol: string): Promise<TiingoQuote | null> {
  const hit = tiingoCache.get(symbol);
  if (hit && Date.now() - hit.at < TIINGO_TTL_MS) return hit.quote;
  const url = `https://api.tiingo.com/tiingo/equity/intraday/?tickers=${symbol.toLowerCase()}&token=${TIINGO_KEY}`;
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/json' } });
  // Never echo the URL: it holds the token.
  if (!res.ok) throw new Error(`Tiingo HTTP ${res.status}`);
  const quote = parseTiingo(await res.json(), symbol);
  tiingoCache.set(symbol, { at: Date.now(), quote });
  return quote;
}

/**
 * On-demand latest price. Yahoo's 1-minute chart covers pre-market, regular and after-hours.
 * During the overnight session (20:00–04:00 ET), when TIINGO_API_KEY is set and the request
 * is allowed (owner secret on Vercel), the price comes from Tiingo's 24x5 feed instead.
 * Nothing is written to disk.
 */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });
  // Fixed universe only: this route calls outside services, so it must not proxy arbitrary input.
  if (!ALLOWED.has(symbol)) return NextResponse.json({ error: `unknown symbol ${symbol}` }, { status: 400 });

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=1m&range=2d&includePrePost=true`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        Accept: 'application/json',
        Referer: 'https://finance.yahoo.com/',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
    let quote: LiveQuote = parseYahooChart(await res.json(), Date.now());

    const access = overnightAccess(req.headers.get(SECRET_HEADER), LIVE_QUOTE_SECRET, ON_VERCEL);
    if (!TIINGO_KEY || access === 'disabled') {
      quote = { ...quote, overnightFeed: 'off' };
    } else if (!mayUseOwnerFeed(access)) {
      quote = { ...quote, overnightFeed: access === 'denied' ? 'denied' : 'locked' };
    } else if (quote.nowSession !== 'overnight') {
      quote = { ...quote, overnightFeed: 'idle' };
    } else {
      try {
        quote = mergeOvernight(quote, await fetchTiingo(symbol));
      } catch {
        // Keep the Yahoo price; the bar explains that the overnight feed failed.
        quote = { ...quote, overnightFeed: 'error' };
      }
    }
    return NextResponse.json({ quote }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
