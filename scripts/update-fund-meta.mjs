#!/usr/bin/env node
// Build public/data/fund-meta.json from three sources:
//   - mfapi.in        → fund house and category
//   - Charlie Alpha   → TER, risk metrics, holdings, scheme overlap
// Every scheme in schemes.json is queried; holdings are only fetched for
// active (non-switched) schemes because switched funds are no longer compared.
// A failed section is recorded in `errors` and omitted from its scheme, so a
// partial outage never discards the sections that did succeed.
import { readFile, writeFile } from 'node:fs/promises';

const SCHEMES = 'public/data/schemes.json';
const OUTPUT = 'public/data/fund-meta.json';
const MFAPI = 'https://api.mfapi.in/mf';
const CHARLIE = 'https://api.charliealpha.in/v1';
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CHARLIE_DELAY_MS = 250;
const ATTEMPTS = 3; // initial call + 2 retries

const HORIZONS = ['1Y', '3Y', '5Y'];
const METRIC_FIELDS = {
  trailing_cagr: 'trailingCagr',
  alpha: 'alpha',
  beta: 'beta',
  upside_capture: 'upsideCapture',
  downside_capture: 'downsideCapture',
  sharpe_ratio: 'sharpe',
  sortino_ratio: 'sortino',
  amfi_volatility: 'volatility',
  trailing_max_drawdown: 'maxDrawdown',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Finite number or undefined, so the JSON never contains strings/NaN. */
function num(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

async function request(url, headers = {}) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function withRetries(url, headers) {
  let lastError;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      return await request(url, headers);
    } catch (err) {
      lastError = err;
      if (attempt < ATTEMPTS) await sleep(2 ** (attempt - 1) * 500);
    }
  }
  throw lastError;
}

/**
 * Charlie rate-limits, so every call goes through one serialized chain with at
 * least CHARLIE_DELAY_MS between request starts (retries included).
 */
let charlieChain = Promise.resolve();
let lastCharlieCall = 0;
function charlie(path) {
  const run = async () => {
    const wait = lastCharlieCall + CHARLIE_DELAY_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCharlieCall = Date.now();
    const payload = await withRetries(`${CHARLIE}${path}`, {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    });
    if (payload?.status && String(payload.status).toLowerCase() !== 'success') {
      throw new Error(`API status ${payload.status}`);
    }
    return payload;
  };
  const result = charlieChain.then(run, run);
  charlieChain = result.catch(() => {});
  return result;
}

function mapTer(payload) {
  const latest = num(payload.latest_ter);
  const ter = {};
  if (latest !== undefined) ter.latest = latest;
  if (payload.latest_date) ter.date = payload.latest_date;
  if (payload.plan) ter.plan = payload.plan;
  return Object.keys(ter).length ? ter : null;
}

function mapMetrics(payload) {
  const metrics = {};
  if (payload.benchmark) metrics.benchmark = payload.benchmark;
  if (payload.category) metrics.category = payload.category;
  if (payload.data_as_of) metrics.asOf = payload.data_as_of;

  let mappedHorizons = 0;
  for (const horizon of HORIZONS) {
    const source = payload.metrics?.[horizon];
    if (!source || typeof source !== 'object') continue;
    const target = {};
    for (const [apiField, field] of Object.entries(METRIC_FIELDS)) {
      const value = num(source[apiField]);
      if (value !== undefined) target[field] = value;
    }
    if (!Object.keys(target).length) continue;
    metrics[horizon] = target;
    mappedHorizons++;
  }
  return mappedHorizons ? metrics : null;
}

function mapHoldings(payload) {
  const totals = new Map();
  for (const holding of payload.holdings ?? []) {
    if (holding.holding_type !== 'equity' || holding.position_side !== 'long') continue;
    const industry = String(holding.industry ?? '').trim();
    if (!industry || /^unknown$/i.test(industry)) continue;
    const pct = num(holding.holding_pct);
    if (pct === undefined || pct <= 0) continue;
    totals.set(industry, (totals.get(industry) ?? 0) + pct);
  }
  const sectors = [...totals]
    .map(([industry, pct]) => ({ industry, pct: round2(pct) }))
    .filter(({ pct }) => pct > 0)
    .sort((a, b) => b.pct - a.pct || a.industry.localeCompare(b.industry));
  if (!sectors.length) return null;
  const holdings = {};
  if (payload.as_of) holdings.asOf = payload.as_of;
  const total = num(payload.total_holdings);
  if (total !== undefined) holdings.total = total;
  holdings.sectors = sectors;
  return holdings;
}

function mapOverlap(payload) {
  const overlap = {};
  const asOf = (payload.funds ?? []).map((fund) => fund.as_of).filter(Boolean).sort().at(-1);
  if (asOf) overlap.asOf = asOf;

  const source = payload.overall_summary ?? {};
  const summary = {};
  const overall = num(source.overall_overlap_pct);
  const common = num(source.overall_common_holdings_count);
  if (overall !== undefined) summary.overallOverlapPct = overall;
  if (common !== undefined) summary.commonHoldingsCount = common;
  if (Object.keys(summary).length) overlap.summary = summary;

  const pairSource = payload.pairwise_overlap ?? payload.pairs ?? [];
  overlap.pairs = pairSource
    .map((pair) => {
      const a = num(pair.fund1_code ?? pair.a);
      const b = num(pair.fund2_code ?? pair.b);
      const pct = num(pair.overlap_pct ?? pair.pct);
      if (a === undefined || b === undefined || pct === undefined) return null;
      return { a, b, pct };
    })
    .filter(Boolean);

  return overlap;
}

async function main() {
  const schemes = JSON.parse(await readFile(SCHEMES, 'utf8'));
  const errors = [];
  const result = {};

  for (const scheme of schemes) {
    const id = String(scheme.id);
    const mfId = Number(scheme.mfId);
    const entry = { mfId };

    if (!Number.isInteger(mfId)) {
      errors.push(`scheme ${id}: missing mfId`);
      result[id] = entry;
      continue;
    }

    try {
      const payload = await withRetries(`${MFAPI}/${mfId}`, { 'User-Agent': USER_AGENT });
      const mfapi = {};
      if (payload.meta?.fund_house) mfapi.fundHouse = payload.meta.fund_house;
      if (payload.meta?.scheme_category) mfapi.category = payload.meta.scheme_category;
      if (Object.keys(mfapi).length) entry.mfapi = mfapi;
      else errors.push(`scheme ${id}: mfapi meta empty`);
    } catch (err) {
      errors.push(`scheme ${id}: mfapi ${err.message}`);
    }

    try {
      const ter = mapTer(await charlie(`/mf/ter/${mfId}`));
      if (ter) entry.ter = ter;
      else errors.push(`scheme ${id}: ter empty`);
    } catch (err) {
      errors.push(`scheme ${id}: ter ${err.message}`);
    }

    try {
      const metrics = mapMetrics(await charlie(`/mf/metrics/${mfId}`));
      if (metrics) entry.metrics = metrics;
      else errors.push(`scheme ${id}: metrics empty`);
    } catch (err) {
      errors.push(`scheme ${id}: metrics ${err.message}`);
    }

    if (!scheme.isSwitched) {
      try {
        const holdings = mapHoldings(await charlie(`/mf/holdings/${mfId}`));
        if (holdings) entry.holdings = holdings;
        else errors.push(`scheme ${id}: holdings empty`);
      } catch (err) {
        errors.push(`scheme ${id}: holdings ${err.message}`);
      }
    }

    result[id] = entry;
    console.log(`scheme ${id} (${mfId}) ${Object.keys(entry).join(', ')}`);
  }

  const activeCodes = schemes
    .filter((scheme) => !scheme.isSwitched && Number.isInteger(Number(scheme.mfId)))
    .map((scheme) => Number(scheme.mfId));
  let overlap;
  if (activeCodes.length) {
    try {
      overlap = mapOverlap(await charlie(`/mf/overlap?schemes=${activeCodes.join(',')}`));
    } catch (err) {
      errors.push(`overlap: ${err.message}`);
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    schemes: result,
    ...(overlap ? { overlap } : {}),
    errors,
  };
  await writeFile(OUTPUT, `${JSON.stringify(output, null, 2)}\n`);

  console.log(
    `wrote ${OUTPUT}: ${Object.keys(result).length} schemes, ` +
      `${Object.values(result).filter((entry) => entry.holdings).length} with holdings, ` +
      `${overlap?.pairs?.length ?? 0} overlap pairs, ${errors.length} errors`,
  );
  for (const error of errors) console.log(`  ${error}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
