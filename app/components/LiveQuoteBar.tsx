'use client';

import { LiveQuote, quoteLabel, Session, SESSION_LABEL } from '@/app/lib/liveQuote';

interface Props {
  symbol: string;
  quote: LiveQuote | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  /** Last close in the local daily data, and its date: the base every indicator uses. */
  lastClose: number;
  lastBarDate: string;
}

const SESSION_STYLE: Record<Session, string> = {
  pre: 'bg-sky-500/15 text-sky-300',
  regular: 'bg-green-500/15 text-green-300',
  post: 'bg-purple-500/15 text-purple-300',
  overnight: 'bg-slate-600/30 text-slate-300',
  weekend: 'bg-slate-600/30 text-slate-300',
};

const localTime = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hourCycle: 'h23' });

export default function LiveQuoteBar({ symbol, quote, loading, error, onRefresh, lastClose, lastBarDate }: Props) {
  const change = quote ? (quote.price / lastClose - 1) * 100 : null;
  const noNewTrades = quote && (quote.nowSession === 'overnight' || quote.nowSession === 'weekend');
  const dataBehind = quote && quote.regularDate > lastBarDate;

  return (
    <div className="bg-slate-800 border border-slate-700 rounded-lg px-4 py-2.5 mb-2 flex flex-col gap-1.5">
      <div className="flex items-center flex-wrap gap-x-4 gap-y-2">
        <span className="text-[10px] uppercase tracking-wide text-slate-500">{symbol} latest trade</span>

        {quote && change !== null && (
          <>
            <span className="text-lg font-bold tabular-nums text-white">${quote.price.toFixed(2)}</span>
            <span className={`text-sm font-semibold tabular-nums ${change >= 0 ? 'text-green-400' : 'text-red-400'}`}>
              {change >= 0 ? '+' : ''}
              {change.toFixed(2)}%
              <span className="text-[11px] font-normal text-slate-500"> vs {lastBarDate} close ${lastClose.toFixed(2)}</span>
            </span>
            <span className={`text-[11px] font-medium px-1.5 py-0.5 rounded ${SESSION_STYLE[quote.session]}`}>
              {quoteLabel(quote)}
            </span>
            {quote.extHigh !== null && quote.extLow !== null && (
              <span className="text-[11px] text-slate-400 tabular-nums" title="High and low of all pre/post-market trades after the latest regular-session close">
                Ext-hours range {quote.extLow.toFixed(2)} – {quote.extHigh.toFixed(2)}
              </span>
            )}
          </>
        )}
        {!quote && !error && <span className="text-sm text-slate-400">{loading ? 'Loading…' : '—'}</span>}
        {error && <span className="text-sm text-red-400">Could not load the latest price: {error}</span>}

        <div className="ml-auto flex items-center gap-2">
          {quote && <span className="text-[11px] text-slate-500">checked {localTime(quote.fetchedAt)}</span>}
          <button
            onClick={onRefresh}
            disabled={loading}
            className="text-[11px] px-2.5 py-1 rounded border border-slate-600 bg-slate-900 text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition-colors"
            title="Fetch the newest price from Yahoo now (pre-market, regular and after-hours)"
          >
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {noNewTrades && (
        <p className="text-[11px] text-slate-400">
          Now: <span className="text-slate-300">{SESSION_LABEL[quote.nowSession]}</span>. Yahoo has no overnight
          (20:00–04:00 ET) trades, so this is the last {SESSION_LABEL[quote.session].toLowerCase()} price. New prices
          start at the 04:00 ET pre-market open.
        </p>
      )}
      {dataBehind && (
        <p className="text-[11px] text-amber-300">
          A newer regular session ({quote.regularDate}) closed at ${quote.regularPrice.toFixed(2)}, but the chart and
          indicators still end at {lastBarDate}. Run <code>npm run dev</code> to download it, or wait for the nightly
          update.
        </p>
      )}
      <p className="text-[10px] text-slate-600">
        Chart, indicators and key levels use regular-session daily closes only. The latest trade is shown next to them
        as a dashed line on the chart and a row in Key Levels.
      </p>
    </div>
  );
}
