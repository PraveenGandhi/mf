import { buildDailySeries, xirr } from './series';
import { computeXirr } from './xirr';
import type { NavSeries, Scheme, Txn } from '../types';

const DAY_MS = 86_400_000;

/** Per-fund snapshot: capital, current value, return, XIRR, the latest NAV move,
 * average acquisition cost and the money multiple. */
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
  /** Weighted average buy NAV (invested / units); null when there are no units. */
  avgCost: number | null;
  /** Money multiple: current value / invested capital; null when invested is 0. */
  moneyMultiple: number | null;
  /** Absolute value change from the previous NAV to the latest. */
  dayChange: number | null;
  latestNavDate: string | null;
  /** Annualized trailing NAV returns for 1 / 3 / 5 years, in percent. */
  trailing1y: number | null;
  trailing3y: number | null;
  trailing5y: number | null;
  /** Annualized simple return from first buy to the latest NAV, in percent. */
  simpleAnnualized: number | null;
  /** XIRR minus simple annualized return, in percentage points. */
  timingEffect: number | null;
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

/** Annualized NAV CAGR over a trailing window, or null without enough history. */
function trailingCagr(series: Record<string, number> | undefined, years: number): number | null {
  if (!series) return null;
  const dates = Object.keys(series).sort();
  if (dates.length < 2) return null;
  const endDate = dates[dates.length - 1];
  const target = Date.parse(endDate) - years * 365 * DAY_MS;
  let startDate: string | null = null;
  for (const date of dates) {
    if (Date.parse(date) <= target) startDate = date;
    else break;
  }
  if (!startDate) return null;
  const start = series[startDate];
  const end = series[endDate];
  if (!(start > 0) || !(end > 0)) return null;
  const elapsed = (Date.parse(endDate) - Date.parse(startDate)) / (365 * DAY_MS);
  if (elapsed <= 0) return null;
  return (Math.pow(end / start, 1 / elapsed) - 1) * 100;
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
    const days = navInfo ? Math.round((Date.parse(navInfo.latestDate) - Date.parse(firstBuy)) / DAY_MS) : 0;
    const xirrRate = xirr(list, navs);
    const simpleAnnualized =
      days > 0 && invested > 0 && current > 0 ? (Math.pow(current / invested, 365 / days) - 1) * 100 : null;
    stats.push({
      schemeId,
      name: scheme?.name ?? `#${schemeId}`,
      firstBuy,
      days,
      invested,
      current,
      profit,
      returnPct: invested ? (profit / invested) * 100 : 0,
      xirrRate,
      dayChangePct: navInfo && navInfo.previous ? (navInfo.latest / navInfo.previous - 1) * 100 : null,
      dayChange: navInfo ? (navInfo.latest - navInfo.previous) * units : null,
      latestNavDate: navInfo?.latestDate ?? null,
      trailing1y: trailingCagr(navs[String(schemeId)], 1),
      trailing3y: trailingCagr(navs[String(schemeId)], 3),
      trailing5y: trailingCagr(navs[String(schemeId)], 5),
      simpleAnnualized,
      timingEffect: xirrRate != null && simpleAnnualized != null ? xirrRate * 100 - simpleAnnualized : null,
      avgCost: units > 0 ? invested / units : null,
      moneyMultiple: invested > 0 ? current / invested : null,
    });
  }
  return stats.sort((a, b) => b.profit - a.profit);
}

/** Snapshot for one purchase: latest value, absolute P/L and annualized return. */
export interface TxnStat {
  id: string;
  schemeId: number;
  name: string;
  date: string;
  amount: number;
  units: number;
  /** NAV on the purchase date. */
  nav: number;
  latestNav: number | null;
  latestDate: string | null;
  current: number | null;
  profit: number | null;
  returnPct: number | null;
  xirrRate: number | null;
}

export function txnStats(txns: Txn[], navs: NavSeries, schemes: Scheme[]): TxnStat[] {
  const navCache = new Map<number, ReturnType<typeof lastTwoNavs>>();
  return txns.map((t) => {
    let navInfo = navCache.get(t.scheme);
    if (navInfo === undefined) {
      navInfo = lastTwoNavs(navs[String(t.scheme)]);
      navCache.set(t.scheme, navInfo);
    }
    const scheme = schemes.find((s) => s.id === t.scheme);
    const current = navInfo ? navInfo.latest * t.units : null;
    const profit = current == null ? null : current - t.amount;
    let xirrRate: number | null = null;
    if (navInfo && current != null && current > 0 && t.amount > 0 && t.date < navInfo.latestDate) {
      try {
        xirrRate = computeXirr([
          { date: t.date, amount: t.amount },
          { date: navInfo.latestDate, amount: -current },
        ]);
      } catch {
        xirrRate = null;
      }
    }
    return {
      id: t.id,
      schemeId: t.scheme,
      name: scheme?.name ?? `#${t.scheme}`,
      date: t.date,
      amount: t.amount,
      units: t.units,
      nav: t.nav,
      latestNav: navInfo?.latest ?? null,
      latestDate: navInfo?.latestDate ?? null,
      current,
      profit,
      returnPct: profit == null || t.amount <= 0 ? null : (profit / t.amount) * 100,
      xirrRate,
    };
  });
}

/** Value change over a trailing window, net of the money added inside it. */
export interface PeriodStat {
  label: string;
  startValue: number;
  netInvested: number;
  profit: number;
  returnPct: number | null;
  /** Annualized XIRR over the window; null when the window lacks usable flows. */
  xirrRate: number | null;
}

const WINDOWS: [string, number][] = [
  ['1 month', 30],
  ['3 months', 91],
  ['6 months', 182],
  ['1 year', 365],
];

/**
 * XIRR for a trailing window: the value at the window start is the initial
 * investment, transactions during the window are added flows, and the value
 * at the end is the terminal redemption.
 */
function windowXirr(
  txns: Txn[],
  startDate: string,
  startValue: number,
  endDate: string,
  endValue: number,
): number | null {
  if (startValue <= 0 || endValue <= 0) return null;
  const payments = [{ date: startDate, amount: startValue }];
  for (const t of txns) {
    if (t.date > startDate && t.date <= endDate) payments.push({ date: t.date, amount: t.amount });
  }
  payments.push({ date: endDate, amount: -endValue });
  try {
    return computeXirr(payments);
  } catch {
    return null;
  }
}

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
      xirrRate: windowXirr(txns, start.date, start.running, end.date, end.running),
    });
  }

  stats.push({
    label: 'All time',
    startValue: 0,
    netInvested: totalInvested,
    profit: end.running - totalInvested,
    returnPct: totalInvested > 0 ? ((end.running - totalInvested) / totalInvested) * 100 : null,
    xirrRate: xirr(txns, navs),
  });
  return stats;
}

/* ------------------------------------------------------------------ */
/* Portfolio-level metrics: concentration, best/worst, money multiple. */
/* ------------------------------------------------------------------ */

/** How lopsided the current allocation is: the share of the largest and top-3
 * holdings, the number of funds, and the Herfindahl–Hirschman Index. */
export interface ConcentrationStat {
  fundCount: number;
  total: number;
  top: { name: string; value: number; pct: number } | null;
  top3Pct: number;
  hhi: number;
}

export function concentration(stats: FundStat[]): ConcentrationStat {
  const holdings = stats.filter((s) => s.current > 0).map((s) => ({ name: s.name, value: s.current }));
  const total = holdings.reduce((sum, h) => sum + h.value, 0);
  if (!total) return { fundCount: stats.length, total: 0, top: null, top3Pct: 0, hhi: 0 };
  const sorted = [...holdings].sort((a, b) => b.value - a.value);
  const top3 = sorted.slice(0, 3).reduce((sum, h) => sum + h.value, 0);
  const hhi = holdings.reduce((sum, h) => {
    const share = h.value / total;
    return sum + share * share;
  }, 0);
  return {
    fundCount: stats.length,
    total,
    top: { name: sorted[0].name, value: sorted[0].value, pct: (sorted[0].value / total) * 100 },
    top3Pct: (top3 / total) * 100,
    hhi,
  };
}

/** The single best and worst fund by XIRR (ties broken by name for stability). */
export interface BestWorst {
  best: FundStat | null;
  worst: FundStat | null;
}

export function bestWorst(stats: FundStat[]): BestWorst {
  const ranked = stats
    .filter((s) => s.xirrRate != null)
    .sort((a, b) => (b.xirrRate as number) - (a.xirrRate as number) || a.name.localeCompare(b.name));
  if (!ranked.length) return { best: null, worst: null };
  return { best: ranked[0], worst: ranked[ranked.length - 1] };
}

/** The single best and worst purchase by XIRR (ties broken by fund name, then date). */
export interface BestWorstTxns {
  best: TxnStat | null;
  worst: TxnStat | null;
}

export function bestWorstTxns(stats: TxnStat[]): BestWorstTxns {
  const ranked = stats
    .filter((s) => s.xirrRate != null)
    .sort(
      (a, b) =>
        (b.xirrRate as number) - (a.xirrRate as number) ||
        a.name.localeCompare(b.name) ||
        a.date.localeCompare(b.date),
    );
  if (!ranked.length) return { best: null, worst: null };
  return { best: ranked[0], worst: ranked[ranked.length - 1] };
}

/** Money multiple across the whole book: total current value / total invested. */
export function moneyMultiple(stats: FundStat[]): number | null {
  const invested = stats.reduce((sum, s) => sum + s.invested, 0);
  if (!invested) return null;
  const current = stats.reduce((sum, s) => sum + s.current, 0);
  return current / invested;
}

/* ------------------------------------------------------------------ */
/* Monthly returns heatmap: fund x month NAV change.                  */
/* ------------------------------------------------------------------ */

export interface HeatmapPoint {
  /** YYYY-MM */
  month: string;
  /** Month-over-month NAV change, null when the fund has no NAV that month. */
  pct: number | null;
}

export interface HeatmapRow {
  schemeId: number;
  name: string;
  points: HeatmapPoint[];
}

/** Last NAV of each month the fund has data for, in chronological order. */
function monthEndNavs(series: Record<string, number> | undefined): { month: string; nav: number }[] {
  if (!series) return [];
  const byMonth = new Map<string, number>();
  for (const date of Object.keys(series).sort()) {
    byMonth.set(date.slice(0, 7), series[date]);
  }
  return [...byMonth.entries()].map(([month, nav]) => ({ month, nav }));
}

/**
 * Month-over-month NAV change per fund for the most recent `count` months.
 * Only funds the user actually holds (present in `txns`) are included. A fund
 * with a NAV gap in a month simply reports null for that month.
 */
export function monthlyReturns(txns: Txn[], navs: NavSeries, schemes: Scheme[], count = 12): HeatmapRow[] {
  const schemeIds = [...new Set(txns.map((t) => t.scheme))];
  const rows: HeatmapRow[] = [];
  for (const schemeId of schemeIds) {
    const scheme = schemes.find((s) => s.id === schemeId);
    const months = monthEndNavs(navs[String(schemeId)]);
    const points: HeatmapPoint[] = [];
    for (let i = 0; i < months.length; i += 1) {
      const cur = months[i];
      const prev = i > 0 ? months[i - 1] : null;
      points.push({
        month: cur.month,
        pct: prev && prev.nav > 0 ? (cur.nav / prev.nav - 1) * 100 : null,
      });
    }
    rows.push({ schemeId, name: scheme?.name ?? `#${schemeId}`, points });
  }
  // Keep only the trailing `count` months, and drop funds with no data at all.
  const allMonths = new Set<string>();
  for (const row of rows) for (const p of row.points) allMonths.add(p.month);
  const shown = [...allMonths].sort().slice(-count);
  return rows
    .map((row) => ({
      ...row,
      points: row.points.filter((p) => shown.includes(p.month)),
    }))
    .filter((row) => row.points.length);
}

/* ------------------------------------------------------------------ */
/* Contributions vs returns: cumulative invested vs value over time.   */
/* ------------------------------------------------------------------ */

export interface ContributionPoint {
  date: string;
  invested: number;
  running: number;
  profit: number;
}

/** Cumulative money in vs. money out (value) over time, one point per trading
 * day that has any NAV. Powers the "contributions vs returns" chart. */
export function contributionsSeries(txns: Txn[], navs: NavSeries): ContributionPoint[] {
  return buildDailySeries(txns, navs).map((p) => ({
    date: p.date,
    invested: p.invested,
    running: p.running,
    profit: p.profit,
  }));
}

/* ------------------------------------------------------------------ */
/* Allocation, lifetime cash flow, contribution rhythm, data quality. */
/* ------------------------------------------------------------------ */

export type AllocationKey = 'asset' | 'category' | 'amc';

export interface AllocationSlice {
  label: string;
  value: number;
  pct: number;
}

/** Current-value allocation grouped by asset class, category or fund house. */
export function allocationBy(stats: FundStat[], schemes: Scheme[], key: AllocationKey): AllocationSlice[] {
  const byId = new Map(schemes.map((s) => [s.id, s]));
  const groups = new Map<string, number>();
  let total = 0;
  for (const stat of stats) {
    if (stat.current <= 0) continue;
    const scheme = byId.get(stat.schemeId);
    const label =
      key === 'asset'
        ? scheme?.typeId === 1
          ? 'Equity'
          : scheme?.typeId === 2
            ? 'Hybrid'
            : 'Other'
        : key === 'amc'
          ? (scheme?.amc ?? 'Other')
          : (scheme?.category ?? 'Other');
    groups.set(label, (groups.get(label) ?? 0) + stat.current);
    total += stat.current;
  }
  return [...groups.entries()]
    .map(([label, value]) => ({ label, value, pct: total ? (value / total) * 100 : 0 }))
    .sort((a, b) => b.value - a.value);
}

export interface LifetimeStat {
  invested: number;
  redeemed: number;
  netInvested: number;
  current: number;
  profit: number;
}

/** Lifetime cash flow across the raw transaction set, including switched funds. */
export function lifetimeStats(txns: Txn[], current: number): LifetimeStat {
  const invested = txns.reduce((sum, t) => sum + (t.amount > 0 ? t.amount : 0), 0);
  const redeemed = txns.reduce((sum, t) => sum + (t.amount < 0 ? -t.amount : 0), 0);
  return {
    invested,
    redeemed,
    netInvested: invested - redeemed,
    current,
    profit: current + redeemed - invested,
  };
}

export interface ContributionRhythm {
  /** Months that received at least one purchase. */
  months: number;
  avgMonthly: number;
  /** Longest run of empty calendar months between two contribution months. */
  longestGap: number;
  /** Contribution months inside the trailing 12-month window. */
  recentMonths: number;
}

function monthIndex(month: string): number {
  const [year, mon] = month.split('-').map(Number);
  return year * 12 + mon - 1;
}

export function contributionRhythm(txns: Txn[], endDate: string): ContributionRhythm {
  const monthly = new Map<string, number>();
  for (const t of txns) {
    if (t.amount <= 0) continue;
    const month = t.date.slice(0, 7);
    monthly.set(month, (monthly.get(month) ?? 0) + t.amount);
  }
  const months = [...monthly.keys()].sort();
  if (!months.length) return { months: 0, avgMonthly: 0, longestGap: 0, recentMonths: 0 };

  const total = [...monthly.values()].reduce((sum, value) => sum + value, 0);
  const indices = months.map(monthIndex);
  let longestGap = 0;
  for (let i = 1; i < indices.length; i += 1) longestGap = Math.max(longestGap, indices[i] - indices[i - 1] - 1);
  const endMonth = endDate ? endDate.slice(0, 7) : months[months.length - 1];
  const endIndex = monthIndex(endMonth);
  return {
    months: months.length,
    avgMonthly: total / months.length,
    longestGap,
    recentMonths: indices.filter((index) => index > endIndex - 12).length,
  };
}

export interface NavFreshness {
  latest: string | null;
  oldest: string | null;
  staleCount: number;
  total: number;
}

/** Latest and oldest NAV dates among the held funds, counting missing NAVs as stale. */
export function navFreshness(stats: FundStat[]): NavFreshness {
  const dated = stats.filter((s) => s.latestNavDate != null);
  const dates = dated.map((s) => s.latestNavDate as string).sort();
  const latest = dates.length ? dates[dates.length - 1] : null;
  const oldest = dates.length ? dates[0] : null;
  const staleCount = stats.filter((s) => s.latestNavDate == null || (latest != null && s.latestNavDate < latest)).length;
  return { latest, oldest, staleCount, total: stats.length };
}

/* ------------------------------------------------------------------ */
/* Rolling returns: distribution of trailing 1-year windows.          */
/* ------------------------------------------------------------------ */

export interface RollingWindow {
  windows: number;
  positivePct: number;
  best: number;
  median: number;
  worst: number;
}

export interface RollingStat {
  schemeId: number;
  name: string;
  oneYear: RollingWindow | null;
  threeYear: RollingWindow | null;
}

function summarizeWindows(values: number[]): RollingWindow | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const positives = values.filter((value) => value > 0).length;
  return {
    windows: values.length,
    positivePct: (positives / values.length) * 100,
    best: sorted[sorted.length - 1],
    median,
    worst: sorted[0],
  };
}

function rollingValues(dates: string[], series: Record<string, number>, lookback: number): number[] {
  const values: number[] = [];
  for (let i = lookback; i < dates.length; i += 1) {
    const start = series[dates[i - lookback]];
    const end = series[dates[i]];
    if (start > 0 && end > 0) values.push((end / start - 1) * 100);
  }
  return values;
}

/** Rolling 1-year and 3-year NAV return distributions for every held fund. */
export function rollingReturns(txns: Txn[], navs: NavSeries, schemes: Scheme[]): RollingStat[] {
  const schemeIds = [...new Set(txns.map((t) => t.scheme))];
  return schemeIds.map((schemeId) => {
    const scheme = schemes.find((s) => s.id === schemeId);
    const series = navs[String(schemeId)] ?? {};
    const dates = Object.keys(series).sort();
    return {
      schemeId,
      name: scheme?.name ?? `#${schemeId}`,
      oneYear: summarizeWindows(rollingValues(dates, series, 252)),
      threeYear: summarizeWindows(rollingValues(dates, series, 756)),
    };
  });
}