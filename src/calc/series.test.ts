import { describe, expect, it } from 'vitest';
import { buildDailySeries, latestNav, summary } from './series';
import type { NavSeries, Txn } from '../types';

const NAVS: NavSeries = {
  '1': { '2024-01-01': 10, '2024-01-02': 11, '2024-01-03': 12 },
  // scheme 2 intentionally has no NAV on 2024-01-01
  '2': { '2024-01-02': 50, '2024-01-03': 51 },
};

function txn(over: Partial<Txn>): Txn {
  return {
    id: over.id ?? 't',
    date: '',
    scheme: 1,
    amount: 0,
    nav: 0,
    units: 0,
    grossAmount: 0,
    ...over,
  };
}

describe('buildDailySeries', () => {
  it('accumulates invested and values running NAV day by day', () => {
    const txns = [
      txn({ date: '2024-01-01', amount: 10_000, nav: 10, units: 1_000 }),
      txn({ date: '2024-01-02', scheme: 2, amount: 5_000, nav: 50, units: 100 }),
    ];
    const points = buildDailySeries(txns, NAVS);

    expect(points.map((p) => p.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03']);
    expect(points[0]).toEqual({ date: '2024-01-01', invested: 10_000, running: 10_000, profit: 0 });
    expect(points[1]).toEqual({ date: '2024-01-02', invested: 15_000, running: 16_000, profit: 1_000 });
    expect(points[2]).toEqual({ date: '2024-01-03', invested: 15_000, running: 17_100, profit: 2_100 });
  });

  it('contributes nothing on days with a missing NAV (v_transactions parity)', () => {
    const txns = [txn({ date: '2024-01-01', amount: 10_000, units: 1_000 })];
    const partial: NavSeries = { '1': { '2024-01-01': 10, '2024-01-03': 12 } };
    const points = buildDailySeries(txns, partial);

    expect(points[1].running).toBe(0);
    expect(points[2].running).toBe(12_000);
  });

  it('returns [] without transactions or without any NAV history', () => {
    expect(buildDailySeries([], NAVS)).toEqual([]);
    expect(buildDailySeries([txn({ date: '2024-01-01' })], {})).toEqual([]);
  });
});

describe('latestNav + summary', () => {
  it('picks the newest date and keeps the as-of date', () => {
    expect(latestNav(NAVS['1'])).toEqual({ date: '2024-01-03', nav: 12 });
    expect(latestNav(undefined)).toBeNull();
  });

  it('summarizes invested vs. running across schemes', () => {
    const txns = [
      txn({ date: '2024-01-01', amount: 10_000, units: 1_000 }),
      txn({ date: '2024-01-02', scheme: 2, amount: 5_000, units: 100 }),
    ];
    expect(summary(txns, NAVS)).toEqual({
      invested: 15_000,
      running: 17_100,
      profit: 2_100,
      asOf: '2024-01-03',
    });
  });
});
