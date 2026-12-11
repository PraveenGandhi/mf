import { computeXirr } from './xirr';
import type { DailyPoint, NavSeries, Scheme, Txn } from '../types';

const MS_PER_DAY = 86_400_000;

/**
 * Daily invested vs. running value, mirroring the v_transactions SQL view:
 * invested accumulates transaction amounts from their date onward; running is
 * nav(date, scheme) * units summed over effective transactions.
 *
 * AMFI publishes some funds hours after others, so a fund can lack today's
 * NAV while the rest have it. Rather than dropping that fund's value for the
 * day, its most recent earlier NAV is carried forward (no forward-fill before
 * a fund's first NAV). Days where no fund has any NAV at all produce no row.
 */
export function buildDailySeries(txns: Txn[], navs: NavSeries): DailyPoint[] {
  if (!txns.length) return [];

  let start = Number.POSITIVE_INFINITY;
  let end = 0;
  for (const t of txns) {
    start = Math.min(start, Date.parse(t.date));
    const navDate = latestNav(navs[String(t.scheme)])?.date;
    if (navDate) end = Math.max(end, Date.parse(navDate));
  }
  if (!Number.isFinite(start) || !end) return [];

  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date));
  const points: DailyPoint[] = [];
  const cursors = new Map<number, NavCursor | null>();
  let invested = 0;
  let next = 0;

  /** NAV on `date` for a scheme, carrying the previous value forward. */
  const navOn = (scheme: number, date: string): number | null => {
    if (!cursors.has(scheme)) {
      const series = navs[String(scheme)];
      if (!series) {
        cursors.set(scheme, null);
      } else {
        const dates = Object.keys(series).sort();
        cursors.set(scheme, { dates, values: dates.map((d) => series[d]), index: -1, value: null });
      }
    }
    const cursor = cursors.get(scheme) ?? null;
    if (!cursor) return null;
    while (cursor.index + 1 < cursor.dates.length && cursor.dates[cursor.index + 1] <= date) {
      cursor.index += 1;
      cursor.value = cursor.values[cursor.index];
    }
    return cursor.value;
  };

  for (let day = start; day <= end; day += MS_PER_DAY) {
    const date = new Date(day).toISOString().slice(0, 10);
    while (next < sorted.length && sorted[next].date <= date) {
      invested += sorted[next].amount;
      next++;
    }
    let running = 0;
    for (let i = 0; i < next; i++) {
      const t = sorted[i];
      const price = navOn(t.scheme, date);
      if (price != null) running += price * t.units;
    }
    // No fund has any NAV yet on this day (e.g. before the first publication).
    if (invested > 0 && running === 0) continue;
    points.push({ date, invested, running, profit: running - invested });
  }
  return points;
}

interface NavCursor {
  dates: string[];
  values: number[];
  index: number;
  value: number | null;
}

/** Latest known NAV for one scheme's series. */
export function latestNav(series: Record<string, number> | undefined): { date: string; nav: number } | null {
  if (!series) return null;
  let best: string | null = null;
  for (const date of Object.keys(series)) {
    if (!best || date > best) best = date;
  }
  return best ? { date: best, nav: series[best] } : null;
}

/** Headline numbers: invested, latest running value, profit, as-of date. */
export function summary(
  txns: Txn[],
  navs: NavSeries,
): { invested: number; running: number; profit: number; asOf: string | null } {
  const invested = txns.reduce((sum, t) => sum + t.amount, 0);
  let running = 0;
  let asOf: string | null = null;
  for (const t of txns) {
    const nav = latestNav(navs[String(t.scheme)]);
    if (!nav) continue;
    running += nav.nav * t.units;
    if (!asOf || nav.date > asOf) asOf = nav.date;
  }
  return { invested, running, profit: running - invested, asOf };
}

export interface TxnFilter {
  /** 0 = all schemes */
  schemeId: number;
  /** Inclusive YYYY-MM-DD; '' = open start */
  startDate: string;
  /** Inclusive YYYY-MM-DD; '' = open end */
  endDate: string;
}

/** Search-form scope (App.sql parity): scheme + inclusive txn-date range. */
export function filterTxns(txns: Txn[], f: TxnFilter): Txn[] {
  return txns.filter(
    (t) =>
      (f.schemeId === 0 || t.scheme === f.schemeId) &&
      (!f.startDate || t.date >= f.startDate) &&
      (!f.endDate || t.date <= f.endDate),
  );
}

/**
 * Chart scope parity with the Go v_transactions view: only non-switched
 * schemes participate (their NAVs drop out of the view) and only positive
 * amounts (switch-out/redemption rows are negative and excluded).
 */
export function chartTxns(txns: Txn[], schemes: Scheme[]): Txn[] {
  const switched = new Set(schemes.filter((s) => s.isSwitched).map((s) => s.id));
  return txns.filter((t) => t.amount > 0 && !switched.has(t.scheme));
}

/**
 * XIRR parity with dataService.getXirr: every transaction is a positive
 * payment and the final running value is paid back (negated) on its date.
 */
export function xirr(txns: Txn[], navs: NavSeries): number | null {
  if (!txns.length) return null;
  const points = buildDailySeries(txns, navs);
  const last = points[points.length - 1];
  if (!last || last.running <= 0) return null;
  const payments = txns.map((t) => ({ date: t.date, amount: t.amount }));
  payments.push({ date: last.date, amount: -last.running });
  return computeXirr(payments);
}
