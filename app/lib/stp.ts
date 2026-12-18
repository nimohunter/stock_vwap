/**
 * STP V1.0 Setup A ("strong stock, two-day pullback"), from STP_Trading_System_V1.0.md.
 *
 * Pure: takes the stock's daily bars, QQQ's daily bars and the next earnings date, and
 * checks the rules on the last daily bar in the data (day T). It never says "buy".
 *
 * Day names follow the file: T−3 = day before the pullback, T−2 and T−1 = the two down
 * days, T = confirmation day, T+1 = planned entry day.
 *
 * Warning: trading days here are weekdays. Market holidays are not skipped, so a date
 * near a holiday can be one day early.
 */
import { DailyBar } from './bars';
import { atrSeries } from './indicators';
import { computeEMA } from './vwap';

/** All STP V1.0 parameters, in one place. */
export const STP = {
  emaFast: 20,
  emaSlow: 50,
  /** EMA20 "up" = EMA20[t] > EMA20[t − 3]. */
  slopeLag: 3,
  rsDays: 20,
  atrLen: 14,
  /** Reference high = highest high of T−7 … T−3 (5 bars). */
  refHighFrom: 7,
  refHighTo: 3,
  depthMin: 0.5,
  depthMax: 1.5,
  /** (Close − Low) / (High − Low) on T must be at least this. */
  closeLocMin: 0.65,
  /** Cancel when the T+1 open is more than this many ATR above Close[T]. */
  maxGapAtr: 0.25,
  stopBufferAtr: 0.1,
  targetR: 0.8,
  /** Exit at the close of trading day 3 (entry day = day 1). */
  holdDays: 3,
  /** No new trade when earnings fall inside the longest hold (5 trading days). */
  earningsWindowDays: 5,
  riskPct: 0.0025,
  maxPositionPct: 0.2,
} as const;

/** Stocks the STP check is shown for: large tech stocks in this site's ticker list. */
export const STP_POOL = ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'MU'];
export const STP_BENCHMARK = 'QQQ';

export type StpGroup = 'Market' | 'Trend' | 'Pullback' | 'Confirmation' | 'Events';
export type StpCheckId =
  | 'qqq-above-ema20'
  | 'qqq-ema20-up'
  | 'ema20-above-ema50'
  | 'rs20'
  | 'two-down'
  | 'depth'
  | 'above-ema50'
  | 'confirm'
  | 'earnings';

export interface StpCheck {
  id: StpCheckId;
  group: StpGroup;
  label: string;
  /** null = cannot be checked (missing data). */
  pass: boolean | null;
  detail: string;
}

export interface StpPlan {
  /** Close[T]. */
  refEntry: number;
  /** Cancel the trade when the T+1 open is above this. */
  maxEntry: number;
  stop: number;
  riskPerShare: number;
  target: number;
  /** T+1 (weekday). */
  entryDate: string;
  /** Close of trading day 3, counting the entry day as day 1 (weekdays). */
  exitDate: string;
  atr: number;
}

/** The last bar as day T−1: the pullback is done and tomorrow could be the confirmation day. */
export interface StpWaiting {
  /** Tomorrow's close must be above this (Close of the last bar). */
  closeAbove: number;
  depth: number;
}

export type StpStatus = 'signal' | 'waiting' | 'none';

export interface StpResult {
  /** Day T: the last daily bar in the data. */
  date: string;
  status: StpStatus;
  checks: StpCheck[];
  /** The numbers the rules give with the last bar as T. Real only when status is 'signal'. */
  plan: StpPlan | null;
  waiting: StpWaiting | null;
}

const f2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}%`;

/** EMA aligned to the bars by index; null before the EMA has enough bars. */
function emaAligned(bars: DailyBar[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(bars.length).fill(null);
  computeEMA(bars, n).forEach((p, k) => (out[k + n - 1] = p.value));
  return out;
}

/** Add n weekdays (Mon–Fri) to a YYYY-MM-DD date. Holidays are not skipped. */
export function addWeekdays(date: string, n: number): string {
  const d = new Date(date + 'T00:00:00Z');
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

/** Pullback depth in ATR: (highest high of i−refHighFrom … i−refHighTo − Close[i−1]) ÷ ATR[i−1], for T = i. */
function depthAt(bars: DailyBar[], atr: (number | null)[], i: number): { depth: number; refHigh: number } | null {
  const from = i - STP.refHighFrom;
  const to = i - STP.refHighTo;
  const a = atr[i - 1];
  if (from < 0 || a === null || a === undefined || a <= 0) return null;
  let refHigh = -Infinity;
  for (let k = from; k <= to; k++) refHigh = Math.max(refHigh, bars[k].high);
  return { depth: (refHigh - bars[i - 1].close) / a, refHigh };
}

const downClose = (bars: DailyBar[], i: number) => bars[i].close < bars[i - 1].close;

export function evaluateStp(bars: DailyBar[], qqq: DailyBar[], earningsDate: string | null): StpResult | null {
  const i = bars.length - 1;
  if (i < STP.emaSlow + STP.refHighFrom) return null;
  const T = bars[i];
  const ema20 = emaAligned(bars, STP.emaFast);
  const ema50 = emaAligned(bars, STP.emaSlow);
  const atr = atrSeries(bars, STP.atrLen);
  const checks: StpCheck[] = [];

  // ---- 4.1 Market: QQQ on the same date as T ----
  const q = qqq.findIndex((b) => b.date === T.date);
  const qEma20 = emaAligned(qqq, STP.emaFast);
  const qe = q >= 0 ? qEma20[q] : null;
  const qeLag = q >= STP.slopeLag ? qEma20[q - STP.slopeLag] : null;
  if (q < 0 || qe === null || qeLag === null) {
    const detail = `No QQQ data for ${T.date}.`;
    checks.push({ id: 'qqq-above-ema20', group: 'Market', label: 'QQQ close > QQQ EMA20', pass: null, detail });
    checks.push({ id: 'qqq-ema20-up', group: 'Market', label: 'QQQ EMA20 rising (vs 3 days ago)', pass: null, detail });
  } else {
    const qc = qqq[q].close;
    checks.push({
      id: 'qqq-above-ema20',
      group: 'Market',
      label: 'QQQ close > QQQ EMA20',
      pass: qc > qe,
      detail: `QQQ ${f2(qc)} ${qc > qe ? '>' : '≤'} EMA20 ${f2(qe)}`,
    });
    checks.push({
      id: 'qqq-ema20-up',
      group: 'Market',
      label: 'QQQ EMA20 rising (vs 3 days ago)',
      pass: qe > qeLag,
      detail: `EMA20 ${f2(qe)} ${qe > qeLag ? '>' : '≤'} ${f2(qeLag)} three days ago`,
    });
  }

  // ---- 4.2 Stock trend and relative strength ----
  const e20 = ema20[i] as number;
  const e50 = ema50[i] as number;
  checks.push({
    id: 'ema20-above-ema50',
    group: 'Trend',
    label: 'Stock EMA20 > EMA50',
    pass: e20 > e50,
    detail: `EMA20 ${f2(e20)} ${e20 > e50 ? '>' : '≤'} EMA50 ${f2(e50)}`,
  });
  if (q >= STP.rsDays && i >= STP.rsDays) {
    const sr = T.close / bars[i - STP.rsDays].close - 1;
    const qr = qqq[q].close / qqq[q - STP.rsDays].close - 1;
    const rs = sr - qr;
    checks.push({
      id: 'rs20',
      group: 'Trend',
      label: 'RS20 > 0 (20-day return minus QQQ 20-day return)',
      pass: rs > 0,
      detail: `stock ${pct(sr)} − QQQ ${pct(qr)} = ${rs >= 0 ? '+' : ''}${(rs * 100).toFixed(2)} points`,
    });
  } else {
    checks.push({ id: 'rs20', group: 'Trend', label: 'RS20 > 0', pass: null, detail: 'Not enough QQQ data.' });
  }

  // ---- 5.1 Two-day pullback ----
  const down2 = downClose(bars, i - 2);
  const down1 = downClose(bars, i - 1);
  checks.push({
    id: 'two-down',
    group: 'Pullback',
    label: 'Two down closes (T−2 and T−1)',
    pass: down2 && down1,
    detail: `${bars[i - 3].date} ${f2(bars[i - 3].close)} → ${f2(bars[i - 2].close)} ${down2 ? '↓' : '↑'} → ${f2(bars[i - 1].close)} ${down1 ? '↓' : '↑'}`,
  });
  const d = depthAt(bars, atr, i);
  checks.push({
    id: 'depth',
    group: 'Pullback',
    label: 'Pullback depth 0.5–1.5 ATR',
    pass: d ? d.depth >= STP.depthMin && d.depth <= STP.depthMax : null,
    detail: d
      ? `(5-day high ${f2(d.refHigh)} − close T−1 ${f2(bars[i - 1].close)}) ÷ ATR ${f2(atr[i - 1] as number)} = ${d.depth.toFixed(2)} ATR`
      : 'Not enough data.',
  });
  const above = [i - 2, i - 1, i].map((k) => bars[k].close > (ema50[k] as number));
  checks.push({
    id: 'above-ema50',
    group: 'Pullback',
    label: 'Closes above EMA50 on T−2, T−1 and T',
    pass: above.every(Boolean),
    detail: above.every(Boolean)
      ? `lowest gap: ${f2(Math.min(...[i - 2, i - 1, i].map((k) => bars[k].close - (ema50[k] as number))))} above EMA50`
      : `closed at or below EMA50 on ${[i - 2, i - 1, i].filter((_, n) => !above[n]).map((k) => bars[k].date).join(', ')}`,
  });

  // ---- 5.2 Confirmation on T ----
  const range = T.high - T.low;
  const loc = range > 0 ? (T.close - T.low) / range : null;
  const upClose = T.close > bars[i - 1].close;
  checks.push({
    id: 'confirm',
    group: 'Confirmation',
    label: 'T closes up, in the top 35% of its range',
    pass: loc !== null && upClose && loc >= STP.closeLocMin,
    detail:
      loc === null
        ? 'High equals low on T: no signal.'
        : `close ${f2(T.close)} ${upClose ? '>' : '≤'} previous ${f2(bars[i - 1].close)}; close location ${loc.toFixed(2)} (need ≥ ${STP.closeLocMin})`,
  });

  // ---- 4.4 Earnings inside the longest hold ----
  // Window starts on T itself: a report after the close on T gaps the entry day.
  const windowEnd = addWeekdays(T.date, STP.earningsWindowDays);
  if (!earningsDate) {
    checks.push({ id: 'earnings', group: 'Events', label: 'No earnings in the next 5 trading days', pass: null, detail: 'Next earnings date unknown. Check it yourself.' });
  } else {
    const inside = earningsDate >= T.date && earningsDate <= windowEnd;
    checks.push({
      id: 'earnings',
      group: 'Events',
      label: 'No earnings in the next 5 trading days',
      pass: !inside,
      detail: inside
        ? `Earnings on ${earningsDate} fall between ${T.date} and ${windowEnd}.`
        : `Next earnings ${earningsDate}${earningsDate < T.date ? ' (already past; the data may not have the new date yet)' : ''}.`,
    });
  }

  // ---- Status ----
  const byId = (id: StpCheckId) => checks.find((c) => c.id === id)!.pass;
  const hard = checks.filter((c) => c.id !== 'earnings');
  // Unknown earnings does not block the signal; the check line tells the user to verify it.
  const signal = hard.every((c) => c.pass === true) && byId('earnings') !== false;

  // Waiting: treat the last bar as T−1. The two down days are the last two bars.
  let waiting: StpWaiting | null = null;
  if (!signal) {
    const dw = depthAt(bars, atr, i + 1); // T = tomorrow, so T−1 = the last bar
    const pulledBack = downClose(bars, i - 1) && downClose(bars, i);
    const aboveW = [i - 1, i].every((k) => bars[k].close > (ema50[k] as number));
    const ctxOk = (['qqq-above-ema20', 'qqq-ema20-up', 'ema20-above-ema50', 'rs20'] as const).every((id) => byId(id) === true);
    if (dw && pulledBack && aboveW && ctxOk && dw.depth >= STP.depthMin && dw.depth <= STP.depthMax) {
      waiting = { closeAbove: T.close, depth: dw.depth };
    }
  }

  // ---- 5.4 Plan with T = the last bar ----
  const a = atr[i];
  let plan: StpPlan | null = null;
  if (a !== null) {
    const stop = Math.min(bars[i - 2].low, bars[i - 1].low, T.low) - STP.stopBufferAtr * a;
    const risk = T.close - stop;
    if (risk > 0) {
      const entryDate = addWeekdays(T.date, 1);
      plan = {
        refEntry: T.close,
        maxEntry: T.close + STP.maxGapAtr * a,
        stop,
        riskPerShare: risk,
        target: T.close + STP.targetR * risk,
        entryDate,
        exitDate: addWeekdays(entryDate, STP.holdDays - 1),
        atr: a,
      };
    }
  }

  return { date: T.date, status: signal ? 'signal' : waiting ? 'waiting' : 'none', checks, plan, waiting };
}

export interface StpSize {
  shares: number;
  riskBudget: number;
  positionValue: number;
  plannedLoss: number;
  plannedGain: number;
  /** Which limit set the share count. */
  limitedBy: 'risk' | 'position';
}

/** Section 6: whole shares, 0.25% account risk, at most 20% of equity in one stock, no leverage. */
export function stpSize(plan: StpPlan, equity: number): StpSize | null {
  if (!(equity > 0) || !(plan.riskPerShare > 0)) return null;
  const riskBudget = equity * STP.riskPct;
  const byRisk = riskBudget / plan.riskPerShare;
  const byPosition = (equity * STP.maxPositionPct) / plan.refEntry;
  const shares = Math.floor(Math.min(byRisk, byPosition));
  return {
    shares,
    riskBudget,
    positionValue: shares * plan.refEntry,
    plannedLoss: shares * plan.riskPerShare,
    plannedGain: shares * (plan.target - plan.refEntry),
    limitedBy: byRisk <= byPosition ? 'risk' : 'position',
  };
}

/** Break-even win rate for a target of targetR and a 1R loss, before costs: 1 ÷ (1 + 0.8) = 55.6%. */
export const STP_BREAKEVEN_WIN_RATE = 1 / (1 + STP.targetR);
