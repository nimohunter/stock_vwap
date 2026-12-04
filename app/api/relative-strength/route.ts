import { NextRequest, NextResponse } from 'next/server';
import { loadLocalBars } from '@/app/lib/localData';
import { computeRelativeStrength, RS_DEFAULTS } from '@/app/lib/relativeStrength';
import sectorBenchmarks from '@/app/lib/sectorBenchmarks.json';

// Optional second benchmark per stock: its own sector ETF (e.g. MU → SMH), so
// "the stock is weak" can be told apart from "its whole sector is weak".
// Every value must also be listed in sectors.json, which is what gets fetched.
const SECTOR_BENCHMARKS: Record<string, string> = sectorBenchmarks;

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol')?.toUpperCase();
  if (!symbol) return NextResponse.json({ error: 'symbol required' }, { status: 400 });

  const benchmark = RS_DEFAULTS.benchmark;
  const sectorBenchmark = SECTOR_BENCHMARKS[symbol] ?? null;
  try {
    const stockBars = symbol === benchmark ? null : loadLocalBars(symbol);
    // RS against itself is meaningless — the client hides the badge on null.
    const rs = stockBars ? computeRelativeStrength(stockBars, loadLocalBars(benchmark)) : null;
    // Only the readouts are shown for the sector line; its episode events are not drawn on the chart.
    const sectorFull =
      stockBars && sectorBenchmark
        ? computeRelativeStrength(stockBars, loadLocalBars(sectorBenchmark), { ...RS_DEFAULTS, benchmark: sectorBenchmark })
        : null;
    const sectorRs = sectorFull ? { ...sectorFull, events: [] } : null;
    return NextResponse.json(
      { symbol, benchmark, rs, sectorBenchmark, sectorRs },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=600' } }
    );
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
