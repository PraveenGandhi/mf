#!/usr/bin/env node
// Generate the continued-SIP counterfactual and write it to Firestore.
// Usage:
//   GOOGLE_APPLICATION_CREDENTIALS=<service-account.json> \
//   node scripts/simulate-sip.mjs --uid <firebase-auth-uid>
import { readFileSync } from 'node:fs';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const DAY_MS = 86_400_000;

function parseNavs(file) {
  const navs = {};
  const [header, ...lines] = readFileSync(file, 'utf8').trim().split('\n');
  const cols = header.split(',');
  for (const line of lines) {
    const row = line.split(',');
    const get = (name) => row[cols.indexOf(name)];
    const scheme = get('scheme');
    const date = get('date');
    const nav = Number(get('nav'));
    if (!scheme || !date || !Number.isFinite(nav)) continue;
    (navs[scheme] ??= {})[date] = nav;
  }
  return navs;
}

const monthOf = (date) => date.slice(0, 7);
const addMonths = (month, count) => {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon - 1 + count, 1)).toISOString().slice(0, 7);
};
const pad2 = (value) => String(value).padStart(2, '0');

function navAtOrAfter(navs, dates, schemeId, date) {
  const series = navs[String(schemeId)];
  if (!series) return null;
  let list = dates.get(schemeId);
  if (!list) {
    list = Object.keys(series).sort();
    dates.set(schemeId, list);
  }
  for (const candidate of list) if (candidate >= date) return { date: candidate, nav: series[candidate] };
  return null;
}

function inferPlan(txns, endDate) {
  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date));
  const startDate = sorted.find((t) => t.amount > 0)?.date ?? '';
  if (!startDate) return { startDate: '', endDate, day: 1, funds: [] };
  const firstDay = sorted.filter((t) => t.amount > 0 && t.date === startDate);
  const amounts = new Map();
  for (const txn of firstDay) amounts.set(txn.scheme, (amounts.get(txn.scheme) ?? 0) + txn.amount);

  const switches = new Map();
  for (const redemption of sorted) {
    if (redemption.amount >= 0) continue;
    let best = null;
    for (const purchase of sorted) {
      if (purchase.amount <= 0 || purchase.scheme === redemption.scheme) continue;
      const days = Math.abs(Date.parse(purchase.date) - Date.parse(redemption.date)) / DAY_MS;
      if (days > 10) continue;
      const diff = Math.abs(purchase.amount - -redemption.amount) / -redemption.amount;
      if (diff > 0.01) continue;
      if (!best || diff < best.diff) best = { target: purchase.scheme, date: redemption.date, diff };
    }
    if (best) switches.set(redemption.scheme, best);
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

function buildEvents(txns, plan) {
  const events = [];
  const budget = new Map();
  for (let month = monthOf(plan.startDate); month <= monthOf(plan.endDate); month = addMonths(month, 1)) {
    for (const fund of plan.funds) {
      const afterSwitch = fund.switchDate != null && month >= monthOf(fund.switchDate);
      const schemeId = afterSwitch ? fund.switchTo : fund.schemeId;
      const date = `${month}-${pad2(plan.day)}`;
      if (date > plan.endDate) continue;
      events.push({ kind: 'buy', date, schemeId, amount: fund.amount, source: 'sip' });
      const key = `${month}:${schemeId}`;
      budget.set(key, (budget.get(key) ?? 0) + fund.amount);
    }
  }
  for (const fund of plan.funds) {
    if (fund.switchTo == null || fund.switchDate == null || fund.switchDate > plan.endDate) continue;
    events.push({ kind: 'switch', date: fund.switchDate, from: fund.schemeId, to: fund.switchTo });
  }

  const sorted = [...txns].sort((a, b) => a.date.localeCompare(b.date));
  const switchIds = new Set();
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
    if (txn.amount - covered > 0) {
      events.push({ kind: 'buy', date: txn.date, schemeId: txn.scheme, amount: txn.amount - covered, source: 'adhoc' });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'buy' ? 0 : 1) - (b.kind === 'buy' ? 0 : 1));
}

function simulate(txns, navs, endDate) {
  const plan = inferPlan(txns, endDate);
  const navDates = new Map();
  const units = new Map();
  const simTxns = [];
  for (const event of buildEvents(txns, plan)) {
    if (event.kind === 'buy') {
      const info = navAtOrAfter(navs, navDates, event.schemeId, event.date);
      if (!info) continue;
      const txnUnits = event.amount / info.nav;
      units.set(event.schemeId, (units.get(event.schemeId) ?? 0) + txnUnits);
      simTxns.push({
        date: info.date,
        scheme: event.schemeId,
        amount: event.amount,
        nav: info.nav,
        units: txnUnits,
        grossAmount: event.amount,
        kind: event.source,
      });
      continue;
    }
    const outgoing = units.get(event.from) ?? 0;
    if (outgoing <= 0) continue;
    const outNav = navAtOrAfter(navs, navDates, event.from, event.date);
    const inNav = navAtOrAfter(navs, navDates, event.to, event.date);
    if (!outNav || !inNav) continue;
    const value = outgoing * outNav.nav;
    const incoming = value / inNav.nav;
    simTxns.push({
      date: outNav.date,
      scheme: event.from,
      amount: -value,
      nav: outNav.nav,
      units: -outgoing,
      grossAmount: -value,
      kind: 'switch-out',
    });
    simTxns.push({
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
  return { plan, txns: simTxns };
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const uid = args.includes('--uid') ? args[args.indexOf('--uid') + 1] : process.env.FIREBASE_UID;
if (!uid && !dryRun) {
  console.error('usage: node scripts/simulate-sip.mjs --uid <firebase-auth-uid> [--dry-run]');
  process.exit(1);
}

const txns = JSON.parse(readFileSync('scripts/transactions-seed.json', 'utf8'));
const navs = { ...parseNavs('public/data/navs.csv'), ...parseNavs('public/data/navs-switched.csv') };
const endDate = Object.values(navs)
  .flatMap((series) => Object.keys(series))
  .reduce((max, date) => (date > max ? date : max), '');
const { txns: simulated, plan } = simulate(txns, navs, endDate);
console.log(`inferred ${plan.funds.length} SIP slots; ${simulated.length} simulated transactions through ${endDate}`);

if (dryRun) {
  console.log(`dry run: ${simulated.length} simulated transactions; no Firestore writes`);
  process.exit(0);
}

initializeApp({ credential: applicationDefault() });
const db = getFirestore();
const collection = db.collection('users').doc(uid).collection('simulationTransactions');

const existing = await collection.get();
let batch = db.batch();
let pending = 0;
for (const doc of existing.docs) {
  batch.delete(doc.ref);
  pending += 1;
  if (pending >= 400) {
    await batch.commit();
    batch = db.batch();
    pending = 0;
  }
}
for (let i = 0; i < simulated.length; i += 1) {
  const txn = simulated[i];
  batch.set(collection.doc(`sim-${String(i + 1).padStart(4, '0')}`), { ...txn, scenario: 'continued-sip' });
  pending += 1;
  if (pending >= 400) {
    await batch.commit();
    batch = db.batch();
    pending = 0;
  }
}
if (pending) await batch.commit();
console.log(`wrote ${simulated.length} simulated transactions to users/${uid}/simulationTransactions`);
