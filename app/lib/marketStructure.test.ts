import { describe, it, expect } from 'vitest';
import { DailyBar } from './bars';
import { extensionFromEma20, highVolumeAnchor, trendRegime, upDownVolumeRatio, volumeProfile } from './marketStructure';

function bar(i: number, o: number, h: number, l: number, c: number, v: number): DailyBar {
  const date = new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10);
  return { date, open: o, high: h, low: l, close: c, volume: v };
}
const flat = (n: number, price = 100, range = 1, vol = 1000) =>
  Array.from({ length: n }, (_, i) => bar(i, price, price + range, price - range, price, vol));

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
