/**
 * Trade-plan math and checks, adapted from the "trade-plan-griller" skill
 * (scripts/quant_recon.py trade math + SKILL.md grilling rules).
 *
 * Pure: takes the user's entry/stop/target plus context the page already has
 * (key-level zones, ATR, EMA 20, trend regime, next earnings date) and returns
 * the numbers and a list of checks. It never says "buy" or "sell".
 */
import { LevelZone } from './keyLevels';
import { TrendRegime } from './marketStructure';

export interface TradeInputs {
  entry: number;
  stop: number;
  target: number;
  /** Dollars you accept to lose if the stop is hit. */
  riskUsd?: number | null;
  /** Planned holding time in calendar days, for the earnings check. */
  holdDays?: number | null;
}

export interface TradeContext {
  /** All key-level zones (not only the nearest few). */
  zones: LevelZone[];
  atr: number | null;
  ema20: number | null;
  regime: TrendRegime | null;
  /** Date of the last daily bar (YYYY-MM-DD). */
  lastDate: string;
  /** Next earnings date (YYYY-MM-DD), if known. */
  earningsDate?: string | null;
}

export type CheckLevel = 'ok' | 'warn' | 'bad';

export interface TradeCheck {
  level: CheckLevel;
  text: string;
}

export interface TradePlan {
  direction: 'long' | 'short';
  riskPerShare: number;
  rewardPerShare: number;
  riskPct: number;
  rewardPct: number;
  /** Reward ÷ risk. */
  rr: number;
  /** 1 ÷ (1 + R:R): the win rate at which the trade breaks even. 0..1 */
  breakevenWinRate: number;
  stopAtr: number | null;
  targetAtr: number | null;
  shares: number | null;
  notional: number | null;
  /** Expected value in R (units of risk) for a range of win rates. */
  evByWinRate: { winRate: number; evR: number }[];
  /** Zones between entry and target, nearest to the entry first. */
  obstacles: LevelZone[];
  /** Zones between stop and entry: structure that the price must break before the stop is hit. */
  shields: LevelZone[];
  checks: TradeCheck[];
}

/** A stop closer than this many ATRs is inside normal daily noise (skill: 0.35). */
export const MIN_STOP_ATR = 0.35;
/** An entry farther than this many ATRs from EMA 20 is chasing (skill: 1.5–2.0). */
export const MAX_ENTRY_EXT_ATR = 1.5;
export const EV_WIN_RATES = [0.3, 0.4, 0.5, 0.6, 0.7];

const DAY_MS = 86400000;
const daysBetween = (from: string, to: string) =>
  Math.round((new Date(to + 'T00:00:00Z').getTime() - new Date(from + 'T00:00:00Z').getTime()) / DAY_MS);
const f2 = (v: number) => v.toFixed(2);
const zoneText = (z: LevelZone) =>
  `${z.levels.length > 1 ? `${f2(z.low)}–${f2(z.high)}` : f2(z.price)} (${z.levels.map((l) => l.label).join(', ')})`;

export type TradeSide = 'long' | 'short';

/** Example stop and target distances, in ATR, used by the Long / Short switch. */
export const EXAMPLE_STOP_ATR = 1.5;
export const EXAMPLE_TARGET_ATR = 3;

/**
 * Example stop and target for one side (a 2R plan): long = stop below, target above;
 * short = stop above, target below. A short target never goes to 0 or below.
 */
export function exampleStopTarget(entry: number, atr: number, side: TradeSide): { stop: number; target: number } {
  const sign = side === 'long' ? 1 : -1;
  const target = entry + sign * EXAMPLE_TARGET_ATR * atr;
  return {
    stop: entry - sign * EXAMPLE_STOP_ATR * atr,
    target: target > 0 ? target : entry / 2,
  };
}

/** Returns an error message for impossible inputs, or null when the inputs are usable. */
export function validateTrade(t: TradeInputs): string | null {
  for (const [name, v] of [['Entry', t.entry], ['Stop', t.stop], ['Target', t.target]] as const) {
    if (!Number.isFinite(v) || v <= 0) return `${name} must be a positive number.`;
  }
  if (t.target === t.entry) return 'Target must differ from entry.';
  const long = t.target > t.entry;
  if (long && t.stop >= t.entry) return 'For a long trade (target above entry), the stop must be below the entry.';
  if (!long && t.stop <= t.entry) return 'For a short trade (target below entry), the stop must be above the entry.';
  return null;
}

export function evaluateTrade(t: TradeInputs, ctx: TradeContext): TradePlan | null {
  if (validateTrade(t) !== null) return null;
  const long = t.target > t.entry;
  const direction = long ? 'long' : 'short';
  const riskPerShare = Math.abs(t.entry - t.stop);
  const rewardPerShare = Math.abs(t.target - t.entry);
  const rr = rewardPerShare / riskPerShare;
  const atr = ctx.atr !== null && ctx.atr > 0 ? ctx.atr : null;

  const shares = t.riskUsd && t.riskUsd > 0 ? Math.floor(t.riskUsd / riskPerShare) : null;

  const between = (a: number, b: number) => (z: LevelZone) => z.price > Math.min(a, b) && z.price < Math.max(a, b);
  const byDistanceFromEntry = (x: LevelZone, y: LevelZone) => Math.abs(x.price - t.entry) - Math.abs(y.price - t.entry);
  const obstacles = ctx.zones.filter(between(t.entry, t.target)).sort(byDistanceFromEntry);
  const shields = ctx.zones.filter(between(t.stop, t.entry)).sort(byDistanceFromEntry);

  const checks: TradeCheck[] = [];
  const stopAtr = atr ? riskPerShare / atr : null;

  // 1. Stop survives normal noise?
  if (stopAtr !== null) {
    checks.push(
      stopAtr < MIN_STOP_ATR
        ? {
            level: 'bad',
            text: `Stop is ${stopAtr.toFixed(2)} ATR from the entry. Below ${MIN_STOP_ATR} ATR, normal daily noise will probably hit it.`,
          }
        : { level: 'ok', text: `Stop is ${stopAtr.toFixed(2)} ATR from the entry, outside normal daily noise.` },
    );
  }

  // 2. Stop sits behind structure?
  checks.push(
    shields.length > 0
      ? {
          level: 'ok',
          text: `Stop is behind ${shields.length} level zone${shields.length > 1 ? 's' : ''}. Nearest: ${zoneText(shields[0])}.`,
        }
      : {
          level: 'warn',
          text: `No key level between the stop and the entry. The stop does not sit behind any ${long ? 'support' : 'resistance'}.`,
        },
  );

  // 3. Path to target.
  if (obstacles.length === 0) {
    checks.push({ level: 'ok', text: 'No key level between the entry and the target.' });
  } else {
    const first = obstacles[0];
    checks.push({
      level: 'warn',
      text: `Target needs to break through ${obstacles.length} level zone${obstacles.length > 1 ? 's' : ''}. First: ${zoneText(first)}. Consider a first target (T1) just before it.`,
    });
  }

  // 4. Chasing?
  if (atr && ctx.ema20 !== null) {
    const ext = (t.entry - ctx.ema20) / atr;
    const chasing = long ? ext > MAX_ENTRY_EXT_ATR : ext < -MAX_ENTRY_EXT_ATR;
    if (chasing) {
      checks.push({
        level: 'warn',
        text: `Entry is ${ext >= 0 ? '+' : ''}${ext.toFixed(2)} ATR from EMA 20 (${f2(ctx.ema20)}). Beyond ${MAX_ENTRY_EXT_ATR} ATR you are chasing; a pullback toward the EMA is more likely.`,
      });
    }
  }

  // 5. With or against the trend?
  if (ctx.regime) {
    const against = long ? ctx.regime.includes('bearish') : ctx.regime.includes('bullish');
    if (against) {
      checks.push({
        level: 'warn',
        text: `This ${direction} trade goes against the SMA 50/200 trend (${ctx.regime}).`,
      });
    }
  }

  // 6. Earnings inside the holding window?
  if (ctx.earningsDate) {
    const days = daysBetween(ctx.lastDate, ctx.earningsDate);
    if (days >= 0 && t.holdDays && days <= t.holdDays) {
      checks.push({
        level: 'bad',
        text: `Earnings on ${ctx.earningsDate} (${days} days after the last bar) fall inside your ${t.holdDays}-day hold. The price can gap past your stop.`,
      });
    } else if (days >= 0) {
      checks.push({ level: 'ok', text: `Next earnings on ${ctx.earningsDate}, ${days} days after the last bar.` });
    }
  }

  // 7. Low R:R needs a high win rate.
  if (rr < 1) {
    checks.push({
      level: 'warn',
      text: `R:R is below 1. You need to win more than ${((1 / (1 + rr)) * 100).toFixed(1)}% of these trades to break even.`,
    });
  }

  return {
    direction,
    riskPerShare,
    rewardPerShare,
    riskPct: (riskPerShare / t.entry) * 100,
    rewardPct: (rewardPerShare / t.entry) * 100,
    rr,
    breakevenWinRate: 1 / (1 + rr),
    stopAtr,
    targetAtr: atr ? rewardPerShare / atr : null,
    shares,
    notional: shares !== null ? shares * t.entry : null,
    evByWinRate: EV_WIN_RATES.map((w) => ({ winRate: w, evR: w * rr - (1 - w) })),
    obstacles,
    shields,
    checks,
  };
}
