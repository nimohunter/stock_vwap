import { NextRequest, NextResponse } from 'next/server';
import { loadLocalBars } from '@/app/lib/localData';
import { loadFundamentals } from '@/app/lib/fundamentalsData';
import { evaluateStp, STP_BENCHMARK, STP_POOL } from '@/app/lib/stp';

/** STP V1.0 Setup A check on the last daily bar. Local data only; no upstream calls. */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });
  // STP is defined for large tech stocks only; ETFs such as VOO or GLD get no check.
  if (!STP_POOL.includes(symbol)) return NextResponse.json({ symbol, stp: null });
  try {
    const earningsDate = loadFundamentals(symbol)?.earnings.upcoming?.date ?? null;
    const stp = evaluateStp(loadLocalBars(symbol), loadLocalBars(STP_BENCHMARK), earningsDate);
    return NextResponse.json(
      { symbol, stp },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600' } },
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
