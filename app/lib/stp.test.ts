import { describe, it, expect } from 'vitest';
import { DailyBar } from './bars';
import { addWeekdays, evaluateStp, STP, StpPlan, stpSize } from './stp';

/** Weekday dates starting Mon 2026-01-05. */
function dates(n: number): string[] {
  const out: string[] = [];
  let d = '2026-01-02'; // Friday, so the first weekday added is Monday
  for (let k = 0; k < n; k++) out.push((d = addWeekdays(d, 1)));
  return out;
}
const bar = (date: string, close: number, high = close + 1, low = close - 1): DailyBar => ({
  date, open: close, high, low, close, volume: 1000,
});

/** 80 rising bars, then T−3 … T as a textbook Setup A. Closes: …, 180 (T−3), 179, 178.5, 180 (T). */
function setupA(): DailyBar[] {
  const ds = dates(84);
  const bars = ds.slice(0, 81).map((d, k) => bar(d, 100 + k)); // last = T−3 at close 180
  bars.push(bar(ds[81], 179)); // T−2 down
  bars.push(bar(ds[82], 178.5)); // T−1 down
  bars.push(bar(ds[83], 180, 180.5, 178)); // T: up, close location (180−178)/(180.5−178) = 0.8
  return bars;
}
const risingQqq = (bars: DailyBar[]) => bars.map((b, k) => bar(b.date, 100 + 0.2 * k));
const fallingQqq = (bars: DailyBar[]) => bars.map((b, k) => bar(b.date, 200 - 0.5 * k));

const check = (r: ReturnType<typeof evaluateStp>, id: string) => r!.checks.find((c) => c.id === id)!;

describe('addWeekdays', () => {
  it('skips weekends', () => {
    expect(addWeekdays('2026-12-18', 1)).toBe('2026-12-21'); // Fri → Mon
    expect(addWeekdays('2026-12-17', 3)).toBe('2026-12-22'); // Thu → Tue
    expect(addWeekdays('2026-12-16', 0)).toBe('2026-12-16');
  });
});

describe('evaluateStp', () => {
  it('finds a signal when every rule passes', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars), '2027-03-20');
    expect(r!.checks.filter((c) => c.pass !== true)).toEqual([]);
    expect(r!.status).toBe('signal');
    expect(r!.date).toBe(bars[83].date);
  });

  it('builds the plan from the STP formulas', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars), null)!;
    const p = r.plan!;
    const lowest = Math.min(bars[81].low, bars[82].low, bars[83].low); // 177.5
    expect(p.refEntry).toBe(180);
    expect(p.stop).toBeCloseTo(lowest - 0.1 * p.atr, 10);
    expect(p.target).toBeCloseTo(180 + 0.8 * (180 - p.stop), 10);
    expect(p.maxEntry).toBeCloseTo(180 + 0.25 * p.atr, 10);
    expect(p.entryDate).toBe(addWeekdays(r.date, 1));
    expect(p.exitDate).toBe(addWeekdays(r.date, 3)); // entry = day 1, exit at the close of day 3
  });

  it('unknown earnings does not block the signal, but the check is marked unknown', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars), null)!;
    expect(r.status).toBe('signal');
    expect(check(r, 'earnings').pass).toBeNull();
  });

  it('blocks earnings inside the next 5 trading days, including a report on T itself', () => {
    const bars = setupA();
    const T = bars[83].date;
    for (const e of [T, addWeekdays(T, 5)]) {
      const r = evaluateStp(bars, risingQqq(bars), e)!;
      expect(check(r, 'earnings').pass).toBe(false);
      expect(r.status).toBe('none');
    }
    expect(evaluateStp(bars, risingQqq(bars), addWeekdays(T, 6))!.status).toBe('signal');
  });

  it('fails the market filter when QQQ falls', () => {
    const bars = setupA();
    const r = evaluateStp(bars, fallingQqq(bars), null)!;
    expect(check(r, 'qqq-above-ema20').pass).toBe(false);
    expect(check(r, 'qqq-ema20-up').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('cannot check the market when QQQ has no bar for T', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars).slice(0, -1), null)!;
    expect(check(r, 'qqq-above-ema20').pass).toBeNull();
    expect(r.status).toBe('none');
  });

  it('rejects a confirmation day that closes low in its range', () => {
    const bars = setupA();
    bars[83] = bar(bars[83].date, 179, 181, 178); // up close, but location (179−178)/3 = 0.33
    const r = evaluateStp(bars, risingQqq(bars), null)!;
    expect(check(r, 'confirm').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('rejects a pullback that is too shallow', () => {
    const bars = setupA();
    bars[80] = bar(bars[80].date, 180, 180.1, 179); // T−3 with a low high: 5-day high = 180.1
    bars[81] = bar(bars[81].date, 179.9);
    bars[82] = bar(bars[82].date, 179.8); // depth = (180.1 − 179.8) / ATR ≈ 0.15
    const r = evaluateStp(bars, risingQqq(bars), null)!;
    expect(check(r, 'two-down').pass).toBe(true);
    expect(check(r, 'depth').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('says "waiting" on the second down day, and names the close to beat', () => {
    const bars = setupA().slice(0, 83); // ends on T−1
    const r = evaluateStp(bars, risingQqq(bars), null)!;
    expect(r.status).toBe('waiting');
    expect(r.waiting!.closeAbove).toBe(178.5);
    expect(r.waiting!.depth).toBeGreaterThanOrEqual(STP.depthMin);
  });

  it('returns null without enough bars', () => {
    const bars = setupA().slice(0, 40);
    expect(evaluateStp(bars, risingQqq(bars), null)).toBeNull();
  });
});

describe('stpSize', () => {
  const plan = (entry: number, stop: number): StpPlan => ({
    refEntry: entry, maxEntry: entry, stop, riskPerShare: entry - stop, target: entry + 0.8 * (entry - stop),
    entryDate: '', exitDate: '', atr: 1,
  });

  it('matches the example in the STP file', () => {
    const s = stpSize(plan(100, 98.5), 50000)!;
    expect(s.shares).toBe(83);
    expect(s.riskBudget).toBe(125);
    expect(s.positionValue).toBe(8300);
    expect(s.plannedLoss).toBeCloseTo(124.5, 10);
    expect(s.plannedGain).toBeCloseTo(99.6, 10);
    expect(s.limitedBy).toBe('risk');
  });

  it('caps one stock at 20% of equity', () => {
    const s = stpSize(plan(100, 99.9), 50000)!; // risk allows 1250 shares, 20% allows 100
    expect(s.shares).toBe(100);
    expect(s.limitedBy).toBe('position');
  });

  it('rejects zero equity', () => {
    expect(stpSize(plan(100, 98.5), 0)).toBeNull();
  });
});
