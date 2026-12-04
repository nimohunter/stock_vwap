'use client';

import { useMemo } from 'react';
import { DailyBar } from '@/app/lib/bars';
import { computeKeyLevels, LevelGroup, LevelZone, OptionsLevelsInput } from '@/app/lib/keyLevels';

interface Props {
  symbol: string;
  bars: DailyBar[];
  options: OptionsLevelsInput | null;
  anchored: { vwap: number; from: string } | null;
  /** Latest trade from any session, shown as its own row; distances stay measured from the last close. */
  live?: { price: number; label: string } | null;
}

type Row = { kind: 'zone'; price: number; z: LevelZone } | { kind: 'close'; price: number } | { kind: 'live'; price: number };

const GROUP_STYLE: Record<LevelGroup, string> = {
  ma: 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30',
  vwap: 'bg-blue-500/10 text-blue-300 border-blue-500/30',
  volume: 'bg-amber-500/10 text-amber-200 border-amber-500/30',
  options: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
  range: 'bg-purple-500/10 text-purple-300 border-purple-500/30',
};

const SIDE_STYLE: Record<LevelZone['side'], string> = {
  resistance: 'text-red-400',
  support: 'text-green-400',
  'at-price': 'text-amber-300',
};

const fmt = (v: number) => v.toFixed(2);
const signed = (v: number, digits: number) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;

function ZoneRow({ z }: { z: LevelZone }) {
  const range = z.levels.length > 1 ? `${fmt(z.low)} – ${fmt(z.high)}` : fmt(z.price);
  return (
    <tr className="border-t border-slate-700/60">
      <td className={`py-1.5 pr-3 font-semibold tabular-nums whitespace-nowrap ${SIDE_STYLE[z.side]}`}>{range}</td>
      <td className="py-1.5 pr-3 tabular-nums text-slate-300 whitespace-nowrap">{signed(z.distPct, 1)}%</td>
      <td className="py-1.5 pr-3 tabular-nums text-slate-400 whitespace-nowrap">
        {z.distAtr !== null ? `${signed(z.distAtr, 2)} ATR` : '—'}
      </td>
      <td className="py-1.5">
        <div className="flex flex-wrap gap-1">
          {z.levels.map((l) => (
            <span
              key={l.label}
              className={`text-[11px] px-1.5 py-0.5 rounded border ${GROUP_STYLE[l.group]}`}
              title={`${l.label}: ${fmt(l.price)}`}
            >
              {l.label} <span className="tabular-nums opacity-70">{fmt(l.price)}</span>
            </span>
          ))}
        </div>
      </td>
    </tr>
  );
}

export default function KeyLevelsPanel({ symbol, bars, options, anchored, live = null }: Props) {
  const r = useMemo(() => computeKeyLevels(bars, options, anchored), [bars, options, anchored]);
  if (!r) return null;

  // One ladder, highest price at the top. On equal prices the zone comes first (stable sort).
  const zones = [...r.resistance, ...r.atPrice, ...r.support];
  const rows: Row[] = [
    ...zones.map((z) => ({ kind: 'zone' as const, price: z.price, z })),
    { kind: 'close' as const, price: r.price },
    ...(live ? [{ kind: 'live' as const, price: live.price }] : []),
  ].sort((a, b) => b.price - a.price);
  const liveZone = live ? zones.find((z) => z.levels.length > 1 && z.low <= live.price && live.price <= z.high) : undefined;

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg mt-4 px-4 py-3">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
        <span className="text-sm font-semibold text-slate-200">{symbol} Key Levels</span>
        <span className="text-[11px] text-slate-500">
          as of {r.date}
          {r.atr !== null && ` · ATR 14 = ${fmt(r.atr)} (${((r.atr / r.price) * 100).toFixed(1)}% of price)`}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-slate-500 text-left">
              <th className="pb-1 pr-3 font-medium">Level / zone</th>
              <th className="pb-1 pr-3 font-medium">Distance</th>
              <th className="pb-1 pr-3 font-medium">In ATR</th>
              <th className="pb-1 font-medium">Sources</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) =>
              row.kind === 'zone' ? (
                <ZoneRow key={`z${row.z.low}`} z={row.z} />
              ) : row.kind === 'close' ? (
                <tr key="close" className="border-t border-amber-500/50 bg-amber-500/5">
                  <td className="py-1.5 pr-3 font-bold tabular-nums text-white">{fmt(r.price)}</td>
                  <td colSpan={3} className="py-1.5 text-[11px] text-amber-300">◀ last close ({r.date})</td>
                </tr>
              ) : (
                <tr key="live" className="border-t border-yellow-400/50 bg-yellow-400/5">
                  <td className="py-1.5 pr-3 font-bold tabular-nums text-yellow-300">{fmt(row.price)}</td>
                  <td className="py-1.5 pr-3 tabular-nums text-slate-300">{signed((row.price / r.price - 1) * 100, 1)}%</td>
                  <td className="py-1.5 pr-3 tabular-nums text-slate-400">
                    {r.atr !== null ? `${signed((row.price - r.price) / r.atr, 2)} ATR` : '—'}
                  </td>
                  <td className="py-1.5 text-[11px] text-yellow-300">
                    ◀ latest trade ({live!.label})
                    {liveZone && (
                      <span className="text-slate-400">
                        {' '}
                        · inside the {fmt(liveZone.low)} – {fmt(liveZone.high)} zone
                      </span>
                    )}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] text-slate-500 mt-3">
        <span className="text-red-400">Red</span> = resistance above the price,{' '}
        <span className="text-green-400">green</span> = support below,{' '}
        <span className="text-amber-300">amber</span> = within 0.5% of the price. Levels less than 1% apart merge into
        one zone; a zone with many sources is usually stronger than a single line. POC = the price with the most
        volume over 20 days; VAH/VAL = the range holding 70% of that volume. The volume profile is built from daily
        bars, so it spreads each day&apos;s volume evenly over its high–low range. MA, VWAP, volume and range levels use
        the last daily close; options levels
        {options?.asOf ? ` are from the ${options.asOf.slice(0, 10)} snapshot and` : ''} can lag the price. Not
        investment advice.
      </p>
    </div>
  );
}
