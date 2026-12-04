/**
 * Price/volume structure metrics adapted from the "trade-plan-griller" skill
 * (scripts/quant_recon.py), computed from this project's local DAILY bars.
 *
 * The skill uses 1-hour bars. We only store daily bars, so the volume profile here
 * spreads each day's volume evenly across that day's high–low range. That is an
 * approximation: it cannot see where inside the day the volume actually traded.
 */
import { DailyBar } from './bars';
import { atrSeries, lastVal } from './indicators';
import { computeAnchoredVwapBands, computeEMA, computeSMA } from './vwap';

export interface VolumeProfile {
  /** Point of control: centre of the price bin with the most volume. */
  poc: number;
  /** Value area high / low: the bin range around the POC that holds `valueAreaPct` of the volume. */
  vah: number;
  val: number;
  lookback: number;
}

/**
 * Volume profile over the last `lookback` bars. Each bar's volume is split across the
 * bins its high–low range overlaps, in proportion to the overlap. The value area grows
 * from the POC one bin at a time toward the side with more volume (ties go up), as in
 * the skill.
 */
export function volumeProfile(
  bars: DailyBar[],
  lookback = 20,
  bins = 40,
  valueAreaPct = 0.7,
): VolumeProfile | null {
  const slice = bars.slice(-lookback).filter((b) => b.volume > 0);
  if (slice.length === 0) return null;
  const lo = Math.min(...slice.map((b) => b.low));
  const hi = Math.max(...slice.map((b) => b.high));
  if (!(hi > lo)) return null;

  const width = (hi - lo) / bins;
  const edge = (k: number) => lo + k * width;
  const vol = new Array<number>(bins).fill(0);
  for (const b of slice) {
    if (b.high <= b.low) {
      // A bar without a range puts all its volume into the bin that holds its close.
      vol[Math.min(bins - 1, Math.max(0, Math.floor((b.close - lo) / width)))] += b.volume;
      continue;
    }
    for (let k = 0; k < bins; k++) {
      const overlap = Math.min(edge(k + 1), b.high) - Math.max(edge(k), b.low);
      if (overlap > 0) vol[k] += (b.volume * overlap) / (b.high - b.low);
    }
  }

  let poc = 0;
  for (let k = 1; k < bins; k++) if (vol[k] > vol[poc]) poc = k;

  const total = vol.reduce((s, v) => s + v, 0);
  let captured = vol[poc];
  let loIdx = poc;
  let hiIdx = poc;
  while (captured < total * valueAreaPct && (loIdx > 0 || hiIdx < bins - 1)) {
    const nextLo = loIdx > 0 ? vol[loIdx - 1] : -1;
    const nextHi = hiIdx < bins - 1 ? vol[hiIdx + 1] : -1;
    if (nextHi >= nextLo) captured += vol[++hiIdx];
    else captured += vol[--loIdx];
  }

  return { poc: (edge(poc) + edge(poc + 1)) / 2, vah: edge(hiIdx + 1), val: edge(loIdx), lookback };
}

/** Volume on up days (close ≥ open) ÷ volume on down days over the last `lookback` bars. */
export function upDownVolumeRatio(bars: DailyBar[], lookback = 10): number | null {
  let up = 0;
  let down = 0;
  for (const b of bars.slice(-lookback)) {
    if (b.close >= b.open) up += b.volume;
    else down += b.volume;
  }
  return down > 0 ? up / down : null;
}

/** The highest-volume bar of the last `lookback` bars and the anchored VWAP from that day. */
export function highVolumeAnchor(bars: DailyBar[], lookback = 20): { date: string; volume: number; vwap: number } | null {
  const slice = bars.slice(-lookback);
  if (slice.length === 0) return null;
  const top = slice.reduce((a, b) => (b.volume > a.volume ? b : a));
  const bands = computeAnchoredVwapBands(bars, top.date);
  if (bands.length === 0) return null;
  return { date: top.date, volume: top.volume, vwap: bands[bands.length - 1].vwap };
}

export type TrendRegime = 'strong bullish' | 'bullish' | 'strong bearish' | 'bearish' | 'transition';

/**
 * The skill's 1D regime: SMA 50 / SMA 200 define the trend, EMA 20 adds the "strong" grade.
 * Stricter than the sentiment engine's regime, which is a vote count.
 */
export function trendRegime(bars: DailyBar[]): { regime: TrendRegime; ema20: number; sma50: number; sma200: number } | null {
  const last = (s: { value: number }[]) => (s.length ? s[s.length - 1].value : null);
  const ema20 = last(computeEMA(bars, 20));
  const sma50 = last(computeSMA(bars, 50));
  const sma200 = last(computeSMA(bars, 200));
  if (ema20 === null || sma50 === null || sma200 === null) return null;
  const p = bars[bars.length - 1].close;
  let regime: TrendRegime;
  if (p > ema20 && ema20 > sma50 && sma50 > sma200) regime = 'strong bullish';
  else if (p > sma50 && p > sma200) regime = 'bullish';
  else if (p < ema20 && ema20 < sma50 && sma50 < sma200) regime = 'strong bearish';
  else if (p < sma50 && p < sma200) regime = 'bearish';
  else regime = 'transition';
  return { regime, ema20, sma50, sma200 };
}

/** (close − EMA 20) ÷ ATR 14. Beyond ±1.5 the skill flags chasing / mean-reversion risk. */
export function extensionFromEma20(bars: DailyBar[]): number | null {
  const ema = computeEMA(bars, 20);
  const atr = lastVal(atrSeries(bars, 14));
  if (!ema.length || atr === null || atr <= 0) return null;
  return (bars[bars.length - 1].close - ema[ema.length - 1].value) / atr;
}
