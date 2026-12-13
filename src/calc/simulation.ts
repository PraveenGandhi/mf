import type { NavSeries, Txn } from '../types';
import { computeXirr } from './xirr';

const DAY_MS = 86_400_000;

export type SimKind = 'sip' | 'adhoc' | 'switch-out' | 'switch-in';

export interface SimTxn extends Txn {
  kind: SimKind;
}

export interface SipFundPlan {
  schemeId: number;
  /** First-month actual amount, used as the monthly SIP. */
  amount: number;
  switchTo: number | null;
  switchDate: string | null;
}

export interface SipPlan {
  startDate: string;
  endDate: string;
  day: number;
  funds: SipFundPlan[];
}

export interface SimPoint {
  date: string;
  invested: number;
  value: number;
}

export interface SimSummary {
  invested: number;
  current: number;
  profit: number;
  returnPct: number;
  xirrRate: number | null;
  series: SimPoint[];
}

export interface SipSimulation extends SimSummary {
  plan: SipPlan;
  txns: SimTxn[];
}

export interface SipOptions {
  /** Annual step-up percentage applied on stepUpMonthDay. */
  stepUpPct?: number;
  /** MM-DD of the annual step-up, default 05-01. */
  stepUpMonthDay?: string;
}

type BuySource = 'sip' | 'adhoc';

interface BuyEvent {
  kind: 'buy';
  date: string;
  schemeId: number;
  amount: number;
  source: BuySource;
}

interface SwitchEvent {
  kind: 'switch';
  date: string;
  from: number;
  to: number;
}

type SimEvent = BuyEvent | SwitchEvent;

function monthOf(date: string): string {
  return date.slice(0, 7);
}

function addMonths(month: string, count: number): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + count, 1));
  return date.toISOString().slice(0, 7);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function monthDay(month: string, day: number): string {
  return `${month}-${pad2(day)}`;
}

/** First NAV at or after the requested date. */
function navAtOrAfter(
  navs: NavSeries,
  dates: Map<number, string[]>,
  schemeId: number,
  date: string,
): { date: string; nav: number } | null {
  const series = navs[String(schemeId)];
  if (!series) return null;
  let list = dates.get(schemeId);
  if (!list) {
    list = Object.keys(series).sort();
    dates.set(schemeId, list);
  }
  for (const candidate of list) {
    if (candidate >= date) return { date: candidate, nav: series[candidate] };
  }
  return null;
}

/**
 * Infer the original SIP plan from the first purchase day and detect switches
 * by matching a redemption to a nearby purchase of the same size.
 */
export function inferSipPlan(txns: Txn[], endDate: string): SipPlan {
  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date));
  const startDate = sorted.find((t) => t.amount > 0)?.date ?? '';
  if (!startDate) {
    return { startDate: '', endDate, day: 1, funds: [] };
  }
  const firstDay = sorted.filter((t) => t.amount > 0 && t.date === startDate);
  const amounts = new Map<number, number>();
  for (const txn of firstDay) amounts.set(txn.scheme, (amounts.get(txn.scheme) ?? 0) + txn.amount);

  const switches = new Map<number, { target: number; date: string }>();
  for (const redemption of sorted) {
    if (redemption.amount >= 0) continue;
    let best: { target: number; date: string; diff: number } | null = null;
    for (const purchase of sorted) {
      if (purchase.amount <= 0 || purchase.scheme === redemption.scheme) continue;
      const days = Math.abs(Date.parse(purchase.date) - Date.parse(redemption.date)) / DAY_MS;
      if (days > 10) continue;
      const diff = Math.abs(purchase.amount - -redemption.amount) / -redemption.amount;
      if (diff > 0.01) continue;
      if (!best || diff < best.diff) {
        best = { target: purchase.scheme, date: redemption.date, diff };
      }
    }
    if (best) switches.set(redemption.scheme, { target: best.target, date: best.date });
  }

  return {
    startDate,
    endDate,
    day: Number(startDate.slice(8, 10)) || 1,
    funds: [...amounts.entries()].map(([schemeId, amount]) => ({
      schemeId,
      amount,
      switchTo: switches.get(schemeId)?.target ?? null,
      switchDate: switches.get(schemeId)?.date ?? null,
    })),
  };
}


/** 1.10 after each May 1 that falls after the first SIP and on/before `date`. */
function stepUpMultiplier(date: string, startDate: string, options: SipOptions): number {
  const pct = options.stepUpPct ?? 0;
  if (!pct) return 1;
  const monthDay = options.stepUpMonthDay ?? '05-01';
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(date.slice(0, 4));
  let steps = 0;
  for (let year = startYear; year <= endYear; year += 1) {
    const effective = `${year}-${monthDay}`;
    if (effective > startDate && effective <= date) steps += 1;
  }
  return Math.pow(1 + pct / 100, steps);
}
/** Net external purchases and artificial switch transactions. */
function buildEvents(txns: Txn[], plan: SipPlan, options: SipOptions): SimEvent[] {
  const events: SimEvent[] = [];
  const budget = new Map<string, number>();

  const endMonth = monthOf(plan.endDate);
  for (let month = monthOf(plan.startDate); month <= endMonth; month = addMonths(month, 1)) {
    for (const fund of plan.funds) {
      const afterSwitch = fund.switchDate != null && month >= monthOf(fund.switchDate);
      const schemeId = afterSwitch ? (fund.switchTo as number) : fund.schemeId;
      const date = monthDay(month, plan.day);
      if (date > plan.endDate) continue;
      const amount = fund.amount * stepUpMultiplier(date, plan.startDate, options);
      events.push({ kind: 'buy', date, schemeId, amount, source: 'sip' });
      budget.set(`${month}:${schemeId}`, (budget.get(`${month}:${schemeId}`) ?? 0) + amount);
    }
  }

  // A switch only moves units between schemes; it is not an external purchase.
  for (const fund of plan.funds) {
    if (fund.switchTo == null || fund.switchDate == null) continue;
    if (fund.switchDate > plan.endDate) continue;
    events.push({ kind: 'switch', date: fund.switchDate, from: fund.schemeId, to: fund.switchTo });
  }

  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date));
  const switchIds = new Set<string>();
  for (const redemption of sorted) {
    if (redemption.amount >= 0) continue;
    const mapped = plan.funds.find((f) => f.schemeId === redemption.scheme && f.switchDate === redemption.date);
    if (!mapped?.switchTo) continue;
    switchIds.add(redemption.id);
    for (const purchase of sorted) {
      if (purchase.amount <= 0 || purchase.scheme !== mapped.switchTo) continue;
      if (Math.abs(Date.parse(purchase.date) - Date.parse(redemption.date)) / DAY_MS > 10) continue;
      if (Math.abs(purchase.amount - -redemption.amount) / -redemption.amount <= 0.01) switchIds.add(purchase.id);
    }
  }

  for (const txn of sorted) {
    if (txn.amount <= 0 || txn.date > plan.endDate || switchIds.has(txn.id)) continue;
    const key = `${monthOf(txn.date)}:${txn.scheme}`;
    const remaining = budget.get(key);
    if (remaining === undefined) continue;
    const covered = Math.min(remaining, txn.amount);
    budget.set(key, remaining - covered);
    const excess = txn.amount - covered;
    if (excess > 0) {
      events.push({ kind: 'buy', date: txn.date, schemeId: txn.scheme, amount: excess, source: 'adhoc' });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'buy' ? 0 : 1) - (b.kind === 'buy' ? 0 : 1));
}

function latestNav(navs: NavSeries, schemeId: number): number | null {
  const series = navs[String(schemeId)];
  if (!series) return null;
  let latest: string | null = null;
  for (const date of Object.keys(series)) if (!latest || date > latest) latest = date;
  return latest ? series[latest] : null;
}

function buildSeries(txns: SimTxn[], navs: NavSeries, endDate: string): SimPoint[] {
  if (!txns.length) return [];
  const startDate = txns.reduce((min, t) => (t.date < min ? t.date : min), txns[0].date);
  const schemeIds = [...new Set(txns.map((t) => t.scheme))];
  const dates = new Set<string>([endDate]);
  for (const schemeId of schemeIds) {
    for (const date of Object.keys(navs[String(schemeId)] ?? {})) {
      if (date >= startDate && date <= endDate) dates.add(date);
    }
  }
  const sortedDates = [...dates].sort();
  const navDates = new Map<number, string[]>();
  const cursors = new Map<number, number>();
  const byDate = new Map<string, SimTxn[]>();
  for (const txn of txns) {
    const list = byDate.get(txn.date) ?? [];
    list.push(txn);
    byDate.set(txn.date, list);
  }

  const units = new Map<number, number>();
  const points: SimPoint[] = [];
  let invested = 0;

  for (const date of sortedDates) {
    for (const txn of byDate.get(date) ?? []) {
      units.set(txn.scheme, (units.get(txn.scheme) ?? 0) + txn.units);
      if (txn.kind === 'sip' || txn.kind === 'adhoc') invested += txn.amount;
    }
    let value = 0;
    for (const schemeId of schemeIds) {
      const series = navs[String(schemeId)];
      if (!series) continue;
      let list = navDates.get(schemeId);
      if (!list) {
        list = Object.keys(series).sort();
        navDates.set(schemeId, list);
      }
      let cursor = cursors.get(schemeId) ?? -1;
      while (cursor + 1 < list.length && list[cursor + 1] <= date) cursor += 1;
      cursors.set(schemeId, cursor);
      if (cursor >= 0) value += (units.get(schemeId) ?? 0) * series[list[cursor]];
    }
    points.push({ date, invested, value });
  }
  return points;
}

/** Metrics and daily series for a stored or freshly generated simulation. */
export function summarizeSimulation(txns: SimTxn[], navs: NavSeries, endDate: string): SimSummary {
  const units = new Map<number, number>();
  const buys: { date: string; amount: number }[] = [];
  for (const txn of txns) {
    units.set(txn.scheme, (units.get(txn.scheme) ?? 0) + txn.units);
    if (txn.kind === 'sip' || txn.kind === 'adhoc') buys.push({ date: txn.date, amount: txn.amount });
  }
  let current = 0;
  for (const [schemeId, held] of units) {
    if (held <= 0) continue;
    const nav = latestNav(navs, schemeId);
    if (nav != null) current += held * nav;
  }
  const invested = buys.reduce((sum, buy) => sum + buy.amount, 0);
  const profit = current - invested;
  let xirrRate: number | null = null;
  if (invested > 0 && current > 0) {
    const payments = buys.map((buy) => ({ date: buy.date, amount: buy.amount }));
    payments.push({ date: endDate, amount: -current });
    try {
      xirrRate = computeXirr(payments);
    } catch {
      xirrRate = null;
    }
  }
  return {
    invested,
    current,
    profit,
    returnPct: invested > 0 ? (profit / invested) * 100 : 0,
    xirrRate,
    series: buildSeries(txns, navs, endDate),
  };
}

/**
 * Continue the inferred SIP through `endDate`, keep actual excess purchases as
 * adhoc buys, and model detected switches as internal transfers.
 */
export function simulateSip(
  txns: Txn[],
  navs: NavSeries,
  endDate: string,
  options: SipOptions = {},
): SipSimulation {
  const plan = inferSipPlan(txns, endDate);
  if (!plan.funds.length) {
    return {
      plan,
      txns: [],
      invested: 0,
      current: 0,
      profit: 0,
      returnPct: 0,
      xirrRate: null,
      series: [],
    };
  }

  const navDateCache = new Map<number, string[]>();
  const units = new Map<number, number>();
  const simTxns: SimTxn[] = [];

  const events = buildEvents(txns, plan, options);
  for (const event of events) {
    if (event.kind === 'buy') {
      const info = navAtOrAfter(navs, navDateCache, event.schemeId, event.date);
      if (!info) continue;
      const txnUnits = event.amount / info.nav;
      simTxns.push({
        id: `sim-${simTxns.length + 1}`,
        date: info.date,
        scheme: event.schemeId,
        amount: event.amount,
        nav: info.nav,
        units: txnUnits,
        grossAmount: event.amount,
        kind: event.source,
      });
      units.set(event.schemeId, (units.get(event.schemeId) ?? 0) + txnUnits);
      continue;
    }

    const outgoing = units.get(event.from) ?? 0;
    if (outgoing <= 0) continue;
    const outNav = navAtOrAfter(navs, navDateCache, event.from, event.date);
    const inNav = navAtOrAfter(navs, navDateCache, event.to, event.date);
    if (!outNav || !inNav) continue;
    const value = outgoing * outNav.nav;
    const incoming = value / inNav.nav;
    simTxns.push({
      id: `sim-${simTxns.length + 1}`,
      date: outNav.date,
      scheme: event.from,
      amount: -value,
      nav: outNav.nav,
      units: -outgoing,
      grossAmount: -value,
      kind: 'switch-out',
    });
    simTxns.push({
      id: `sim-${simTxns.length + 1}`,
      date: inNav.date,
      scheme: event.to,
      amount: value,
      nav: inNav.nav,
      units: incoming,
      grossAmount: value,
      kind: 'switch-in',
    });
    units.set(event.from, 0);
    units.set(event.to, (units.get(event.to) ?? 0) + incoming);
  }

  return { plan, txns: simTxns, ...summarizeSimulation(simTxns, navs, endDate) };
}
