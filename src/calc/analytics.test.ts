import { describe, expect, it } from 'vitest';
import { fundStats, periodStats } from './analytics';
import type { NavSeries, Scheme, Txn } from '../types';

const SCHEMES: Scheme[] = [
  { id: 1, name: 'Alpha', typeId: 1, mfId: 1, isSwitched: false },
  { id: 2, name: 'Beta', typeId: 1, mfId: 2, isSwitched: false },
];

const NAVS: NavSeries = {
  '1': { '2024-01-01': 10, '2024-06-01': 11, '2024-12-01': 12 },
  '2': { '2024-01-01': 50, '2024-12-01': 40 },
};

function txn(over: Partial<Txn>): Txn {
  return { id: over.id ?? 't', date: '', scheme: 1, amount: 0, nav: 0, units: 0, grossAmount: 0, ...over };
}

describe('fundStats', () => {
  it('reports invested, current value, return, XIRR and the latest NAV move', () => {
    const txns = [
      txn({ id: '1', date: '2024-01-01', amount: 10_000, nav: 10, units: 1_000 }),
      txn({ id: '2', scheme: 2, date: '2024-01-01', amount: 5_000, nav: 50, units: 100 }),
    ];
    const [first, second] = fundStats(txns, NAVS, SCHEMES);

    expect(first.name).toBe('Alpha');
    expect(first.invested).toBe(10_000);
    expect(first.current).toBe(12_000);
    expect(first.profit).toBe(2_000);
    expect(first.returnPct).toBeCloseTo(20);
    expect(first.days).toBe(335);
    expect(first.dayChangePct).toBeCloseTo((12 / 11 - 1) * 100);
    expect(first.xirrRate).not.toBeNull();

    expect(second.name).toBe('Beta');
    expect(second.current).toBe(4_000);
    expect(second.profit).toBe(-1_000);
    expect(second.returnPct).toBeCloseTo(-20);
    expect(second.dayChangePct).toBeCloseTo((40 / 50 - 1) * 100);
  });

  it('sorts by profit descending', () => {
    const txns = [
      txn({ date: '2024-01-01', amount: 10_000, nav: 10, units: 1_000 }),
      txn({ id: '2', scheme: 2, date: '2024-01-01', amount: 5_000, nav: 50, units: 100 }),
    ];
    expect(fundStats(txns, NAVS, SCHEMES).map((s) => s.name)).toEqual(['Alpha', 'Beta']);
  });
});

describe('periodStats', () => {
  it('measures value change net of money added in the window', () => {
    const txns = [
      txn({ id: '1', date: '2024-01-01', amount: 10_000, nav: 10, units: 1_000 }),
      // added inside the last 6 months: must not count as profit
      txn({ id: '2', date: '2024-11-01', amount: 2_000, nav: 11, units: 181.8181 }),
    ];
    const stats = periodStats(txns, NAVS);
    const all = stats.find((s) => s.label === 'All time');
    expect(all?.netInvested).toBe(12_000);
    expect(all?.profit).toBeCloseTo(12 * 1_181.8181 - 12_000, 1);
    const sixMonths = stats.find((s) => s.label === '6 months');
    expect(sixMonths?.netInvested).toBe(2_000);
  });
});
