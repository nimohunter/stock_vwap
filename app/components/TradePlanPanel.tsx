'use client';

import { useMemo, useState } from 'react';
import { DailyBar } from '@/app/lib/bars';
import { computeKeyLevels, OptionsLevelsInput } from '@/app/lib/keyLevels';
import { trendRegime } from '@/app/lib/marketStructure';
import { CheckLevel, evaluateTrade, exampleStopTarget, TradeSide, validateTrade } from '@/app/lib/tradePlan';

interface Props {
  symbol: string;
  bars: DailyBar[];
  options: OptionsLevelsInput | null;
  anchored: { vwap: number; from: string } | null;
  earningsDate: string | null;
  /** Latest trade from any session; offered as a one-click entry price. */
  livePrice?: number | null;
  /** Starting values from the STP panel. Change the component key to apply new ones. */
  preset?: { entry: number; stop: number; target: number; riskUsd: number | null; note: string } | null;
}

const CHECK_STYLE: Record<CheckLevel, { icon: string; cls: string }> = {
  ok: { icon: '✓', cls: 'text-green-400' },
  warn: { icon: '!', cls: 'text-amber-300' },
  bad: { icon: '✕', cls: 'text-red-400' },
};

const f2 = (v: number) => v.toFixed(2);
const money = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;

function Field({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  return (
    <label className="flex flex-col gap-0.5" title={hint}>
      <span className="text-[10px] uppercase tracking-wide text-slate-500">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-28 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-sm tabular-nums text-white focus:outline-none focus:border-blue-500"
      />
    </label>
  );
}

function Stat({ label, value, sub, tone = 'text-white' }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div>
      <p className="text-slate-400 text-xs uppercase tracking-wide mb-0.5">{label}</p>
      <p className={`font-bold tabular-nums ${tone}`}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500 tabular-nums">{sub}</p>}
    </div>
  );
}

/** Render with key={symbol}: the example inputs are derived once from the bars on mount. */
export default function TradePlanPanel({ symbol, bars, options, anchored, earningsDate, livePrice = null, preset = null }: Props) {
  const levels = useMemo(
    () => computeKeyLevels(bars, options, anchored, { perSide: Number.POSITIVE_INFINITY }),
    [bars, options, anchored],
  );
  const trend = useMemo(() => trendRegime(bars), [bars]);

  const lastClose = bars[bars.length - 1]?.close ?? 0;
  const atr = levels?.atr ?? lastClose * 0.02;

  // Example starting values: a long plan at the last close, stop 1.5 ATR away, target 3 ATR away (2R).
  const [inputs, setInputs] = useState(() => {
    if (preset) {
      return {
        entry: f2(preset.entry),
        stop: f2(preset.stop),
        target: f2(preset.target),
        risk: preset.riskUsd !== null ? f2(preset.riskUsd) : '500',
        // STP exits on trading day 3; 5 calendar days covers a weekend inside the hold.
        hold: '5',
      };
    }
    const { stop, target } = exampleStopTarget(lastClose, atr, 'long');
    return { entry: f2(lastClose), stop: f2(stop), target: f2(target), risk: '500', hold: '10' };
  });
  // The side last chosen with the switch. The numbers decide the real direction (target above
  // the entry = long); this value is shown only while the numbers are not a valid plan.
  const [side, setSide] = useState<TradeSide>('long');
  const set = (k: keyof typeof inputs) => (v: string) => setInputs((s) => ({ ...s, [k]: v }));

  /** Long / Short switch: keep the entry, put an example stop and target on the chosen side. */
  const chooseSide = (next: TradeSide) => {
    setSide(next);
    setInputs((s) => {
      const typed = parseFloat(s.entry);
      const entry = Number.isFinite(typed) && typed > 0 ? typed : lastClose;
      const { stop, target } = exampleStopTarget(entry, atr, next);
      return { ...s, entry: f2(entry), stop: f2(stop), target: f2(target) };
    });
  };

  if (!levels) return null;

  const t = {
    entry: parseFloat(inputs.entry),
    stop: parseFloat(inputs.stop),
    target: parseFloat(inputs.target),
    riskUsd: parseFloat(inputs.risk) || null,
    holdDays: parseFloat(inputs.hold) || null,
  };
  const error = validateTrade(t);
  const plan = error
    ? null
    : evaluateTrade(t, {
        zones: [...levels.resistance, ...levels.atPrice, ...levels.support],
        atr: levels.atr,
        ema20: trend?.ema20 ?? null,
        regime: trend?.regime ?? null,
        lastDate: levels.date,
        earningsDate,
      });

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg mt-4 px-4 py-3">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
        <span className="text-sm font-semibold text-slate-200">
          {symbol} Trade Plan Check
          <span className="ml-2 inline-flex rounded border border-slate-600 overflow-hidden align-middle" role="group" aria-label="Trade direction">
            {(['long', 'short'] as const).map((s) => {
              const active = (plan?.direction ?? side) === s;
              const on = s === 'long' ? 'bg-green-500/20 text-green-300' : 'bg-red-500/20 text-red-300';
              return (
                <button
                  key={s}
                  onClick={() => chooseSide(s)}
                  aria-pressed={active}
                  title={
                    s === 'long'
                      ? 'Long: stop 1.5 ATR below the entry, target 3 ATR above'
                      : 'Short: stop 1.5 ATR above the entry, target 3 ATR below'
                  }
                  className={`text-[11px] font-medium px-2.5 py-0.5 transition-colors ${
                    active ? on : 'bg-slate-900 text-slate-400 hover:bg-slate-700'
                  }`}
                >
                  {s.toUpperCase()}
                </button>
              );
            })}
          </span>
        </span>
        <span className="text-[11px] text-slate-500">
          Long / Short fills example values (stop 1.5 ATR, target 3 ATR) — replace them with your own plan
        </span>
      </div>

      {preset && <p className="text-[11px] text-blue-300 mb-2">{preset.note}</p>}

      <div className="flex flex-wrap gap-3 mb-3">
        <Field label="Entry" value={inputs.entry} onChange={set('entry')} />
        <Field label="Stop" value={inputs.stop} onChange={set('stop')} hint="The price that proves the idea wrong" />
        <Field label="Target" value={inputs.target} onChange={set('target')} hint="Above the entry = long, below = short" />
        <Field label="Risk $" value={inputs.risk} onChange={set('risk')} hint="Dollars you accept to lose if the stop is hit" />
        <Field label="Hold (days)" value={inputs.hold} onChange={set('hold')} hint="Planned holding time in calendar days, for the earnings check" />
        <div className="flex items-end gap-2">
          {livePrice !== null && (
            <button
              onClick={() => set('entry')(f2(livePrice))}
              className="text-[11px] px-2.5 py-1.5 rounded border border-yellow-400/40 bg-slate-900 text-yellow-300 hover:bg-slate-700 transition-colors"
              title="Set the entry to the latest trade from the live quote (may be a pre-market or after-hours price)"
            >
              Entry = latest trade {f2(livePrice)}
            </button>
          )}
          <button
            onClick={() => set('entry')(f2(bars[bars.length - 1].close))}
            className="text-[11px] px-2.5 py-1.5 rounded border border-slate-600 bg-slate-900 text-slate-300 hover:bg-slate-700 transition-colors"
          >
            Entry = last close
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {plan && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm mb-3">
            <Stat
              label="Risk / share"
              value={f2(plan.riskPerShare)}
              sub={`${plan.riskPct.toFixed(2)}%${plan.stopAtr !== null ? ` · ${plan.stopAtr.toFixed(2)} ATR` : ''}`}
              tone="text-red-400"
            />
            <Stat
              label="Reward / share"
              value={f2(plan.rewardPerShare)}
              sub={`${plan.rewardPct.toFixed(2)}%${plan.targetAtr !== null ? ` · ${plan.targetAtr.toFixed(2)} ATR` : ''}`}
              tone="text-green-400"
            />
            <Stat label="R:R" value={`${plan.rr.toFixed(2)} : 1`} tone={plan.rr >= 2 ? 'text-green-400' : plan.rr >= 1 ? 'text-white' : 'text-amber-300'} />
            <Stat
              label="Breakeven win rate"
              value={`${(plan.breakevenWinRate * 100).toFixed(1)}%`}
              sub="win more often than this to profit"
            />
            <Stat
              label="Shares"
              value={plan.shares !== null ? plan.shares.toLocaleString('en-US') : '—'}
              sub={plan.notional !== null ? `${money(plan.notional)} position` : 'enter Risk $'}
            />
            <div>
              <p className="text-slate-400 text-xs uppercase tracking-wide mb-0.5" title="Expected value per trade, in units of risk (R), if you win this often">
                EV by win rate
              </p>
              <div className="flex gap-1.5 flex-wrap">
                {plan.evByWinRate.map((e) => (
                  <span
                    key={e.winRate}
                    className={`text-[11px] tabular-nums px-1 rounded ${e.evR > 0 ? 'bg-green-500/10 text-green-300' : 'bg-red-500/10 text-red-300'}`}
                    title={`If you win ${(e.winRate * 100).toFixed(0)}% of the time, each trade earns ${e.evR.toFixed(2)}R on average`}
                  >
                    {(e.winRate * 100).toFixed(0)}%: {e.evR >= 0 ? '+' : ''}
                    {e.evR.toFixed(2)}R
                  </span>
                ))}
              </div>
            </div>
          </div>

          <ul className="flex flex-col gap-1 text-sm">
            {plan.checks.map((c, i) => (
              <li key={i} className="flex gap-2">
                <span className={`font-bold w-3 shrink-0 ${CHECK_STYLE[c.level].cls}`}>{CHECK_STYLE[c.level].icon}</span>
                <span className="text-slate-300">{c.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="text-[11px] text-slate-500 mt-3">
        Checks follow the trade-plan-griller rules: stop outside {`0.35`} ATR of noise, stop behind a key level, no key
        level blocking the target, entry within 1.5 ATR of EMA 20, trade with the SMA 50/200 trend, and no earnings
        inside the hold. Levels come from the Key Levels panel. EV = win rate × R:R − loss rate. Not investment advice.
      </p>
    </div>
  );
}
