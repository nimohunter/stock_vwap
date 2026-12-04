import { describe, it, expect } from 'vitest';
import { nyDate, parseYahooChart, quoteLabel, sessionAt } from './liveQuote';

const utc = (iso: string) => Date.parse(iso);

describe('sessionAt (New York clock)', () => {
  it.each([
    ['2026-12-04T07:15:00Z', 'overnight'], // Fri 02:15 EST
    ['2026-12-04T09:00:00Z', 'pre'], // Fri 04:00 EST
    ['2026-12-04T14:29:00Z', 'pre'], // Fri 09:29 EST
    ['2026-12-04T14:30:00Z', 'regular'], // Fri 09:30 EST
    ['2026-12-04T20:59:00Z', 'regular'], // Fri 15:59 EST
    ['2026-12-04T21:00:00Z', 'post'], // Fri 16:00 EST
    ['2026-12-04T00:59:00Z', 'post'], // Thu 19:59 EST
    ['2026-12-04T01:00:00Z', 'overnight'], // Thu 20:00 EST
    ['2026-12-05T01:30:00Z', 'weekend'], // Fri 20:30 EST: no overnight session into Saturday
    ['2026-12-05T15:00:00Z', 'weekend'], // Saturday
    ['2026-12-06T20:00:00Z', 'weekend'], // Sun 15:00 EST
    ['2026-12-07T02:00:00Z', 'overnight'], // Sun 21:00 EST
    ['2026-07-01T13:30:00Z', 'regular'], // Wed 09:30 EDT (summer time)
  ])('%s → %s', (iso, expected) => {
    expect(sessionAt(utc(iso))).toBe(expected);
  });
});

describe('nyDate', () => {
  it('uses the New York calendar day, not UTC', () => {
    expect(nyDate(utc('2026-12-04T01:00:00Z'))).toBe('2026-12-03');
  });
});

/** Yahoo-shaped response: regular close at Thu 16:00 EST, then three after-hours bars. */
function chart(extra: { closes?: (number | null)[]; error?: { description: string } } = {}) {
  const regularTime = utc('2026-12-03T21:00:00Z') / 1000; // Thu 16:00 EST
  const ts = [regularTime - 60, regularTime + 60, regularTime + 120, utc('2026-12-04T00:59:00Z') / 1000];
  const closes = extra.closes ?? [760, 770, 780, 776.76];
  return {
    chart: {
      error: extra.error ?? null,
      result: [
        {
          meta: { symbol: 'MU', regularMarketPrice: 761.1, regularMarketTime: regularTime },
          timestamp: ts,
          indicators: {
            quote: [{ close: closes, high: closes.map((c) => (c === null ? null : c + 1)), low: closes.map((c) => (c === null ? null : c - 1)) }],
          },
        },
      ],
    },
  };
}

describe('parseYahooChart', () => {
  const now = utc('2026-12-04T07:15:00Z'); // Fri 02:15 EST, overnight

  it('takes the newest after-hours trade and the extended-hours range', () => {
    const q = parseYahooChart(chart(), now);
    expect(q.price).toBe(776.76);
    expect(q.session).toBe('post');
    expect(q.nowSession).toBe('overnight');
    expect(q.regularPrice).toBe(761.1);
    expect(q.regularDate).toBe('2026-12-03');
    expect(q.extHigh).toBe(781);
    expect(q.extLow).toBe(769);
    expect(quoteLabel(q)).toBe('After-hours · Dec 3, 19:59 ET');
  });

  it('skips null closes at the end', () => {
    const q = parseYahooChart(chart({ closes: [760, 770, 780, null] }), now);
    expect(q.price).toBe(780);
  });

  it('falls back to the regular price when there are no extended-hours bars', () => {
    const q = parseYahooChart(chart({ closes: [760, null, null, null] }), now);
    expect(q.price).toBe(761.1);
    expect(q.session).toBe('regular');
    expect(q.extHigh).toBeNull();
  });

  it('throws on a Yahoo error or a missing price', () => {
    expect(() => parseYahooChart(chart({ error: { description: 'No data found' } }), now)).toThrow('No data found');
    expect(() => parseYahooChart({ chart: { result: [{ meta: {} }] } }, now)).toThrow(/regular-market price/);
  });
});
