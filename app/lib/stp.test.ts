import { describe, it, expect } from 'vitest';
import { DailyBar } from './bars';
import { addWeekdays, evaluateStp, STP, STP_BREAKEVEN_WITH_COST, stpExpectancy, stpHistory, stpOrder, StpPlan } from './stp';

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
    const r = evaluateStp(bars, risingQqq(bars), ['2027-03-20']);
    expect(r!.checks.filter((c) => c.pass !== true)).toEqual([]);
    expect(r!.status).toBe('signal');
    expect(r!.date).toBe(bars[83].date);
  });

  it('builds the plan from the STP formulas', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars), [])!;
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
    const r = evaluateStp(bars, risingQqq(bars), [])!;
    expect(r.status).toBe('signal');
    expect(check(r, 'earnings').pass).toBeNull();
  });

  it('blocks earnings inside the next 5 trading days, including a report on T itself', () => {
    const bars = setupA();
    const T = bars[83].date;
    for (const e of [T, addWeekdays(T, 5)]) {
      const r = evaluateStp(bars, risingQqq(bars), [e])!;
      expect(check(r, 'earnings').pass).toBe(false);
      expect(r.status).toBe('none');
    }
    expect(evaluateStp(bars, risingQqq(bars), [addWeekdays(T, 6)])!.status).toBe('signal');
  });

  it('fails the market filter when QQQ falls', () => {
    const bars = setupA();
    const r = evaluateStp(bars, fallingQqq(bars), [])!;
    expect(check(r, 'qqq-above-ema20').pass).toBe(false);
    expect(check(r, 'qqq-ema20-up').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('cannot check the market when QQQ has no bar for T', () => {
    const bars = setupA();
    const r = evaluateStp(bars, risingQqq(bars).slice(0, -1), [])!;
    expect(check(r, 'qqq-above-ema20').pass).toBeNull();
    expect(r.status).toBe('none');
  });

  it('rejects a confirmation day that closes low in its range', () => {
    const bars = setupA();
    bars[83] = bar(bars[83].date, 179, 181, 178); // up close, but location (179−178)/3 = 0.33
    const r = evaluateStp(bars, risingQqq(bars), [])!;
    expect(check(r, 'confirm').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('rejects a pullback that is too shallow', () => {
    const bars = setupA();
    bars[80] = bar(bars[80].date, 180, 180.1, 179); // T−3 with a low high: 5-day high = 180.1
    bars[81] = bar(bars[81].date, 179.9);
    bars[82] = bar(bars[82].date, 179.8); // depth = (180.1 − 179.8) / ATR ≈ 0.15
    const r = evaluateStp(bars, risingQqq(bars), [])!;
    expect(check(r, 'two-down').pass).toBe(true);
    expect(check(r, 'depth').pass).toBe(false);
    expect(r.status).toBe('none');
  });

  it('says "waiting" on the second down day, and names the close to beat', () => {
    const bars = setupA().slice(0, 83); // ends on T−1
    const r = evaluateStp(bars, risingQqq(bars), [])!;
    expect(r.status).toBe('waiting');
    expect(r.waiting!.closeAbove).toBe(178.5);
    expect(r.waiting!.depth).toBeGreaterThanOrEqual(STP.depthMin);
  });

  it('returns null without enough bars', () => {
    const bars = setupA().slice(0, 40);
    expect(evaluateStp(bars, risingQqq(bars), [])).toBeNull();
  });
});

describe('stpOrder', () => {
  const plan = (entry: number, stop: number, maxEntry = entry + 1): StpPlan => ({
    refEntry: entry, maxEntry, stop, riskPerShare: entry - stop, target: entry + 0.8 * (entry - stop),
    entryDate: '', exitDate: '', atr: 1,
  });
  const order = (over: Partial<Parameters<typeof stpOrder>[0]> = {}) =>
    stpOrder({ plan: plan(100, 98.5), entry: 100, equity: 50000, cash: null, openPositions: 0, openRiskUsd: 0, ...over })!;

  it('matches the example in the STP file', () => {
    const o = order();
    expect(o.allowed).toBe(true);
    expect(o.shares).toBe(83);
    expect(o.riskBudget).toBe(125);
    expect(o.positionValue).toBe(8300);
    expect(o.target).toBeCloseTo(101.2, 10);
    expect(o.plannedLoss).toBeCloseTo(124.5, 10);
    expect(o.plannedGain).toBeCloseTo(99.6, 10);
    expect(o.limitedBy).toBe('risk');
  });

  it('moves the target with the real entry, and keeps the stop', () => {
    const o = order({ entry: 100.5 });
    expect(o.stop).toBe(98.5);
    expect(o.target).toBeCloseTo(100.5 + 0.8 * 2, 10);
  });

  it('cancels a gap above the limit and an entry at or below the stop', () => {
    expect(order({ entry: 101.01 }).allowed).toBe(false);
    expect(order({ entry: 98.5 }).allowed).toBe(false);
  });

  it('caps one stock at 20% of equity, and at the cash you have', () => {
    expect(order({ plan: plan(100, 99.9) }).limitedBy).toBe('position'); // risk allows 1250 shares, 20% allows 100
    const o = order({ plan: plan(100, 99.9), cash: 3000 });
    expect(o.shares).toBe(30);
    expect(o.limitedBy).toBe('cash');
  });

  it('enforces 2 positions and 0.5% total risk', () => {
    expect(order({ openPositions: 2 }).allowed).toBe(false);
    const part = order({ openPositions: 1, openRiskUsd: 200 }); // 250 − 200 = 50 left
    expect(part.riskBudget).toBe(50);
    expect(part.shares).toBe(33);
    expect(part.checks.some((c) => c.level === 'warn')).toBe(true);
    expect(order({ openPositions: 1, openRiskUsd: 250 }).allowed).toBe(false);
  });

  it('refuses when the risk per share is larger than the budget', () => {
    const o = order({ plan: plan(1000, 800), entry: 1000, equity: 10000 }); // budget $25, risk $200
    expect(o.shares).toBe(0);
    expect(o.allowed).toBe(false);
  });
});

describe('stpExpectancy', () => {
  it('matches section 7 of the STP file', () => {
    expect(stpExpectancy(0.65)).toBeCloseTo(0.12, 10);
    expect(STP_BREAKEVEN_WITH_COST).toBeCloseTo(0.5833, 4);
    expect(stpExpectancy(STP_BREAKEVEN_WITH_COST)).toBeCloseTo(0, 10);
  });
});

describe('stpHistory', () => {
  const ohlc = (date: string, o: number, h: number, l: number, c: number): DailyBar => ({ date, open: o, high: h, low: l, close: c, volume: 1000 });
  /** Setup A, then the given days after T. */
  function after(days: [number, number, number, number][]) {
    const bars = setupA();
    let d = bars[83].date;
    for (const [o, h, l, c] of days) bars.push(ohlc((d = addWeekdays(d, 1)), o, h, l, c));
    const h = stpHistory(bars, risingQqq(bars), []);
    return { h, s: h.signals.find((x) => x.date === bars[83].date)! };
  }

  it('finds the signal and a target hit', () => {
    const { s, h } = after([[180, 183, 179.5, 182.5]]);
    expect(s.outcome).toBe('target');
    expect(s.entry).toBe(180);
    expect(s.r).toBeCloseTo(0.8, 10);
    expect(h.trades).toBe(1);
    expect(h.wins).toBe(1);
    expect(h.netR).toBeCloseTo(0.75, 10);
  });

  it('counts the stop first when one day touches both', () => {
    const { s } = after([[180, 183, 177, 180]]);
    expect(s.outcome).toBe('stop');
    expect(s.r).toBeCloseTo(-1, 10);
  });

  it('exits at the close of day 3', () => {
    const { s } = after([[180, 180.5, 179.5, 180.2], [180.2, 180.6, 179.8, 180.4], [180.4, 180.9, 179.9, 180.7]]);
    expect(s.outcome).toBe('time');
    expect(s.exit).toBe(180.7);
    expect(s.r).toBeCloseTo(0.7 / (180 - s.plan.stop), 10);
  });

  it('fills at the open when day 2 gaps below the stop', () => {
    const { s } = after([[180, 180.5, 179.5, 180], [176, 177, 175, 176.5]]);
    expect(s.outcome).toBe('stop');
    expect(s.exit).toBe(176);
    expect(s.r!).toBeLessThan(-1);
  });

  it('cancels a gap up, and keeps the last signal open', () => {
    expect(after([[181, 182, 180.8, 181.5]]).s.outcome).toBe('cancelled-gap-up');
    const { s, h } = after([]);
    expect(s.outcome).toBe('open');
    expect(h.trades).toBe(0);
    expect(h.avgR).toBeNull();
  });
});
