import type { DailyPoint, NavSeries, Txn } from '../types';

const MS_PER_DAY = 86_400_000;

/**
 * Daily invested vs. running value, mirroring the v_transactions SQL view:
 * invested accumulates transaction amounts from their date onward; running is
 * nav(date, scheme) * units summed over effective transactions. A missing NAV
 * on a day contributes nothing for that day (view parity — the source dips the
 * same way, which is why nav history gets backfilled).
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
  let invested = 0;
  let next = 0;

  for (let day = start; day <= end; day += MS_PER_DAY) {
    const date = new Date(day).toISOString().slice(0, 10);
    while (next < sorted.length && sorted[next].date <= date) {
      invested += sorted[next].amount;
      next++;
    }
    let running = 0;
    for (let i = 0; i < next; i++) {
      const t = sorted[i];
      const price = navs[String(t.scheme)]?.[date];
      if (price != null) running += price * t.units;
    }
    points.push({ date, invested, running, profit: running - invested });
  }
  return points;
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
