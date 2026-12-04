/**
 * Live (on-demand) quote from Yahoo's 1-minute chart with pre/post-market bars.
 *
 * Coverage, verified 2026-12-04 at 02:15 ET: Yahoo returns pre-market (04:00–09:30 ET),
 * regular (09:30–16:00) and after-hours (16:00–20:00) bars. It returns NO bars for the
 * overnight session (20:00–04:00 ET). During overnight the newest price is the last
 * after-hours trade.
 *
 * Overnight prices come from Tiingo's free "24x5 Consolidated Real-time" feed, only when
 * TIINGO_API_KEY is set (server-side). Tiingo's free plan is licensed for internal use
 * only, so set the key in .env.local for local use, not on the public Vercel deployment.
 * Tiingo's `tngoLast` is the last trade OR the bid/ask mid when Tiingo judges the mid a
 * good proxy, so an overnight price is labelled as such.
 *
 * The daily bars in app/data and every indicator stay regular-session only. The live
 * quote is shown next to them, never mixed into them.
 */

export type Session = 'pre' | 'regular' | 'post' | 'overnight' | 'weekend';

export interface LiveQuote {
  symbol: string;
  /** Last traded price Yahoo has (any session). */
  price: number;
  /** Unix ms of that trade's 1-minute bar. */
  time: number;
  /** Session the last price comes from. */
  session: Exclude<Session, 'weekend'>;
  /** Where the price comes from. */
  source: 'yahoo' | 'tiingo';
  /**
   * Overnight feed status: 'off' = no TIINGO_API_KEY (or no LIVE_QUOTE_SECRET on Vercel);
   * 'locked' = owner-only, this browser sent no secret; 'denied' = wrong secret;
   * 'idle' = not overnight, not called; 'used' = Tiingo price shown;
   * 'no-newer' = Tiingo had nothing newer than Yahoo; 'error'.
   */
  overnightFeed: 'off' | 'locked' | 'denied' | 'idle' | 'used' | 'no-newer' | 'error';
  /** Bid / ask from the overnight feed (not executable quotes). */
  bid?: number | null;
  ask?: number | null;
  /** Session at the moment of the request. */
  nowSession: Session;
  /** Latest regular-session price (the close once the session ends). */
  regularPrice: number;
  /** Unix ms of regularPrice. */
  regularTime: number;
  /** Date (YYYY-MM-DD, New York) of the latest regular session Yahoo knows. */
  regularDate: string;
  /** High / low of the extended-hours bars after the latest regular close (null when none). */
  extHigh: number | null;
  extLow: number | null;
  fetchedAt: number;
}

const NY = 'America/New_York';

export const SESSION_LABEL: Record<Session, string> = {
  pre: 'Pre-market',
  regular: 'Regular session',
  post: 'After-hours',
  overnight: 'Overnight',
  weekend: 'Weekend',
};

/** "Dec 3, 19:59 ET" */
export const formatEt = (ms: number) =>
  new Date(ms).toLocaleString('en-US', {
    timeZone: NY,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }) + ' ET';

/** "After-hours · Dec 3, 19:59 ET" */
export const quoteLabel = (q: Pick<LiveQuote, 'session' | 'time'>) => `${SESSION_LABEL[q.session]} · ${formatEt(q.time)}`;

function nyParts(ms: number): { weekday: string; minutes: number; date: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: NY,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return {
    weekday: parts.weekday,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

/** New York calendar date (YYYY-MM-DD) of a Unix ms timestamp. */
export const nyDate = (ms: number) => nyParts(ms).date;

/**
 * US equity session by New York clock time. Does not know market holidays: on a holiday
 * it still says "pre"/"regular"/"post", but Yahoo then simply has no new bars.
 */
export function sessionAt(ms: number): Session {
  const { weekday, minutes } = nyParts(ms);
  // Overnight trading runs Sunday 20:00 → Friday 04:00 ET.
  if (weekday === 'Sat') return 'weekend';
  if (weekday === 'Sun') return minutes >= 20 * 60 ? 'overnight' : 'weekend';
  if (weekday === 'Fri' && minutes >= 20 * 60) return 'weekend';
  if (minutes < 4 * 60 || minutes >= 20 * 60) return 'overnight';
  if (minutes < 9 * 60 + 30) return 'pre';
  if (minutes < 16 * 60) return 'regular';
  return 'post';
}

interface YahooChart {
  chart?: {
    error?: { description?: string } | null;
    result?: {
      meta?: { symbol?: string; regularMarketPrice?: number; regularMarketTime?: number };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[] }[] };
    }[];
  };
}

/** Parse a Yahoo v8 chart response (interval=1m, includePrePost=true). Throws on unusable data. */
export function parseYahooChart(json: YahooChart, now: number): LiveQuote {
  const err = json.chart?.error;
  if (err) throw new Error(err.description ?? 'Yahoo returned an error');
  const r = json.chart?.result?.[0];
  const meta = r?.meta;
  if (!r || !meta || typeof meta.regularMarketPrice !== 'number' || typeof meta.regularMarketTime !== 'number') {
    throw new Error('Yahoo response has no regular-market price');
  }
  const ts = r.timestamp ?? [];
  const q = r.indicators?.quote?.[0] ?? {};
  const close = q.close ?? [];
  const high = q.high ?? [];
  const low = q.low ?? [];

  const regularTime = meta.regularMarketTime * 1000;
  const regularPrice = meta.regularMarketPrice;

  // Newest bar with a price.
  let lastIdx = -1;
  for (let i = ts.length - 1; i >= 0; i--) {
    if (typeof close[i] === 'number') {
      lastIdx = i;
      break;
    }
  }

  let price = regularPrice;
  let time = regularTime;
  let fromExtended = false;
  if (lastIdx >= 0 && ts[lastIdx] * 1000 > regularTime) {
    price = close[lastIdx] as number;
    time = ts[lastIdx] * 1000;
    fromExtended = true;
  }

  // Extended-hours range after the latest regular-session trade.
  let extHigh: number | null = null;
  let extLow: number | null = null;
  for (let i = 0; i < ts.length; i++) {
    if (ts[i] * 1000 <= regularTime) continue;
    const h = high[i];
    const l = low[i];
    if (typeof h === 'number') extHigh = extHigh === null ? h : Math.max(extHigh, h);
    if (typeof l === 'number') extLow = extLow === null ? l : Math.min(extLow, l);
  }

  // Yahoo stamps the regular close at 16:00:01 ET, which the clock calls "post"; the
  // regular-market price is regular by definition.
  const lastSession = fromExtended ? sessionAt(time) : 'regular';
  return {
    symbol: meta.symbol ?? '',
    price,
    time,
    // A trade is never stamped overnight/weekend by Yahoo; if the clock says so, call it post.
    session: lastSession === 'pre' || lastSession === 'regular' ? lastSession : 'post',
    source: 'yahoo',
    overnightFeed: 'off',
    nowSession: sessionAt(now),
    regularPrice,
    regularTime,
    regularDate: nyDate(regularTime),
    extHigh,
    extLow,
    fetchedAt: now,
  };
}

export interface TiingoQuote {
  price: number;
  time: number;
  bid: number | null;
  ask: number | null;
}

const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Parse Tiingo's /tiingo/equity/intraday response (an array of objects, or one object).
 * Returns null when there is no usable price. Timestamps carry nanoseconds
 * ("2019-01-30T10:33:38.186520297-05:00"); they are cut to milliseconds before parsing.
 */
export function parseTiingo(json: unknown, symbol: string): TiingoQuote | null {
  const rows = Array.isArray(json) ? json : [json];
  const row = rows.find(
    (r): r is Record<string, unknown> =>
      typeof r === 'object' && r !== null && String((r as Record<string, unknown>).ticker ?? '').toUpperCase() === symbol.toUpperCase(),
  );
  if (!row) return null;
  const price = numOrNull(row.tngoLast) ?? numOrNull(row.last);
  if (price === null || price <= 0 || typeof row.timestamp !== 'string') return null;
  const time = Date.parse(row.timestamp.replace(/(\.\d{3})\d+/, '$1'));
  if (!Number.isFinite(time)) return null;
  return { price, time, bid: numOrNull(row.lqBidPrice) ?? numOrNull(row.bidPrice), ask: numOrNull(row.lqAskPrice) ?? numOrNull(row.askPrice) };
}

/** Use the Tiingo price when it is newer than Yahoo's last trade. */
export function mergeOvernight(q: LiveQuote, t: TiingoQuote | null): LiveQuote {
  if (!t || t.time <= q.time) return { ...q, overnightFeed: 'no-newer' };
  const s = sessionAt(t.time);
  return {
    ...q,
    price: t.price,
    time: t.time,
    session: s === 'weekend' ? 'post' : s,
    source: 'tiingo',
    overnightFeed: 'used',
    bid: t.bid,
    ask: t.ask,
    extHigh: q.extHigh === null ? t.price : Math.max(q.extHigh, t.price),
    extLow: q.extLow === null ? t.price : Math.min(q.extLow, t.price),
  };
}
