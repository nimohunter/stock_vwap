import { loadLocalBars } from './localData';
import { loadFundamentals } from './fundamentalsData';
import { evaluateStp, STP_BENCHMARK, StpHistory, stpHistory, StpResult } from './stp';

/** STP check on the last bar plus every past signal, from the local daily data. Server only. */
export function loadStp(symbol: string, qqq = loadLocalBars(STP_BENCHMARK)): { stp: StpResult | null; history: StpHistory } {
  const earnings = loadFundamentals(symbol)?.earnings;
  const earningsDates = [earnings?.upcoming?.date, ...(earnings?.past ?? []).map((e) => e.date)].filter(
    (d): d is string => !!d,
  );
  const bars = loadLocalBars(symbol);
  return { stp: evaluateStp(bars, qqq, earningsDates), history: stpHistory(bars, qqq, earningsDates) };
}
