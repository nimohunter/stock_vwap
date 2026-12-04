import { describe, it, expect } from 'vitest';
import { DailyBar } from './bars';
import { clusterLevels, collectLevels, computeKeyLevels, KeyLevel } from './keyLevels';
import sectorBenchmarks from './sectorBenchmarks.json';
import sectors from './sectors.json';
import tickers from './tickers.json';

function bars(closes: number[], range = 1): DailyBar[] {
  return closes.map((close, i) => ({
    date: new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10),
    open: close,
    high: close + range,
    low: close - range,
    close,
    volume: 1_000_000,
  }));
}

const lvl = (price: number, label = `L${price}`): KeyLevel => ({ price, label, group: 'ma' });

describe('clusterLevels', () => {
  it('merges neighbours closer than the gap and keeps far ones apart', () => {
    const zones = clusterLevels([lvl(105), lvl(100), lvl(100.5), lvl(110)], 1);
    expect(zones.map((z) => z.map((l) => l.price))).toEqual([[100, 100.5], [105], [110]]);
  });

  it('chains: each level is compared with the previous one, not the zone start', () => {
    const zones = clusterLevels([lvl(100), lvl(100.8), lvl(101.6)], 1);
    expect(zones).toHaveLength(1);
  });

  it('returns no zones for no levels', () => {
    expect(clusterLevels([], 1)).toEqual([]);
  });
});

describe('collectLevels', () => {
  it('skips 52-week levels with less than a year of bars', () => {
    const labels = collectLevels(bars(Array.from({ length: 100 }, (_, i) => 100 + i))).map((l) => l.label);
    expect(labels).toContain('20-day high');
    expect(labels).not.toContain('52-week high');
    expect(labels).not.toContain('SMA 200');
  });

  it('adds options levels and drops the null ones', () => {
    const labels = collectLevels(bars(Array(30).fill(100)), { callWall: 110, putWall: null, gammaFlip: 95 }).map(
      (l) => l.label,
    );
    expect(labels).toContain('Call wall');
    expect(labels).toContain('Gamma flip');
    expect(labels).not.toContain('Put wall');
  });

  it('adds the anchored VWAP with its anchor date', () => {
    const levels = collectLevels(bars(Array(30).fill(100)), null, { vwap: 97, from: '2024-01-05' });
    expect(levels).toContainEqual({ price: 97, label: 'Anchored VWAP (2024-01-05)', group: 'vwap' });
  });
});

describe('computeKeyLevels', () => {
  it('returns null with fewer than 20 bars', () => {
    expect(computeKeyLevels(bars(Array(19).fill(100)))).toBeNull();
  });

  it('splits zones into resistance above and support below, nearest first', () => {
    // Steady uptrend to 200 → moving averages and the range low sit below the price.
    const r = computeKeyLevels(bars(Array.from({ length: 300 }, (_, i) => 50 + i * 0.5)), {
      callWall: 230,
      putWall: 180,
      gammaFlip: null,
    })!;
    expect(r.price).toBeCloseTo(199.5);
    expect(r.resistance.every((z) => z.price > r.price)).toBe(true);
    expect(r.support.every((z) => z.price < r.price)).toBe(true);
    // Nearest first: resistance ascends, support descends.
    r.resistance.slice(1).forEach((z, i) => expect(z.price).toBeGreaterThan(r.resistance[i].price));
    r.support.slice(1).forEach((z, i) => expect(z.price).toBeLessThan(r.support[i].price));
    expect(r.support.length).toBeGreaterThan(1);
    expect(r.resistance.flatMap((z) => z.levels.map((l) => l.label))).toContain('Call wall');
    expect(r.support.flatMap((z) => z.levels.map((l) => l.label))).toContain('Put wall');
  });

  it('marks a level within 0.5% of the price as at-price', () => {
    const r = computeKeyLevels(bars(Array(30).fill(100), 5), { callWall: 100.3, putWall: null, gammaFlip: null })!;
    expect(r.atPrice.flatMap((z) => z.levels.map((l) => l.label))).toContain('Call wall');
  });

  it('gives the distance in ATR units', () => {
    // Flat bars with range 5 → true range 10 → ATR 10.
    const r = computeKeyLevels(bars(Array(30).fill(100), 5), { callWall: 130, putWall: null, gammaFlip: null })!;
    const wall = r.resistance.find((z) => z.levels.some((l) => l.label === 'Call wall'))!;
    expect(r.atr).toBeCloseTo(10);
    expect(wall.distAtr).toBeCloseTo(3);
    expect(wall.distPct).toBeCloseTo(30);
  });

  it('limits each side to perSide zones', () => {
    const r = computeKeyLevels(bars(Array.from({ length: 300 }, (_, i) => 50 + i * 0.5)), null, null, { perSide: 2 })!;
    expect(r.support.length).toBeLessThanOrEqual(2);
  });
});

describe('sectorBenchmarks.json', () => {
  const map: Record<string, string> = sectorBenchmarks;
  const fetchedSectors = new Set(sectors.map((s) => s.ticker));

  it('maps only tickers that are on the page', () => {
    for (const t of Object.keys(map)) expect(tickers).toContain(t);
  });

  it('uses only sector ETFs that the data fetch downloads', () => {
    for (const b of Object.values(map)) expect(fetchedSectors.has(b)).toBe(true);
  });
});
