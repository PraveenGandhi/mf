import { describe, expect, it } from 'vitest';
import { buildDailySeries, chartTxns, filterTxns, latestNav, summary, xirr } from './series';
import type { NavSeries, Scheme, Txn } from '../types';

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

  it('carries the previous NAV forward for funds whose NAV is not published yet', () => {
    const txns = [
      txn({ id: '1', date: '2024-01-01', amount: 10_000, units: 1_000 }),
      txn({ id: '2', scheme: 2, date: '2024-01-01', amount: 5_000, units: 100 }),
    ];
    // Scheme 1 skips 2024-01-02; scheme 2 has no NAV at all.
    const partial: NavSeries = { '1': { '2024-01-01': 10, '2024-01-03': 12 } };
    const points = buildDailySeries(txns, partial);

    // 2024-01-02 keeps scheme 1's last known NAV instead of dropping the day.
    expect(points.map((p) => p.date)).toEqual(['2024-01-01', '2024-01-02', '2024-01-03']);
    expect(points[1]).toEqual({ date: '2024-01-02', invested: 15_000, running: 10_000, profit: -5_000 });
    // Scheme 2 never had a NAV, so it still contributes nothing.
    expect(points[2]).toEqual({ date: '2024-01-03', invested: 15_000, running: 12_000, profit: -3_000 });
  });

  it('holds a lagging fund at its latest NAV on the final day', () => {
    const txns = [
      txn({ id: '1', date: '2024-01-01', amount: 10_000, units: 1_000 }),
      txn({ id: '2', scheme: 2, date: '2024-01-01', amount: 5_000, units: 100 }),
    ];
    // Scheme 2 published through 2024-01-01 only; scheme 1 through 01-03.
    const lagging: NavSeries = {
      '1': { '2024-01-01': 10, '2024-01-02': 11, '2024-01-03': 12 },
      '2': { '2024-01-01': 50 },
    };
    const points = buildDailySeries(txns, lagging);

    expect(points.at(-1)).toEqual({ date: '2024-01-03', invested: 15_000, running: 17_000, profit: 2_000 });
  });

  it('skips days before any fund has a NAV', () => {
    const txns = [txn({ date: '2024-01-01', amount: 1_000, units: 100 })];
    const none: NavSeries = {};
    expect(buildDailySeries(txns, none)).toEqual([]);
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

describe('chartTxns + filterTxns', () => {
  const schemes: Scheme[] = [
    { id: 1, name: 'A', typeId: 1, mfId: null, isSwitched: false },
    { id: 2, name: 'B', typeId: 2, mfId: null, isSwitched: true },
  ];

  it('drops switched schemes and negative switch-out rows (v_transactions parity)', () => {
    const txns = [
      txn({ id: '1', scheme: 1, amount: 10_000 }),
      txn({ id: '2', scheme: 2, amount: 5_000 }),
      txn({ id: '3', scheme: 1, amount: -4_000 }),
    ];
    expect(chartTxns(txns, schemes)).toEqual([txns[0]]);
  });

  it('filters by scheme and inclusive date range', () => {
    const txns = [
      txn({ id: '1', scheme: 1, date: '2024-01-01' }),
      txn({ id: '2', scheme: 2, date: '2024-01-02' }),
      txn({ id: '3', scheme: 1, date: '2024-01-03' }),
    ];
    expect(filterTxns(txns, { schemeId: 0, startDate: '', endDate: '' })).toHaveLength(3);
    expect(filterTxns(txns, { schemeId: 1, startDate: '', endDate: '' })).toEqual([txns[0], txns[2]]);
    expect(filterTxns(txns, { schemeId: 0, startDate: '2024-01-02', endDate: '2024-01-02' })).toEqual([txns[1]]);
    expect(filterTxns(txns, { schemeId: 0, startDate: '2024-01-01', endDate: '2024-01-03' })).toHaveLength(3);
  });
});

describe('xirr', () => {
  it('solves the rate for payments plus the final running value', () => {
    // Invest 1000 at 10 NAV (100 units); NAV doubles over ~6 months.
    const navs: NavSeries = { '1': { '2024-01-01': 10, '2024-06-30': 20 } };
    const txns = [txn({ date: '2024-01-01', amount: 1_000, nav: 10, units: 100 })];
    expect(xirr(txns, navs)).toBeGreaterThan(0.9);
  });
  it('returns null without transactions or without a final value', () => {
    expect(xirr([], NAVS)).toBeNull();
    expect(xirr([txn({ date: '2024-01-01' })], {})).toBeNull();
  });
});
