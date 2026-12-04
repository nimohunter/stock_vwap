import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';

// A real FlashAlpha payload shape: the stored MU summary with a newer as_of.
const stored = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'app/data/MU.options.json'), 'utf-8')).summary;
const NEW_AS_OF = '2099-01-01T00:00:00.000Z';
const freshBody = { ...stored, as_of: NEW_AS_OF, exposure: { ...stored.exposure, call_wall: 12345 } };

let flashStatus = 200;
const RESET_S = Date.parse('2026-12-05T00:00:00Z') / 1000;
const fetchMock = vi.fn(async () =>
  new Response(JSON.stringify(freshBody), {
    status: flashStatus,
    headers: {
      'Content-Type': 'application/json',
      'x-ratelimit-limit': '5',
      'x-ratelimit-remaining': flashStatus === 429 ? '0' : '3',
      'x-ratelimit-reset': String(RESET_S),
    },
  }),
);

async function loadRoute(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const k of ['FLASHALPHA_API_KEY', 'LIVE_QUOTE_SECRET', 'VERCEL']) {
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  return (await import('./route')).GET;
}

async function call(GET: (r: NextRequest) => Promise<Response>, query: string, secret?: string) {
  const res = await GET(new NextRequest(`http://localhost/api/options-levels?${query}`, { headers: secret ? { 'x-live-quote-secret': secret } : {} }));
  return { body: await res.json(), cache: res.headers.get('Cache-Control') };
}

describe('GET /api/options-levels', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T07:00:00Z'));
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockClear();
    flashStatus = 200;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    process.env = { ...saved };
  });

  it('without refresh: serves the daily file and never calls FlashAlpha', async () => {
    const { body } = await call(await loadRoute({ FLASHALPHA_API_KEY: 'k' }), 'symbol=MU');
    expect(body.options.asOf).toBe(stored.as_of);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('local owner refresh: calls FlashAlpha once, then serves the fresh copy to everyone', async () => {
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k' });
    const r = await call(GET, 'symbol=MU&refresh=1');
    expect(r.body.refresh).toEqual({ status: 'refreshed', remaining: 3 });
    expect(r.body.options.callWall).toBe(12345);
    expect(r.cache).toBe('no-store');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await call(GET, 'symbol=MU')).body.options.asOf).toBe(NEW_AS_OF);
  });

  it('throttles a second refresh within 30 minutes', async () => {
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k' });
    await call(GET, 'symbol=MU&refresh=1');
    const r = await call(GET, 'symbol=MU&refresh=1');
    expect(r.body.refresh.status).toBe('throttled');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('caps refreshes at 3 per UTC day', async () => {
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k' });
    for (let i = 0; i < 3; i++) {
      vi.setSystemTime(new Date(Date.parse('2026-12-04T07:00:00Z') + i * 31 * 60000));
      expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('refreshed');
    }
    vi.setSystemTime(new Date('2026-12-04T09:00:00Z'));
    expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('daily-cap');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('on Vercel: public visitors and wrong secrets never call FlashAlpha', async () => {
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k', LIVE_QUOTE_SECRET: 's3cret', VERCEL: '1' });
    expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('locked');
    expect((await call(GET, 'symbol=MU&refresh=1', 'wrong')).body.refresh.status).toBe('denied');
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await call(GET, 'symbol=MU&refresh=1', 's3cret')).body.refresh.status).toBe('refreshed');
  });

  it('on Vercel without a secret: off for everyone', async () => {
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k', VERCEL: '1' });
    expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('off');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a used-up quota, keeps the daily data, and stops calling until the reset', async () => {
    flashStatus = 429;
    const GET = await loadRoute({ FLASHALPHA_API_KEY: 'k' });
    const r = await call(GET, 'symbol=MU&refresh=1');
    expect(r.body.refresh).toEqual({ status: 'quota', resetAt: RESET_S * 1000 });
    expect(r.body.options.asOf).toBe(stored.as_of);
    // An hour later: still blocked, no new call.
    vi.setSystemTime(new Date('2026-12-04T08:00:00Z'));
    expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('quota');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // After the reset: calls again.
    flashStatus = 200;
    vi.setSystemTime(new Date('2026-12-05T00:00:01Z'));
    expect((await call(GET, 'symbol=MU&refresh=1')).body.refresh.status).toBe('refreshed');
  });

  it('refuses tickers without options entitlement', async () => {
    const r = await call(await loadRoute({ FLASHALPHA_API_KEY: 'k' }), 'symbol=NVDA&refresh=1');
    expect(r.body.refresh.status).toBe('not-entitled');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
