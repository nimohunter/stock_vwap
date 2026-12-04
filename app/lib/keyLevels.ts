/**
 * Key price levels for one stock: every support/resistance reference the page knows
 * about, gathered into one price-sorted ladder around the last close.
 *
 * Sources: moving averages, the 1Y rolling VWAP and its ±1σ bands, an optional
 * anchored VWAP, a VWAP anchored to the highest-volume day of the last 20 sessions,
 * the 20-day volume profile (POC / value area), the options walls / gamma flip, the
 * previous day's high/low/close, and the 5-day / 20-day / 52-week range.
 * Levels closer together than `clusterPct` merge into one zone, because traders
 * treat a stack of nearby levels as a single area, not separate lines.
 */
import { DailyBar } from './bars';
import { computeEMA, computeRollingVwapBands, computeSMA } from './vwap';
import { atrSeries, lastVal } from './indicators';
import { highVolumeAnchor, volumeProfile } from './marketStructure';

export type LevelGroup = 'ma' | 'vwap' | 'volume' | 'options' | 'range';

export interface KeyLevel {
  price: number;
  label: string;
  group: LevelGroup;
}

export interface LevelZone {
  /** Midpoint of the zone's levels. */
  price: number;
  low: number;
  high: number;
  levels: KeyLevel[];
  /** (zone price / last close − 1) × 100. */
  distPct: number;
  /** Distance in ATR(14) units; null when ATR is not available. */
  distAtr: number | null;
  side: 'resistance' | 'support' | 'at-price';
}

export interface KeyLevelsResult {
  price: number;
  date: string;
  atr: number | null;
  resistance: LevelZone[]; // nearest first
  atPrice: LevelZone[];
  support: LevelZone[]; // nearest first
}

export interface OptionsLevelsInput {
  callWall: number | null;
  putWall: number | null;
  gammaFlip: number | null;
  asOf?: string;
}

export interface KeyLevelsOptions {
  /** Merge neighbouring levels whose gap is below this % of the last close. */
  clusterPct?: number;
  /** A zone within this % of the last close counts as "at price". */
  atPricePct?: number;
  /** How many zones to keep on each side. */
  perSide?: number;
}

const DEFAULTS: Required<KeyLevelsOptions> = { clusterPct: 1, atPricePct: 0.5, perSide: 6 };

const lastPoint = (s: { value: number }[]): number | null => (s.length ? s[s.length - 1].value : null);

export function collectLevels(
  bars: DailyBar[],
  options: OptionsLevelsInput | null = null,
  anchored: { vwap: number; from: string } | null = null,
): KeyLevel[] {
  const out: KeyLevel[] = [];
  const add = (price: number | null, label: string, group: LevelGroup) => {
    if (price !== null && Number.isFinite(price) && price > 0) out.push({ price, label, group });
  };

  for (const w of [20, 50, 200]) add(lastPoint(computeSMA(bars, w)), `SMA ${w}`, 'ma');
  for (const w of [50, 200]) add(lastPoint(computeEMA(bars, w)), `EMA ${w}`, 'ma');

  // Always the 1Y window, independent of the chart's VWAP period toggle.
  const bands = computeRollingVwapBands(bars, 252);
  const b = bands.length ? bands[bands.length - 1] : null;
  if (b) {
    add(b.vwap, '1Y VWAP', 'vwap');
    add(b.upper1, '1Y VWAP +1σ', 'vwap');
    add(b.lower1, '1Y VWAP −1σ', 'vwap');
  }
  if (anchored) add(anchored.vwap, `Anchored VWAP (${anchored.from})`, 'vwap');
  // Skip the automatic anchor when the user already anchored on the same day.
  const hv = highVolumeAnchor(bars, 20);
  if (hv && hv.date !== anchored?.from) add(hv.vwap, `High-volume AVWAP (${hv.date})`, 'vwap');

  const vp = volumeProfile(bars, 20);
  if (vp) {
    add(vp.poc, '20D POC', 'volume');
    add(vp.vah, '20D VAH', 'volume');
    add(vp.val, '20D VAL', 'volume');
  }

  if (options) {
    add(options.callWall, 'Call wall', 'options');
    add(options.putWall, 'Put wall', 'options');
    add(options.gammaFlip, 'Gamma flip', 'options');
  }

  // Ranges exclude nothing: the last bar's own high/low can be the 20-day extreme.
  const range = (n: number) => {
    const slice = bars.slice(-n);
    return {
      high: slice.length ? Math.max(...slice.map((x) => x.high)) : null,
      low: slice.length ? Math.min(...slice.map((x) => x.low)) : null,
    };
  };
  if (bars.length >= 2) {
    const prev = bars[bars.length - 2];
    add(prev.high, 'Prev day high', 'range');
    add(prev.low, 'Prev day low', 'range');
    add(prev.close, 'Prev day close', 'range');
  }
  if (bars.length >= 5) {
    const r5 = range(5);
    add(r5.high, '5-day high', 'range');
    add(r5.low, '5-day low', 'range');
  }
  if (bars.length >= 20) {
    const r20 = range(20);
    add(r20.high, '20-day high', 'range');
    add(r20.low, '20-day low', 'range');
  }
  if (bars.length >= 252) {
    const r252 = range(252);
    add(r252.high, '52-week high', 'range');
    add(r252.low, '52-week low', 'range');
  }
  return out;
}

/** Merge price-sorted levels into zones: a new zone starts when the gap to the previous level is ≥ gap. */
export function clusterLevels(levels: KeyLevel[], gap: number): KeyLevel[][] {
  const sorted = [...levels].sort((a, b) => a.price - b.price);
  const zones: KeyLevel[][] = [];
  for (const l of sorted) {
    const cur = zones[zones.length - 1];
    if (cur && l.price - cur[cur.length - 1].price < gap) cur.push(l);
    else zones.push([l]);
  }
  return zones;
}

export function computeKeyLevels(
  bars: DailyBar[],
  options: OptionsLevelsInput | null = null,
  anchored: { vwap: number; from: string } | null = null,
  opts: KeyLevelsOptions = {},
): KeyLevelsResult | null {
  if (bars.length < 20) return null;
  const cfg = { ...DEFAULTS, ...opts };
  const last = bars[bars.length - 1];
  const price = last.close;
  const atr = lastVal(atrSeries(bars, 14));

  const zones: LevelZone[] = clusterLevels(collectLevels(bars, options, anchored), (price * cfg.clusterPct) / 100).map(
    (levels) => {
      const low = levels[0].price;
      const high = levels[levels.length - 1].price;
      const mid = (low + high) / 2;
      const distPct = (mid / price - 1) * 100;
      // A zone that contains the price is "at price" even if its midpoint is farther away.
      const containsPrice = low <= price && price <= high;
      const side: LevelZone['side'] =
        containsPrice || Math.abs(distPct) < cfg.atPricePct ? 'at-price' : distPct > 0 ? 'resistance' : 'support';
      return { price: mid, low, high, levels, distPct, distAtr: atr ? (mid - price) / atr : null, side };
    },
  );

  return {
    price,
    date: last.date,
    atr,
    resistance: zones.filter((z) => z.side === 'resistance').slice(0, cfg.perSide),
    atPrice: zones.filter((z) => z.side === 'at-price'),
    support: zones
      .filter((z) => z.side === 'support')
      .reverse()
      .slice(0, cfg.perSide),
  };
}
