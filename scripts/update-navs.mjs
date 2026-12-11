#!/usr/bin/env node
// Append new NAV rows to public/data/navs.csv for every fund that has an
// mfapi id. Idempotent: existing (scheme, date) rows are never rewritten, so
// a run always produces the same file for the same data.
//
// The full history endpoint is used (not /latest) so a run backfills every
// gap: AMFI publishes some funds hours after others, and a fund that misses
// one morning's run still contributes all its missing days on the next run.
import { readFile, writeFile } from 'node:fs/promises';

const API = 'https://api.mfapi.in/mf';
const CSV = 'public/data/navs.csv';

/**
 * Per-fund first purchase date, kept in schemes.json (`startDate`, sourced
 * from the Go database's earliest transaction per scheme). NAVs before a
 * fund's first purchase are never read by the app, so they are pruned instead
 * of shipped and mfapi history before them is ignored. NAV_START overrides the
 * fallback for funds without a recorded start.
 */
const FALLBACK_START = process.env.NAV_START ?? '2022-09-01';

function isoDate(mfapiDate) {
  const [d, m, y] = mfapiDate.split('-');
  return `${y}-${m}-${d}`;
}

async function main() {
  const schemes = JSON.parse(await readFile('public/data/schemes.json', 'utf8'));
  // Switched/inactive funds no longer feed charts or XIRR (views exclude
  // them), so they are neither fetched nor kept in the file.
  const active = schemes.filter((s) => s.mfId != null && !s.isSwitched);
  const switched = schemes.filter((s) => s.mfId != null && s.isSwitched);
  if (switched.length) {
    console.log(`skipping switched funds (no API call, no rows): ${switched.map((s) => s.name).join(', ')}`);
  }

  /** Each fund only needs NAVs from its first purchase onward. */
  const startOf = (schemeId) => {
    const scheme = schemes.find((s) => String(s.id) === String(schemeId));
    return scheme?.startDate ?? FALLBACK_START;
  };

  const [header, ...allRows] = (await readFile(CSV, 'utf8')).split('\n').filter(Boolean);
  const kept = allRows.filter((line) => {
    const [scheme, date] = line.split(',');
    const known = schemes.find((s) => String(s.id) === String(scheme));
    if (known?.isSwitched) return false;
    return date >= startOf(scheme);
  });
  const pruned = allRows.length - kept.length;
  const existing = new Set();
  for (const line of kept) {
    const [scheme, date] = line.split(',');
    existing.add(`${scheme}|${date}`);
  }

  const additions = [];
  for (const scheme of active) {
    const res = await fetch(`${API}/${scheme.mfId}`);
    if (!res.ok) throw new Error(`mfapi ${scheme.mfId}: HTTP ${res.status}`);
    const payload = await res.json();
    const start = startOf(scheme.id);
    for (const row of payload.data ?? []) {
      const date = isoDate(row.date);
      if (date < start) continue;
      const key = `${scheme.id}|${date}`;
      // The set is checked and filled in the same pass, so an API response
      // with a repeated day still lands in the file exactly once.
      if (existing.has(key)) continue;
      existing.add(key);
      additions.push(`${scheme.id},${date},${Number(row.nav)}`);
    }
  }

  additions.sort();
  if (!additions.length && !pruned) {
    console.log(`navs.csv already up to date (${kept.length} rows)`);
    return;
  }
  await writeFile(CSV, `${[header, ...kept, ...additions].join('\n')}\n`);
  console.log(`appended ${additions.length} rows, pruned ${pruned} rows (pre-start or switched), kept ${kept.length + additions.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
