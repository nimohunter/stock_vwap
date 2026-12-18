'use client';

import { STP, STP_BREAKEVEN_WIN_RATE, StpCheck, StpGroup, StpResult, stpSize } from '@/app/lib/stp';

export interface StpPlanForTrade {
  entry: number;
  stop: number;
  target: number;
  riskUsd: number | null;
}

interface Props {
  symbol: string;
  stp: StpResult;
  /** Account equity as typed (kept by the page so it survives reloads). */
  equity: string;
  onEquityChange: (v: string) => void;
  /** Copy the STP numbers into the Trade Plan Check. */
  onUsePlan: (p: StpPlanForTrade) => void;
}

const f2 = (v: number) => v.toFixed(2);
const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const GROUPS: StpGroup[] = ['Market', 'Trend', 'Pullback', 'Confirmation', 'Events'];

const STATUS = {
  signal: { text: 'SIGNAL', cls: 'bg-green-500/20 text-green-300 border-green-500/40' },
  waiting: { text: 'WAITING FOR CONFIRMATION', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  none: { text: 'NO SETUP', cls: 'bg-slate-700 text-slate-300 border-slate-600' },
} as const;

function Mark({ pass }: { pass: boolean | null }) {
  if (pass === null) return <span className="text-slate-400 font-bold w-3 shrink-0">?</span>;
  return pass ? (
    <span className="text-green-400 font-bold w-3 shrink-0">✓</span>
  ) : (
    <span className="text-red-400 font-bold w-3 shrink-0">✕</span>
  );
}

function Row({ label, value, sub, tone = 'text-white' }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div>
      <p className="text-slate-400 text-[11px] uppercase tracking-wide">{label}</p>
      <p className={`font-bold tabular-nums ${tone}`}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

export default function StpPanel({ symbol, stp, equity, onEquityChange, onUsePlan }: Props) {
  const passed = stp.checks.filter((c) => c.pass === true).length;
  const plan = stp.plan;
  const size = plan ? stpSize(plan, parseFloat(equity)) : null;
  const isSignal = stp.status === 'signal';

  const summary =
    stp.status === 'signal'
      ? `Every rule passes on ${stp.date}. The plan below is for the next trading day, ${plan?.entryDate ?? ''}.`
      : stp.status === 'waiting' && stp.waiting
        ? `The last two days were the two down days (pullback ${stp.waiting.depth.toFixed(2)} ATR). The next trading day becomes the signal day if it closes above ${f2(stp.waiting.closeAbove)} and in the top 35% of its own high–low range.`
        : `No setup on ${stp.date}. ${passed} of ${stp.checks.length} rules pass. Every rule must pass.`;

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg mt-4 px-4 py-3">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-200">
          {symbol} STP Setup A Check
          <span className={`ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded border ${STATUS[stp.status].cls}`}>
            {STATUS[stp.status].text}
          </span>
        </span>
        <span className="text-[11px] text-slate-500">
          Strong stock, two-day pullback · long only · T = {stp.date} (last daily bar)
        </span>
      </div>

      <p className="text-sm text-slate-300 mb-3">{summary}</p>

      <div className="grid md:grid-cols-2 gap-x-6 gap-y-2 mb-3">
        {GROUPS.map((g) => {
          const items = stp.checks.filter((c: StpCheck) => c.group === g);
          if (!items.length) return null;
          return (
            <div key={g}>
              <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-0.5">{g}</p>
              <ul className="flex flex-col gap-0.5 text-sm">
                {items.map((c) => (
                  <li key={c.id} className="flex gap-2">
                    <Mark pass={c.pass} />
                    <span>
                      <span className="text-slate-200">{c.label}</span>
                      <span className="block text-[11px] text-slate-500 tabular-nums">{c.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {plan && (
        <div className={`border-t border-slate-700 pt-3 ${isSignal ? '' : 'opacity-70'}`}>
          <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
            <span className="text-xs font-semibold text-slate-300">
              {isSignal ? 'Next-day order plan' : 'Example plan — NOT a signal. These are the numbers the rules would give if today were the signal day.'}
            </span>
            <label className="flex items-center gap-2 text-[11px] text-slate-400">
              Account equity $
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={equity}
                onChange={(e) => onEquityChange(e.target.value)}
                className="w-28 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-sm tabular-nums text-white focus:outline-none focus:border-blue-500"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-sm mb-2">
            <Row label="Entry day" value={plan.entryDate} sub={`exit at close ${plan.exitDate}`} />
            <Row label="Reference entry" value={f2(plan.refEntry)} sub="close of T" />
            <Row
              label="Cancel if open above"
              value={f2(plan.maxEntry)}
              sub={`+${STP.maxGapAtr} ATR (ATR ${f2(plan.atr)}); also cancel at or below the stop`}
              tone="text-amber-300"
            />
            <Row label="Stop" value={f2(plan.stop)} sub={`lowest low of 3 days − ${STP.stopBufferAtr} ATR`} tone="text-red-400" />
            <Row label="Target (0.8R)" value={f2(plan.target)} sub={`risk ${f2(plan.riskPerShare)} / share`} tone="text-green-400" />
            <Row
              label="Shares"
              value={size ? size.shares.toLocaleString('en-US') : '—'}
              sub={
                size
                  ? `${money(size.positionValue)} · limited by ${size.limitedBy === 'risk' ? '0.25% risk' : '20% position cap'}`
                  : 'enter account equity'
              }
            />
            <Row
              label="Planned loss / gain"
              value={size ? `${money(size.plannedLoss)} / ${money(size.plannedGain)}` : '—'}
              sub={`break-even win rate ${(STP_BREAKEVEN_WIN_RATE * 100).toFixed(1)}% before costs`}
            />
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={() =>
                onUsePlan({ entry: plan.refEntry, stop: plan.stop, target: plan.target, riskUsd: size?.riskBudget ?? null })
              }
              className="text-[11px] px-2.5 py-1.5 rounded border border-blue-500/50 bg-slate-900 text-blue-300 hover:bg-slate-700 transition-colors"
            >
              Use this plan in the Trade Plan Check ↓
            </button>
            <span className="text-[11px] text-slate-500">
              Exit rule: the first of target, stop, or the close on {plan.exitDate}. No adding to a loser, no wider stop, no longer hold.
            </span>
          </div>
        </div>
      )}

      <p className="text-[11px] text-slate-500 mt-3">
        Rules from STP_Trading_System_V1.0.md. Daily bars only; the last bar must be a finished trading day. Trading days
        here are weekdays: market holidays are not skipped. FOMC, CPI and jobs-report days are not checked. The STP file
        says this system is not yet tested and has no proven positive expectancy. Not investment advice.
      </p>
    </div>
  );
}
