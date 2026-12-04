'use client';

import { LiveQuote, quoteLabel, Session, SESSION_LABEL } from '@/app/lib/liveQuote';

interface Props {
  symbol: string;
  quote: LiveQuote | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  /** Owner secret for private overnight prices is stored in this browser. */
  hasSecret: boolean;
  onUnlock: () => void;
  onForget: () => void;
  /** Last close in the local daily data, and its date: the base every indicator uses. */
  lastClose: number;
  lastBarDate: string;
}

const SESSION_STYLE: Record<Session, string> = {
  pre: 'bg-sky-500/15 text-sky-300',
  regular: 'bg-green-500/15 text-green-300',
  post: 'bg-purple-500/15 text-purple-300',
  overnight: 'bg-indigo-500/20 text-indigo-300',
  weekend: 'bg-slate-600/30 text-slate-300',
};

const localTime = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hourCycle: 'h23' });

export default function LiveQuoteBar({
  symbol,
  quote,
  loading,
  error,
  onRefresh,
  hasSecret,
  onUnlock,
  onForget,
  lastClose,
  lastBarDate,
}: Props) {
  const change = quote ? (quote.price / lastClose - 1) * 100 : null;
  const now = quote?.nowSession;
  const usingTiingo = quote?.source === 'tiingo';
  // Show the note whenever the market is closed or overnight and no overnight price is shown.
  const stalePrice = quote && (now === 'weekend' || (now === 'overnight' && !usingTiingo));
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
              {usingTiingo && ' · Tiingo'}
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
          {hasSecret && quote?.overnightFeed !== 'denied' ? (
            <button
              onClick={onForget}
              className="text-[11px] px-1.5 py-1 rounded text-slate-500 hover:text-slate-300 transition-colors"
              title="Private overnight prices are unlocked in this browser. Click to forget the secret."
            >
              🔓
            </button>
          ) : (
            (quote?.overnightFeed === 'locked' || quote?.overnightFeed === 'denied') && (
              <button
                onClick={onUnlock}
                className="text-[11px] px-1.5 py-1 rounded text-slate-500 hover:text-slate-300 transition-colors"
                title="Owner only: unlock private overnight prices with the site secret"
              >
                🔒
              </button>
            )
          )}
          <button
            onClick={onRefresh}
            disabled={loading}
            className="text-[11px] px-2.5 py-1 rounded border border-slate-600 bg-slate-900 text-slate-200 hover:bg-slate-700 disabled:opacity-50 transition-colors"
            title="Fetch the newest price now. For tickers with options data, also refresh the options levels (owner only, at most once per 30 min and 3 times per day)."
          >
            {loading ? 'Refreshing…' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {stalePrice && now === 'weekend' && (
        <p className="text-[11px] text-slate-400">
          Now: <span className="text-slate-300">Weekend</span>. No session trades until Sunday 20:00 ET (overnight) or
          Monday 04:00 ET (pre-market).
        </p>
      )}
      {stalePrice && now === 'overnight' && (
        <p className="text-[11px] text-slate-400">
          Now: <span className="text-slate-300">Overnight</span>. Yahoo has no overnight (20:00–04:00 ET) trades, so this
          is the last {SESSION_LABEL[quote.session].toLowerCase()} price.{' '}
          {quote.overnightFeed === 'off' && (
            <>
              Overnight prices need a Tiingo key (<code>TIINGO_API_KEY</code>).
            </>
          )}
          {quote.overnightFeed === 'denied' && (
            <span className="text-red-400">The saved owner secret is wrong. Click 🔒 to enter it again.</span>
          )}
          {quote.overnightFeed === 'error' && <span className="text-red-400">The Tiingo overnight request failed.</span>}
          {quote.overnightFeed === 'no-newer' && 'Tiingo has no newer overnight price for this ticker.'}
        </p>
      )}
      {usingTiingo && (
        <p className="text-[11px] text-slate-400">
          Overnight price from Tiingo&apos;s 24x5 feed. It is the last trade or the bid/ask mid
          {quote.bid != null && quote.ask != null && ` (bid ${quote.bid.toFixed(2)} / ask ${quote.ask.toFixed(2)})`}.
          Overnight volume is thin, so this price can move far on few shares.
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
