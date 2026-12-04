import { NextRequest, NextResponse } from 'next/server';
import { parseYahooChart } from '@/app/lib/liveQuote';
import tickers from '@/app/lib/tickers.json';

// Always run on request: this route exists to bypass every cache.
export const dynamic = 'force-dynamic';

const ALLOWED = new Set<string>(tickers);

/**
 * On-demand latest price from Yahoo's 1-minute chart including pre/post-market bars.
 * Only called when the page loads or the user presses Refresh; nothing is written to disk.
 */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });
  // Fixed universe only: this route calls an outside service, so it must not proxy arbitrary input.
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
    const quote = parseYahooChart(await res.json(), Date.now());
    return NextResponse.json({ quote }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
