import { buildDailySeries, xirr } from './series';
import type { NavSeries, Scheme, Txn } from '../types';

const DAY_MS = 86_400_000;

/** Per-fund snapshot: capital, current value, return, XIRR and the last NAV move. */
export interface FundStat {
  schemeId: number;
  name: string;
  firstBuy: string;
  days: number;
  invested: number;
  current: number;
  profit: number;
  returnPct: number;
  xirrRate: number | null;
  dayChangePct: number | null;
}

/** Two most recent NAV dates for a fund, newest first. */
function lastTwoNavs(series: Record<string, number> | undefined): { latest: number; previous: number; latestDate: string } | null {
  if (!series) return null;
  const dates = Object.keys(series).sort();
  if (!dates.length) return null;
  const latestDate = dates[dates.length - 1];
  return {
    latest: series[latestDate],
    previous: dates.length > 1 ? series[dates[dates.length - 2]] : series[latestDate],
    latestDate,
  };
}

export function fundStats(txns: Txn[], navs: NavSeries, schemes: Scheme[]): FundStat[] {
  const groups = new Map<number, Txn[]>();
  for (const t of txns) {
    const list = groups.get(t.scheme) ?? [];
    list.push(t);
    groups.set(t.scheme, list);
  }

  const stats: FundStat[] = [];
  for (const [schemeId, list] of groups) {
    const scheme = schemes.find((s) => s.id === schemeId);
    const units = list.reduce((sum, t) => sum + t.units, 0);
    const invested = list.reduce((sum, t) => sum + t.amount, 0);
    const navInfo = lastTwoNavs(navs[String(schemeId)]);
    const current = navInfo ? navInfo.latest * units : 0;
    const firstBuy = list.reduce((min, t) => (t.date < min ? t.date : min), list[0].date);
    const profit = current - invested;
    stats.push({
      schemeId,
      name: scheme?.name ?? `#${schemeId}`,
      firstBuy,
      days: navInfo ? Math.round((Date.parse(navInfo.latestDate) - Date.parse(firstBuy)) / DAY_MS) : 0,
      invested,
      current,
      profit,
      returnPct: invested ? (profit / invested) * 100 : 0,
      xirrRate: xirr(list, navs),
      dayChangePct: navInfo && navInfo.previous ? (navInfo.latest / navInfo.previous - 1) * 100 : null,
    });
  }
  return stats.sort((a, b) => b.profit - a.profit);
}

/** Value change over a trailing window, net of the money added inside it. */
export interface PeriodStat {
  label: string;
  startValue: number;
  netInvested: number;
  profit: number;
  returnPct: number | null;
}

const WINDOWS: [string, number][] = [
  ['1 month', 30],
  ['3 months', 91],
  ['6 months', 182],
  ['1 year', 365],
];

export function periodStats(txns: Txn[], navs: NavSeries): PeriodStat[] {
  const points = buildDailySeries(txns, navs);
  if (!points.length) return [];
  const end = points[points.length - 1];
  const totalInvested = txns.reduce((sum, t) => sum + t.amount, 0);

  const stats: PeriodStat[] = [];
  for (const [label, days] of WINDOWS) {
    const cutoff = new Date(Date.parse(end.date) - days * DAY_MS).toISOString().slice(0, 10);
    let start: (typeof points)[number] | null = null;
    for (const point of points) if (point.date <= cutoff) start = point;
    if (!start) continue;
    const netInvested = txns
      .filter((t) => t.date > cutoff)
      .reduce((sum, t) => sum + t.amount, 0);
    const profit = end.running - start.running - netInvested;
    stats.push({
      label,
      startValue: start.running,
      netInvested,
      profit,
      returnPct: start.running > 0 ? (profit / start.running) * 100 : null,
    });
  }

  stats.push({
    label: 'All time',
    startValue: 0,
    netInvested: totalInvested,
    profit: end.running - totalInvested,
    returnPct: totalInvested > 0 ? ((end.running - totalInvested) / totalInvested) * 100 : null,
  });
  return stats;
}
