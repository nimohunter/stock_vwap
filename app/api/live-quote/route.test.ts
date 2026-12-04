import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { mayUseOwnerFeed, overnightAccess } from '@/app/lib/liveQuoteAccess';

describe('overnightAccess', () => {
  it('is open locally without a secret, and fails closed on Vercel', () => {
    expect(overnightAccess(null, undefined, false)).toBe('open');
    expect(overnightAccess('anything', undefined, true)).toBe('disabled');
    expect(overnightAccess(null, '', true)).toBe('disabled');
  });

  it('locks, denies or grants when a secret is set', () => {
    expect(overnightAccess(null, 's3cret', true)).toBe('locked');
    expect(overnightAccess('wrong', 's3cret', true)).toBe('denied');
    expect(overnightAccess('s3cre', 's3cret', true)).toBe('denied'); // different length is fine
    expect(overnightAccess('s3cret', 's3cret', true)).toBe('granted');
    expect(overnightAccess('s3cret', 's3cret', false)).toBe('granted');
  });

  it('allows Tiingo only for open and granted', () => {
    expect(['open', 'disabled', 'locked', 'denied', 'granted'].filter((a) => mayUseOwnerFeed(a as never))).toEqual([
      'open',
      'granted',
    ]);
  });
});

// ---- Full route, with fake env and a fake fetch ----

const REGULAR_TIME = Date.parse('2026-12-03T21:00:01Z') / 1000; // Thu 16:00:01 EST
const yahooBody = {
  chart: {
    error: null,
    result: [
      {
        meta: { symbol: 'MU', regularMarketPrice: 761.1, regularMarketTime: REGULAR_TIME },
        timestamp: [Date.parse('2026-12-04T00:59:00Z') / 1000], // Thu 19:59 EST
        indicators: { quote: [{ close: [776.76], high: [777.55], low: [776] }] },
      },
    ],
  },
};
const tiingoBody = [{ ticker: 'MU', timestamp: '2026-12-04T02:30:00.123456789-05:00', tngoLast: 720.15, lqBidPrice: 720, lqAskPrice: 720.3 }];

const fetchMock = vi.fn(async (url: string) => {
  const body = String(url).includes('tiingo.com') ? tiingoBody : yahooBody;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
});

/** Load the route fresh with the given env, so its module-level constants pick it up. */
async function loadRoute(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ['TIINGO_API_KEY', 'LIVE_QUOTE_SECRET', 'VERCEL']) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  return (await import('./route')).GET;
}

async function call(GET: (r: NextRequest) => Promise<Response>, secret?: string) {
  const req = new NextRequest('http://localhost/api/live-quote?symbol=MU', {
    headers: secret ? { 'x-live-quote-secret': secret } : {},
  });
  const res = await GET(req);
  return (await res.json()).quote;
}

const tiingoCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('tiingo.com')).length;

describe('GET /api/live-quote', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T07:35:00Z')); // Fri 02:35 EST, overnight
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    process.env = { ...saved };
  });

  it('local without a secret: uses Tiingo overnight', async () => {
    const q = await call(await loadRoute({ TIINGO_API_KEY: 'k' }));
    expect(q.source).toBe('tiingo');
    expect(q.price).toBe(720.15);
    expect(q.session).toBe('overnight');
  });

  it('Vercel without a secret: never calls Tiingo', async () => {
    const q = await call(await loadRoute({ TIINGO_API_KEY: 'k', VERCEL: '1' }));
    expect(q.overnightFeed).toBe('off');
    expect(q.price).toBe(776.76);
    expect(tiingoCalls()).toBe(0);
  });

  it('Vercel with a secret: public visitors are locked out, a wrong secret is denied', async () => {
    const GET = await loadRoute({ TIINGO_API_KEY: 'k', LIVE_QUOTE_SECRET: 's3cret', VERCEL: '1' });
    expect((await call(GET)).overnightFeed).toBe('locked');
    expect((await call(GET, 'wrong')).overnightFeed).toBe('denied');
    expect(tiingoCalls()).toBe(0);
  });

  it('Vercel with the right secret: owner gets the Tiingo price, never the token', async () => {
    const GET = await loadRoute({ TIINGO_API_KEY: 'tok-123', LIVE_QUOTE_SECRET: 's3cret', VERCEL: '1' });
    const q = await call(GET, 's3cret');
    expect(q.source).toBe('tiingo');
    expect(q.price).toBe(720.15);
    expect(JSON.stringify(q)).not.toContain('tok-123');
  });

  it('calls Tiingo at most once per minute per symbol', async () => {
    const GET = await loadRoute({ TIINGO_API_KEY: 'k' });
    await call(GET);
    await call(GET);
    expect(tiingoCalls()).toBe(1);
    vi.setSystemTime(new Date('2026-12-04T07:36:01Z'));
    await call(GET);
    expect(tiingoCalls()).toBe(2);
  });

  it('does not call Tiingo outside the overnight session', async () => {
    vi.setSystemTime(new Date('2026-12-04T15:00:00Z')); // Fri 10:00 EST, regular
    const q = await call(await loadRoute({ TIINGO_API_KEY: 'k' }));
    expect(q.overnightFeed).toBe('idle');
    expect(tiingoCalls()).toBe(0);
  });
});
