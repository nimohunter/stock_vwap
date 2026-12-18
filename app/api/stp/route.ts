import { NextRequest, NextResponse } from 'next/server';
import { loadLocalBars } from '@/app/lib/localData';
import { loadFundamentals } from '@/app/lib/fundamentalsData';
import { evaluateStp, STP_BENCHMARK, STP_POOL, stpHistory } from '@/app/lib/stp';

/** STP V1.0 Setup A check on the last daily bar. Local data only; no upstream calls. */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });
  // STP is defined for large tech stocks only; ETFs such as VOO or GLD get no check.
  if (!STP_POOL.includes(symbol)) return NextResponse.json({ symbol, stp: null, history: null });
  try {
    const earnings = loadFundamentals(symbol)?.earnings;
    const earningsDates = [earnings?.upcoming?.date, ...(earnings?.past ?? []).map((e) => e.date)].filter(
      (d): d is string => !!d,
    );
    const bars = loadLocalBars(symbol);
    const qqq = loadLocalBars(STP_BENCHMARK);
    return NextResponse.json(
      { symbol, stp: evaluateStp(bars, qqq, earningsDates), history: stpHistory(bars, qqq, earningsDates) },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600' } },
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
