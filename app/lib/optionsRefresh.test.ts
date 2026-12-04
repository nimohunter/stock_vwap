import { describe, it, expect } from 'vitest';
import { DAILY_CAP, decideRefresh, emptyLedger, MIN_INTERVAL_MS, recordRefresh } from './optionsRefresh';

const t0 = Date.parse('2026-12-04T07:00:00Z');

describe('decideRefresh / recordRefresh', () => {
  it('allows the first call', () => {
    expect(decideRefresh(emptyLedger(), 'MU', t0)).toEqual({ ok: true });
  });

  it('blocks a second call within 30 minutes and says when it is allowed', () => {
    const l = recordRefresh(emptyLedger(), 'MU', t0);
    expect(decideRefresh(l, 'MU', t0 + MIN_INTERVAL_MS - 1)).toEqual({ ok: false, reason: 'interval', nextAt: t0 + MIN_INTERVAL_MS });
    expect(decideRefresh(l, 'MU', t0 + MIN_INTERVAL_MS)).toEqual({ ok: true });
  });

  it('stops after the daily cap until the next UTC day', () => {
    let l = emptyLedger();
    for (let i = 0; i < DAILY_CAP; i++) l = recordRefresh(l, 'MU', t0 + i * MIN_INTERVAL_MS);
    const later = t0 + DAILY_CAP * MIN_INTERVAL_MS;
    expect(decideRefresh(l, 'MU', later)).toEqual({ ok: false, reason: 'daily-cap', nextAt: Date.parse('2026-12-05T00:00:00Z') });
    expect(decideRefresh(l, 'MU', Date.parse('2026-12-05T00:00:00Z'))).toEqual({ ok: true });
  });

  it('resets the count on a new UTC day', () => {
    let l = emptyLedger();
    for (let i = 0; i < DAILY_CAP; i++) l = recordRefresh(l, 'MU', t0 + i);
    l = recordRefresh(l, 'MU', Date.parse('2026-12-05T01:00:00Z'));
    expect(l.count).toBe(1);
    expect(l.day).toBe('2026-12-05');
  });
});
