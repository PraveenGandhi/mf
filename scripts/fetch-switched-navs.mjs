#!/usr/bin/env node
// Fetch NAV history for switched schemes. public/data/navs.csv deliberately
// drops them, but simulations/reporting may need their history up to the
// switch/sale date.
//
// A scheme is trimmed only when a switch date is known:
//   - an explicit schemeId:YYYY-MM-DD argument, or
//   - a redemption transaction in scripts/transactions-seed.json.
// Otherwise the full history is kept (e.g. DSP and Quant have no recorded
// redemption in the seed, so their sale dates are unknown).
//
// Usage:
//   node scripts/fetch-switched-navs.mjs
//   node scripts/fetch-switched-navs.mjs 6:2023-11-27
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const DAY_MS = 86_400_000;
const schemes = JSON.parse(readFileSync('public/data/schemes.json', 'utf8'));
const switched = schemes.filter((scheme) => scheme.isSwitched);
const byId = new Map(switched.map((scheme) => [scheme.id, scheme]));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const addDays = (date, days) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

const cutoffs = new Map();
for (const arg of process.argv.slice(2)) {
  const [id, until] = arg.split(':');
  const schemeId = Number(id);
  if (!Number.isInteger(schemeId) || !/^\d{4}-\d{2}-\d{2}$/.test(until) || !byId.has(schemeId)) {
    console.error(`invalid switch cutoff: ${arg}`);
    process.exit(1);
  }
  cutoffs.set(schemeId, until);
}

if (existsSync('scripts/transactions-seed.json')) {
  const txns = JSON.parse(readFileSync('scripts/transactions-seed.json', 'utf8'));
  for (const txn of txns) {
    if (txn.amount >= 0 || !byId.has(txn.scheme)) continue;
    const until = addDays(txn.date, 14);
    const current = cutoffs.get(txn.scheme);
    if (!current || until > current) cutoffs.set(txn.scheme, until);
  }
}

const rows = ['scheme,date,nav'];
for (const scheme of switched) {
  const cutoff = cutoffs.get(scheme.id) ?? null;
  const response = await fetch(`https://api.mfapi.in/mf/${scheme.mfId}`, {
    headers: { 'User-Agent': 'mf-web/0.1 (switched-nav fetch)' },
  });
  if (!response.ok) {
    console.error(`scheme ${scheme.id}: HTTP ${response.status}`);
    continue;
  }
  const body = await response.json();
  const points = [];
  for (const point of body.data ?? []) {
    const [day, month, year] = point.date.split('-');
    const date = `${year}-${month}-${day}`;
    if (date < scheme.startDate) continue;
    if (cutoff && date > cutoff) continue;
    points.push({ date, nav: point.nav });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  for (const point of points) rows.push(`${scheme.id},${point.date},${point.nav}`);
  console.log(
    `scheme ${scheme.id}: ${points.length} rows${cutoff ? ` through ${cutoff}` : ' (full history, switch date unknown)'}`,
  );
  await sleep(300);
}

writeFileSync('public/data/navs-switched.csv', `${rows.join('\n')}\n`);
console.log(`wrote ${rows.length - 1} switched NAV rows`);
