import { describe, it, expect } from 'vitest';
import { DailyBar } from './bars';
import { LevelZone } from './keyLevels';
import { extensionFromEma20, highVolumeAnchor, trendRegime, upDownVolumeRatio, volumeProfile } from './marketStructure';
import { evaluateTrade, exampleStopTarget, TradeContext, validateTrade } from './tradePlan';

function bar(i: number, o: number, h: number, l: number, c: number, v: number): DailyBar {
  const date = new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10);
  return { date, open: o, high: h, low: l, close: c, volume: v };
}
const flat = (n: number, price = 100, range = 1, vol = 1000) =>
  Array.from({ length: n }, (_, i) => bar(i, price, price + range, price - range, price, vol));

const zone = (price: number, label = `Z${price}`): LevelZone => ({
  price,
  low: price,
  high: price,
  levels: [{ price, label, group: 'ma' }],
  distPct: 0,
  distAtr: null,
  side: 'support',
});

const ctx = (over: Partial<TradeContext> = {}): TradeContext => ({
  zones: [],
  atr: 10,
  ema20: 100,
  regime: 'bullish',
  lastDate: '2026-12-03',
  earningsDate: null,
  ...over,
});

describe('volumeProfile', () => {
  it('puts the POC where most volume traded', () => {
    // 19 quiet days spread over 90–110, one huge day pinned at 100–101.
    const bars = [...Array.from({ length: 19 }, (_, i) => bar(i, 100, 110, 90, 100, 100)), bar(19, 100, 101, 100, 100.5, 100000)];
    const vp = volumeProfile(bars, 20, 40)!;
    expect(vp.poc).toBeGreaterThanOrEqual(100);
    expect(vp.poc).toBeLessThanOrEqual(101);
    expect(vp.val).toBeLessThanOrEqual(vp.poc);
    expect(vp.vah).toBeGreaterThanOrEqual(vp.poc);
  });

  it('value area holds at least 70% of the range for a uniform profile', () => {
    const vp = volumeProfile(flat(20, 100, 10), 20, 40)!;
    expect(vp.vah - vp.val).toBeGreaterThanOrEqual(0.7 * 20 - 1e-9);
  });

  it('returns null without a price range', () => {
    expect(volumeProfile(flat(20, 100, 0))).toBeNull();
  });
});

describe('upDownVolumeRatio', () => {
  it('divides up-day volume by down-day volume', () => {
    const bars = [bar(0, 10, 11, 9, 11, 300), bar(1, 11, 12, 10, 10, 100), bar(2, 10, 11, 9, 10, 100)];
    // Day 2 closes equal to open → counts as up (skill rule: close >= open).
    expect(upDownVolumeRatio(bars, 10)).toBeCloseTo(4);
  });

  it('is null when there are no down days', () => {
    expect(upDownVolumeRatio(flat(10))).toBeNull();
  });
});

describe('highVolumeAnchor', () => {
  it('anchors on the highest-volume day of the window', () => {
    const bars = flat(30);
    bars[25] = { ...bars[25], volume: 99999 };
    expect(highVolumeAnchor(bars, 20)!.date).toBe(bars[25].date);
  });
});

describe('trendRegime / extensionFromEma20', () => {
  it('classifies a steady uptrend as strong bullish', () => {
    const bars = Array.from({ length: 260 }, (_, i) => bar(i, 50 + i, 51 + i, 49 + i, 50 + i, 1000));
    expect(trendRegime(bars)!.regime).toBe('strong bullish');
    expect(extensionFromEma20(bars)!).toBeGreaterThan(0);
  });

  it('classifies a steady downtrend as strong bearish', () => {
    const bars = Array.from({ length: 260 }, (_, i) => bar(i, 400 - i, 401 - i, 399 - i, 400 - i, 1000));
    expect(trendRegime(bars)!.regime).toBe('strong bearish');
  });

  it('needs 200 bars', () => {
    expect(trendRegime(flat(199))).toBeNull();
  });
});

describe('validateTrade', () => {
  it('rejects a long stop above the entry and a short stop below it', () => {
    expect(validateTrade({ entry: 100, stop: 101, target: 110 })).toMatch(/below the entry/);
    expect(validateTrade({ entry: 100, stop: 99, target: 90 })).toMatch(/above the entry/);
  });

  it('rejects non-positive numbers and target == entry', () => {
    expect(validateTrade({ entry: NaN, stop: 90, target: 110 })).toMatch(/Entry/);
    expect(validateTrade({ entry: 100, stop: 90, target: 100 })).toMatch(/differ/);
  });
});

describe('evaluateTrade', () => {
  it('computes R:R, breakeven, ATR multiples, size and EV', () => {
    const p = evaluateTrade({ entry: 100, stop: 90, target: 120, riskUsd: 500 }, ctx())!;
    expect(p.direction).toBe('long');
    expect(p.rr).toBeCloseTo(2);
    expect(p.breakevenWinRate).toBeCloseTo(1 / 3);
    expect(p.stopAtr).toBeCloseTo(1);
    expect(p.targetAtr).toBeCloseTo(2);
    expect(p.shares).toBe(50);
    expect(p.notional).toBe(5000);
    // 50% win rate at 2R: 0.5 × 2 − 0.5 = +0.5R
    expect(p.evByWinRate.find((e) => e.winRate === 0.5)!.evR).toBeCloseTo(0.5);
  });

  it('handles a short trade', () => {
    const p = evaluateTrade({ entry: 100, stop: 105, target: 90 }, ctx({ regime: 'bearish' }))!;
    expect(p.direction).toBe('short');
    expect(p.rr).toBeCloseTo(2);
    expect(p.shares).toBeNull();
  });

  it('flags a stop inside daily noise', () => {
    const p = evaluateTrade({ entry: 100, stop: 98, target: 110 }, ctx())!;
    expect(p.checks.some((c) => c.level === 'bad' && /noise/.test(c.text))).toBe(true);
  });

  it('lists obstacles before the target nearest first, and shields behind the stop', () => {
    const p = evaluateTrade(
      { entry: 100, stop: 90, target: 120 },
      ctx({ zones: [zone(115, 'far'), zone(105, 'near'), zone(95, 'shield'), zone(85, 'below stop')] }),
    )!;
    expect(p.obstacles.map((z) => z.levels[0].label)).toEqual(['near', 'far']);
    expect(p.shields.map((z) => z.levels[0].label)).toEqual(['shield']);
    expect(p.checks.some((c) => c.level === 'warn' && /near/.test(c.text))).toBe(true);
  });

  it('warns when nothing protects the stop', () => {
    const p = evaluateTrade({ entry: 100, stop: 90, target: 120 }, ctx())!;
    expect(p.checks.some((c) => c.level === 'warn' && /No key level between the stop/.test(c.text))).toBe(true);
  });

  it('warns about chasing and trading against the trend', () => {
    const p = evaluateTrade({ entry: 120, stop: 110, target: 140 }, ctx({ ema20: 100, regime: 'strong bearish' }))!;
    expect(p.checks.some((c) => /chasing/.test(c.text))).toBe(true);
    expect(p.checks.some((c) => /against the SMA 50\/200 trend/.test(c.text))).toBe(true);
  });

  it('flags earnings inside the hold window only', () => {
    const inside = evaluateTrade({ entry: 100, stop: 90, target: 120, holdDays: 20 }, ctx({ earningsDate: '2026-12-17' }))!;
    expect(inside.checks.some((c) => c.level === 'bad' && /Earnings on 2026-12-17 \(14 days/.test(c.text))).toBe(true);
    const outside = evaluateTrade({ entry: 100, stop: 90, target: 120, holdDays: 10 }, ctx({ earningsDate: '2026-12-17' }))!;
    expect(outside.checks.some((c) => c.level === 'bad')).toBe(false);
  });

  it('returns null for invalid inputs', () => {
    expect(evaluateTrade({ entry: 100, stop: 110, target: 120 }, ctx())).toBeNull();
  });
});

describe('exampleStopTarget', () => {
  it('puts a long stop below and target above, 1.5 / 3 ATR away', () => {
    expect(exampleStopTarget(100, 10, 'long')).toEqual({ stop: 85, target: 130 });
  });

  it('mirrors the levels for a short', () => {
    const p = exampleStopTarget(100, 10, 'short');
    expect(p).toEqual({ stop: 115, target: 70 });
    expect(validateTrade({ entry: 100, ...p })).toBeNull();
  });

  it('keeps a short target above 0 when the ATR is very large', () => {
    const p = exampleStopTarget(10, 5, 'short');
    expect(p.target).toBe(5);
    expect(validateTrade({ entry: 10, ...p })).toBeNull();
  });
});
