'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  STP,
  STP_BREAKEVEN_WIN_RATE,
  STP_BREAKEVEN_WITH_COST,
  STP_COST_R,
  STP_MAX_POSITIONS,
  STP_SECTION,
  STP_SHORT,
  stpAnchor,
  StpCheck,
  stpExpectancy,
  StpGroup,
  StpHistory,
  stpOrder,
  StpOutcome,
  StpResult,
} from '@/app/lib/stp';

interface Props {
  symbol: string;
  stp: StpResult;
  history: StpHistory | null;
  /** Account equity as typed (kept by the page so it survives reloads). */
  equity: string;
  onEquityChange: (v: string) => void;
  /** Latest trade from any session, offered as the entry price. */
  livePrice?: number | null;
}

const f2 = (v: number) => v.toFixed(2);
const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signedR = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;
const GROUPS: StpGroup[] = ['Market', 'Trend', 'Pullback', 'Confirmation', 'Events'];

const STATUS = {
  signal: { text: 'SIGNAL', cls: 'bg-green-500/20 text-green-300 border-green-500/40' },
  waiting: { text: 'WAITING FOR CONFIRMATION', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  none: { text: 'NO SETUP', cls: 'bg-slate-700 text-slate-300 border-slate-600' },
} as const;

const OUTCOME: Record<StpOutcome, { text: string; cls: string }> = {
  target: { text: 'target hit', cls: 'text-green-400' },
  stop: { text: 'stop hit', cls: 'text-red-400' },
  time: { text: 'day-3 close', cls: 'text-slate-200' },
  'cancelled-gap-up': { text: 'cancelled: opened too high', cls: 'text-slate-500' },
  'cancelled-below-stop': { text: 'cancelled: opened below stop', cls: 'text-slate-500' },
  open: { text: 'still running', cls: 'text-amber-300' },
};

/** Section 9 items the site cannot check. */
const MANUAL = [
  'No FOMC decision, CPI or jobs report today (US Eastern date).',
  'No major bad company news or guidance cut.',
  'I am not changing any rule because of FOMO, confidence, or to win back a loss.',
];

function Mark({ pass }: { pass: boolean | null }) {
  if (pass === null) return <span className="text-slate-400 font-bold w-3 shrink-0">?</span>;
  return pass ? (
    <span className="text-green-400 font-bold w-3 shrink-0">✓</span>
  ) : (
    <span className="text-red-400 font-bold w-3 shrink-0">✕</span>
  );
}

function Stat({ label, value, sub, tone = 'text-white' }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div>
      <p className="text-slate-400 text-[11px] uppercase tracking-wide">{label}</p>
      <p className={`font-bold tabular-nums ${tone}`}>{value}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

function Input({ label, value, onChange, hint, placeholder }: { label: string; value: string; onChange: (v: string) => void; hint?: string; placeholder?: string }) {
  return (
    <label className="flex flex-col gap-0.5" title={hint}>
      <span className="text-[10px] uppercase tracking-wide text-slate-500">{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-28 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-sm tabular-nums text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
      />
    </label>
  );
}

const SECTION = 'border-t border-slate-700 pt-3 mt-3';
const SECTION_TITLE = 'text-xs font-semibold text-slate-300 mb-2';

/** Render with key={symbol}: the entry price starts from the plan on mount. */
export default function StpPanel({ symbol, stp, history, equity, onEquityChange, livePrice = null }: Props) {
  const plan = stp.plan;
  const [entry, setEntry] = useState(plan ? f2(plan.refEntry) : '');
  const [cash, setCash] = useState('');
  const [positions, setPositions] = useState(0);
  const [openRisk, setOpenRisk] = useState('0');
  const [manual, setManual] = useState<boolean[]>(MANUAL.map(() => false));
  // Closed by default; a signal day opens it, because then the order check matters.
  const [open, setOpen] = useState(stp.status === 'signal');

  const passed = stp.checks.filter((c) => c.pass === true).length;
  const isSignal = stp.status === 'signal';
  const summary =
    stp.status === 'signal'
      ? `Every rule passes on ${stp.date}. The order check below is for the next trading day, ${plan?.entryDate ?? ''}.`
      : stp.status === 'waiting' && stp.waiting
        ? `The last two days were the two down days (pullback ${stp.waiting.depth.toFixed(2)} ATR). The next trading day becomes the signal day if it closes above ${f2(stp.waiting.closeAbove)} and in the top 35% of its own high–low range.`
        : `No setup on ${stp.date}. ${passed} of ${stp.checks.length} rules pass. Every rule must pass.`;

  const order = plan
    ? stpOrder({
        plan,
        entry: parseFloat(entry),
        equity: parseFloat(equity),
        cash: cash.trim() === '' ? null : parseFloat(cash),
        openPositions: positions,
        openRiskUsd: parseFloat(openRisk) || 0,
      })
    : null;
  const manualOk = manual.every(Boolean);

  let verdict: { cls: string; text: string };
  if (!isSignal) {
    verdict = {
      cls: 'border-slate-600 bg-slate-900 text-slate-300',
      text: `Practice only — there is no signal today. The numbers below treat ${stp.date} as if it were the signal day.`,
    };
  } else if (!order || !order.allowed) {
    verdict = { cls: 'border-red-500/40 bg-red-500/10 text-red-300', text: 'Do not place this order. The red lines below say why.' };
  } else if (!manualOk) {
    verdict = { cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300', text: 'Tick the three manual checks before you place the order.' };
  } else {
    verdict = {
      cls: 'border-green-500/40 bg-green-500/10 text-green-300',
      text: `Ready: buy ${order.shares} shares near ${f2(order.entry)} (cancel above ${f2(plan!.maxEntry)}). Stop ${f2(order.stop)}, target ${f2(order.target)}. If neither is hit, sell at the close on ${plan!.exitDate}. Use a bracket (OCO) order if your broker has one.`,
    };
  }

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg mt-4 px-4 py-3">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-200">
          {symbol} STP Setup A Check
          <span className={`ml-2 text-[10px] font-medium px-1.5 py-0.5 rounded border ${STATUS[stp.status].cls}`}>
            {STATUS[stp.status].text}
          </span>
        </span>
        <span className="flex items-center gap-3 text-[11px] text-slate-500">
          <span>Strong stock, two-day pullback · long only · T = {stp.date}</span>
          <Link href="/strategy" className="text-blue-300 hover:underline">
            Read the rules →
          </Link>
          <button
            onClick={() => setOpen((o) => !o)}
            className="px-2 py-1 rounded border border-slate-600 bg-slate-900 text-slate-300 hover:bg-slate-700"
            aria-expanded={open}
          >
            {open ? 'Hide details ▴' : 'Show details ▾'}
          </button>
        </span>
      </div>

      <p className="text-sm text-slate-300">{summary}</p>

      {!open && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {stp.checks
            .filter((c) => c.pass !== true)
            .map((c) => (
              <Link
                key={c.id}
                href={`/strategy#${stpAnchor(STP_SECTION[c.id])}`}
                title={c.detail}
                className={`text-[11px] px-1.5 py-0.5 rounded border hover:bg-slate-700 ${
                  c.pass === null ? 'border-slate-600 text-slate-400' : 'border-red-500/40 text-red-300'
                }`}
              >
                {c.pass === null ? '?' : '✕'} {STP_SHORT[c.id]}
              </Link>
            ))}
          {history && history.signals.length > 0 && (
            <span className="text-[11px] text-slate-500 self-center ml-1">
              {`· ${history.signals.length} past signal${history.signals.length > 1 ? 's' : ''} (blue "STP" arrows on the chart)`}
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="mt-3">
          {/* 1. Signal rules */}
          <div className="grid md:grid-cols-2 gap-x-6 gap-y-2">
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
                          <span className="text-slate-200">{c.label}</span>{' '}
                          <Link href={`/strategy#${stpAnchor(STP_SECTION[c.id])}`} className="text-[10px] text-blue-300 hover:underline">
                            §{STP_SECTION[c.id]}
                          </Link>
                          <span className="block text-[11px] text-slate-500 tabular-nums">{c.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* 2. Order check for the entry day */}
          {plan && (
            <div className={SECTION}>
              <p className={SECTION_TITLE}>Order check for the entry day ({plan.entryDate})</p>
              <p className={`text-sm border rounded px-3 py-2 mb-3 ${verdict.cls}`}>{verdict.text}</p>

              <div className="flex flex-wrap gap-3 mb-3 items-end">
                <Input label="Entry price" value={entry} onChange={setEntry} hint="Your real fill price, or the price you expect" />
                <Input label="Account equity $" value={equity} onChange={onEquityChange} />
                <Input label="Cash $" value={cash} onChange={setCash} placeholder="= equity" hint="Cash you can use. Empty = same as equity" />
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] uppercase tracking-wide text-slate-500">Open STP positions</span>
                  <select
                    value={positions}
                    onChange={(e) => setPositions(Number(e.target.value))}
                    className="w-28 bg-slate-900 border border-slate-600 rounded px-2 py-1 text-sm text-white focus:outline-none focus:border-blue-500"
                  >
                    {Array.from({ length: STP_MAX_POSITIONS + 1 }, (_, n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <Input label="Their risk $" value={openRisk} onChange={setOpenRisk} hint="Planned risk (entry − stop) × shares of your open STP positions" />
                <button
                  onClick={() => setEntry(f2(plan.refEntry))}
                  className="text-[11px] px-2.5 py-1.5 rounded border border-slate-600 bg-slate-900 text-slate-300 hover:bg-slate-700 transition-colors"
                >
                  Entry = close of T {f2(plan.refEntry)}
                </button>
                {livePrice !== null && (
                  <button
                    onClick={() => setEntry(f2(livePrice))}
                    className="text-[11px] px-2.5 py-1.5 rounded border border-yellow-400/40 bg-slate-900 text-yellow-300 hover:bg-slate-700 transition-colors"
                    title="The latest trade from the live quote. Before the open this is a pre-market or overnight price, not the opening price."
                  >
                    Entry = latest trade {f2(livePrice)}
                  </button>
                )}
              </div>

              {order ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-sm mb-3">
                    <Stat label="Cancel if open above" value={f2(plan.maxEntry)} sub={`close of T + ${STP.maxGapAtr} ATR (ATR ${f2(plan.atr)})`} tone="text-amber-300" />
                    <Stat label="Stop" value={f2(order.stop)} sub={`lowest low of 3 days − ${STP.stopBufferAtr} ATR`} tone="text-red-400" />
                    <Stat label="Target (0.8R)" value={f2(order.target)} sub={`entry + 0.8 × ${f2(order.riskPerShare)}`} tone="text-green-400" />
                    <Stat label="Time exit" value={plan.exitDate} sub="sell at the close of day 3" />
                    <Stat
                      label="Shares"
                      value={order.shares.toLocaleString('en-US')}
                      sub={`${money(order.positionValue)} · limited by ${order.limitedBy === 'risk' ? 'risk' : order.limitedBy === 'position' ? '20% cap' : order.limitedBy === 'cash' ? 'cash' : '—'}`}
                    />
                    <Stat label="Risk budget" value={money(order.riskBudget)} sub="0.25% of equity, within 0.5% total" />
                    <Stat label="Planned loss / gain" value={`${money(order.plannedLoss)} / ${money(order.plannedGain)}`} sub="gaps can lose more than this" />
                  </div>

                  <ul className="flex flex-col gap-1 text-sm mb-3">
                    {order.checks.map((c, i) => (
                      <li key={i} className="flex gap-2">
                        <span className={`font-bold w-3 shrink-0 ${c.level === 'ok' ? 'text-green-400' : c.level === 'warn' ? 'text-amber-300' : 'text-red-400'}`}>
                          {c.level === 'ok' ? '✓' : c.level === 'warn' ? '!' : '✕'}
                        </span>
                        <span className="text-slate-300">{c.text}</span>
                      </li>
                    ))}
                    {MANUAL.map((text, i) => (
                      <li key={text}>
                        <label className="flex gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={manual[i]}
                            onChange={(e) => setManual((m) => m.map((v, k) => (k === i ? e.target.checked : v)))}
                            className="mt-1 accent-blue-500"
                          />
                          <span className={manual[i] ? 'text-slate-300' : 'text-amber-300'}>{text}</span>
                        </label>
                      </li>
                    ))}
                  </ul>

                  <p className="text-[11px] text-slate-400">
                    Expected value per trade (0.8R win, 1R loss, {STP_COST_R}R cost):{' '}
                    {[0.55, 0.6, 0.65, 0.7].map((w) => (
                      <span key={w} className={`ml-1.5 tabular-nums ${stpExpectancy(w) > 0 ? 'text-green-300' : 'text-red-300'}`}>
                        {(w * 100).toFixed(0)}% wins: {signedR(stpExpectancy(w))}
                      </span>
                    ))}
                    . Break-even win rate: {(STP_BREAKEVEN_WIN_RATE * 100).toFixed(1)}% before costs,{' '}
                    {(STP_BREAKEVEN_WITH_COST * 100).toFixed(1)}% after costs.
                  </p>
                </>
              ) : (
                <p className="text-sm text-red-400">Enter a positive entry price and account equity.</p>
              )}
            </div>
          )}

          {/* 3. Past signals */}
          {history && (
            <div className={SECTION}>
              <p className={SECTION_TITLE}>
                Past signals in this stock&apos;s data ({history.signals.length}) — blue &quot;STP&quot; arrows on the chart
              </p>
              {history.signals.length === 0 ? (
                <p className="text-sm text-slate-400">No Setup A signal in the data for {symbol}.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm tabular-nums">
                      <thead>
                        <tr className="text-[10px] uppercase tracking-wide text-slate-500 text-left">
                          <th className="py-1 pr-3 font-normal">Signal day (T)</th>
                          <th className="py-1 pr-3 font-normal">Entry day</th>
                          <th className="py-1 pr-3 font-normal text-right">Entry (open)</th>
                          <th className="py-1 pr-3 font-normal text-right">Stop</th>
                          <th className="py-1 pr-3 font-normal text-right">Target</th>
                          <th className="py-1 pr-3 font-normal">Exit day</th>
                          <th className="py-1 pr-3 font-normal text-right">Exit</th>
                          <th className="py-1 pr-3 font-normal">Result</th>
                          <th className="py-1 font-normal text-right">R</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...history.signals].reverse().map((s) => {
                          const target = s.entry !== null ? s.entry + STP.targetR * (s.entry - s.plan.stop) : s.plan.target;
                          return (
                            <tr key={s.date} className="border-t border-slate-700/60">
                              <td className="py-1 pr-3 text-slate-200">{s.date}</td>
                              <td className="py-1 pr-3 text-slate-400">{s.plan.entryDate}</td>
                              <td className="py-1 pr-3 text-right">{s.entry !== null ? f2(s.entry) : '—'}</td>
                              <td className="py-1 pr-3 text-right text-red-300">{f2(s.plan.stop)}</td>
                              <td className="py-1 pr-3 text-right text-green-300">{f2(target)}</td>
                              <td className="py-1 pr-3 text-slate-400">{s.exitDate ?? '—'}</td>
                              <td className="py-1 pr-3 text-right">{s.exit !== null ? f2(s.exit) : '—'}</td>
                              <td className={`py-1 pr-3 ${OUTCOME[s.outcome].cls}`}>{OUTCOME[s.outcome].text}</td>
                              <td className={`py-1 text-right ${s.r === null ? 'text-slate-500' : s.r > 0 ? 'text-green-400' : 'text-red-400'}`}>
                                {s.r !== null ? signedR(s.r) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {history.trades > 0 && history.avgR !== null && history.netR !== null && (
                    <p className="text-[11px] text-slate-400 mt-2">
                      {history.trades} finished trade{history.trades > 1 ? 's' : ''}: {history.wins} win{history.wins === 1 ? '' : 's'} (
                      {((history.wins / history.trades) * 100).toFixed(0)}%). Average {signedR(history.avgR)} before costs,{' '}
                      {signedR(history.netR)} after {STP_COST_R}R cost.{' '}
                      <span className="text-amber-300">
                        Warning: {history.trades} trade{history.trades > 1 ? 's are' : ' is'} far too few to judge the system. The STP file asks for 200 or more.
                      </span>
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500 mt-1">
                    How a past trade is counted: buy at the entry-day open (cancelled when the open is above the limit or at or below the stop), then
                    the first of stop, 0.8R target, or the day-3 close. When one day touches both stop and target, the stop counts first. No
                    slippage or commission is added to the prices.
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <p className="text-[11px] text-slate-500 mt-3">
        Rules from docs/STP_Trading_System_V1.0.md. Daily bars only; the last bar must be a finished trading day. Trading days here are
        weekdays: market holidays are not skipped. The STP file says this system is not yet tested and has no proven positive
        expectancy. Not investment advice.
      </p>
    </div>
  );
}
