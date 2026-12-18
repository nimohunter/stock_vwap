import fs from 'fs';
import path from 'path';
import Link from 'next/link';
import type { Metadata } from 'next';
import StrategyDoc from './StrategyDoc';
import { loadLocalBars } from '@/app/lib/localData';
import { loadStp } from '@/app/lib/stpData';
import { STP_BENCHMARK, STP_COST_R, STP_POOL, STP_SECTION, STP_SHORT, stpAnchor, StpOutcome } from '@/app/lib/stp';

export const metadata: Metadata = { title: 'STP V1.0 Strategy · Stock VWAP Analyzer' };

const DOC = path.join(process.cwd(), 'docs', 'STP_Trading_System_V1.0.md');
// The site font (Geist) has no Chinese glyphs; name common Chinese system fonts as fallbacks.
const CJK_FONT = {
  fontFamily: 'var(--font-geist-sans), "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", sans-serif',
};

/** Section headings for the contents list: "## 4. 六层筛选框架" and "### 4.1 市场环境". */
function contents(md: string) {
  const out: { id: string; text: string; level: 2 | 3 }[] = [];
  let inFence = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('```')) inFence = !inFence;
    if (inFence) continue;
    const m = line.match(/^(##|###) ((\d+)(?:\.(\d+))?\.?\s+(.*))$/);
    if (m) out.push({ id: stpAnchor(m[4] ? `${m[3]}.${m[4]}` : m[3]), text: m[2], level: m[1] === '##' ? 2 : 3 });
  }
  return out;
}

const STATUS_STYLE = {
  signal: 'bg-green-500/20 text-green-300 border-green-500/40',
  waiting: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  none: 'bg-slate-700 text-slate-300 border-slate-600',
} as const;
const STATUS_TEXT = { signal: 'SIGNAL', waiting: 'WAITING', none: 'NO SETUP' } as const;
const OUTCOME_TEXT: Record<StpOutcome, string> = {
  target: 'target hit',
  stop: 'stop hit',
  time: 'day-3 close',
  'cancelled-gap-up': 'cancelled: opened too high',
  'cancelled-below-stop': 'cancelled: opened below stop',
  open: 'still running',
};
const signedR = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;
const Sec = ({ s }: { s: string }) => (
  <a href={`#${stpAnchor(s)}`} className="text-[10px] text-blue-300 hover:underline">
    §{s}
  </a>
);

export default function StrategyPage() {
  const md = fs.readFileSync(DOC, 'utf-8');
  const toc = contents(md);
  const qqq = loadLocalBars(STP_BENCHMARK);
  const rows = STP_POOL.map((symbol) => ({ symbol, ...loadStp(symbol, qqq) }));
  const asOf = rows.find((r) => r.stp)?.stp?.date ?? '';

  const past = rows
    .flatMap((r) => r.history.signals.map((s) => ({ symbol: r.symbol, ...s })))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const closed = past.filter((s) => s.r !== null);
  const wins = closed.filter((s) => (s.r as number) > 0).length;
  const avgR = closed.length ? closed.reduce((a, s) => a + (s.r as number), 0) / closed.length : 0;

  return (
    <main className="min-h-screen bg-slate-900 text-white p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-6 flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">STP V1.0 — Strong-Stock Pullback Strategy</h1>
            <p className="text-slate-400 text-sm mt-1">Your trading rules, today&apos;s check on every stock, and how past signals worked out.</p>
            <p className="text-xs text-slate-500 mt-1">Data as of {asOf}</p>
          </div>
          <Link href="/" className="text-xs px-3 py-1.5 rounded border border-slate-600 bg-slate-800 text-slate-300 hover:bg-slate-700">
            ← Stock page
          </Link>
        </div>

        {/* 1. Honest status first: the file itself says the system is unproven. */}
        <section className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 mb-4">
          <p className="text-sm font-semibold text-amber-300 mb-1">Status: not proven. Practice only — do not trade real money with V1.0.</p>
          <ul className="text-sm text-slate-300 list-disc pl-5 space-y-0.5">
            <li>
              Last 2 years, 8 tech stocks (the site&apos;s data): {past.length} signals, {closed.length} finished trades, {wins} wins (
              {closed.length ? ((wins / closed.length) * 100).toFixed(0) : 0}%), average {signedR(avgR)} before costs,{' '}
              {signedR(avgR - STP_COST_R)} after {STP_COST_R}R cost.
            </li>
            <li>
              10-year research on 2026-12-18 (2017–2026, all 11 tickers): 169 trades, 57% wins, +0.01R per trade after costs. The 95% range was
              −0.11R to +0.13R, so there is no proven edge. Buy and hold QQQ gave +408% over the same time.
            </li>
            <li>The system needs a win rate above 58.3% after costs (section <Sec s="7" />). So far it is just below that line.</li>
          </ul>
        </section>

        {/* 2. How to learn */}
        <section className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-3 mb-4">
          <p className="text-sm font-semibold text-slate-200 mb-1">How to learn the strategy with this page</p>
          <ol className="text-sm text-slate-300 list-decimal pl-5 space-y-0.5">
            <li>
              Read sections <Sec s="1" />, <Sec s="4" /> and <Sec s="5" /> below. They are the core rules.
            </li>
            <li>
              Check the &quot;Today&quot; table. Pick one stock and say for each ✕ which rule failed and why. Each rule links to its section.
            </li>
            <li>
              Open the past signals. On the stock page, find the blue &quot;STP&quot; arrow on the chart and look at the next 3 days.
            </li>
            <li>
              Practice on paper only (section <Sec s="13" />). Write every signal in the trade log (section <Sec s="12" />), also the ones
              you skip.
            </li>
          </ol>
        </section>

        {/* 3. Today */}
        <section className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-3 mb-4">
          <p className="text-sm font-semibold text-slate-200 mb-2">Today: Setup A check on {asOf} (last daily bar)</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-slate-500 text-left">
                  <th className="py-1 pr-3 font-normal">Stock</th>
                  <th className="py-1 pr-3 font-normal">Status</th>
                  <th className="py-1 pr-3 font-normal">Rules passed</th>
                  <th className="py-1 font-normal">Failed rules</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ symbol, stp }) =>
                  stp ? (
                    <tr key={symbol} className="border-t border-slate-700/60 align-top">
                      <td className="py-1.5 pr-3">
                        <Link href={`/?symbol=${symbol}`} className="text-blue-300 hover:underline font-semibold">
                          {symbol}
                        </Link>
                      </td>
                      <td className="py-1.5 pr-3">
                        <span className={`whitespace-nowrap text-[10px] font-medium px-1.5 py-0.5 rounded border ${STATUS_STYLE[stp.status]}`}>
                          {STATUS_TEXT[stp.status]}
                        </span>
                      </td>
                      <td className="py-1.5 pr-3 tabular-nums text-slate-300">
                        {stp.checks.filter((c) => c.pass === true).length} / {stp.checks.length}
                      </td>
                      <td className="py-1.5">
                        <span className="flex flex-wrap gap-1.5">
                          {stp.checks
                            .filter((c) => c.pass !== true)
                            .map((c) => (
                              <a
                                key={c.id}
                                href={`#${stpAnchor(STP_SECTION[c.id])}`}
                                title={c.detail}
                                className={`text-[11px] px-1.5 py-0.5 rounded border hover:bg-slate-700 ${
                                  c.pass === null ? 'border-slate-600 text-slate-400' : 'border-red-500/40 text-red-300'
                                }`}
                              >
                                {c.pass === null ? '?' : '✕'} {STP_SHORT[c.id]} <span className="text-blue-300">§{STP_SECTION[c.id]}</span>
                              </a>
                            ))}
                        </span>
                      </td>
                    </tr>
                  ) : null,
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* 4. Past signals */}
        <section className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-3 mb-6">
          <p className="text-sm font-semibold text-slate-200 mb-2">
            Past signals on all 8 stocks (last 2 years) — newest first
          </p>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-slate-800">
                <tr className="text-[10px] uppercase tracking-wide text-slate-500 text-left">
                  <th className="py-1 pr-3 font-normal">Signal day</th>
                  <th className="py-1 pr-3 font-normal">Stock</th>
                  <th className="py-1 pr-3 font-normal text-right">Entry</th>
                  <th className="py-1 pr-3 font-normal text-right">Stop</th>
                  <th className="py-1 pr-3 font-normal text-right">Exit</th>
                  <th className="py-1 pr-3 font-normal">Result</th>
                  <th className="py-1 font-normal text-right">R</th>
                </tr>
              </thead>
              <tbody>
                {past.map((s) => (
                  <tr key={`${s.symbol}${s.date}`} className="border-t border-slate-700/60">
                    <td className="py-1 pr-3 text-slate-200">{s.date}</td>
                    <td className="py-1 pr-3">
                      <Link href={`/?symbol=${s.symbol}`} className="text-blue-300 hover:underline">
                        {s.symbol}
                      </Link>
                    </td>
                    <td className="py-1 pr-3 text-right">{s.entry !== null ? s.entry.toFixed(2) : '—'}</td>
                    <td className="py-1 pr-3 text-right text-red-300">{s.plan.stop.toFixed(2)}</td>
                    <td className="py-1 pr-3 text-right">{s.exit !== null ? `${s.exit.toFixed(2)} (${s.exitDate})` : '—'}</td>
                    <td className="py-1 pr-3 text-slate-300">{OUTCOME_TEXT[s.outcome]}</td>
                    <td className={`py-1 text-right ${s.r === null ? 'text-slate-500' : s.r > 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {s.r !== null ? signedR(s.r) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            Each trade: buy at the next open, then the first of stop, 0.8R target or the day-3 close. When a day touches both, the stop counts
            first. See section <Sec s="11" />.
          </p>
        </section>

        {/* 5. The document */}
        <div className="flex gap-8 items-start">
          <nav style={CJK_FONT} className="hidden lg:block w-60 shrink-0 sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto text-sm">
            <p className="text-[10px] uppercase tracking-wide text-slate-500 mb-2">Contents</p>
            <ul className="space-y-1">
              {toc.map((h) => (
                <li key={h.id} className={h.level === 3 ? 'pl-3' : ''}>
                  <a href={`#${h.id}`} className={`hover:text-blue-300 ${h.level === 2 ? 'text-slate-200' : 'text-slate-400 text-xs'}`}>
                    {h.text}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <article className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-800/40 px-5 py-4" style={CJK_FONT}>
            <p className="text-[11px] text-slate-500 mb-2">Original document: docs/STP_Trading_System_V1.0.md (in Chinese, as written).</p>
            <StrategyDoc markdown={md} />
          </article>
        </div>
      </div>
    </main>
  );
}
