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
 * First transaction date (first investment). NAVs before it are never read by
 * the app — charts and XIRR start at the earliest transaction — so older rows
 * are pruned instead of shipped, and mfapi history before it is ignored.
 * Override with NAV_START if a backdated transaction is ever added.
 */
const START = process.env.NAV_START ?? '2022-09-01';

function isoDate(mfapiDate) {
  const [d, m, y] = mfapiDate.split('-');
  return `${y}-${m}-${d}`;
}

async function main() {
  const schemes = JSON.parse(await readFile('public/data/schemes.json', 'utf8'));
  const active = schemes.filter((s) => s.mfId != null);

  const [header, ...allRows] = (await readFile(CSV, 'utf8')).split('\n').filter(Boolean);
  const kept = allRows.filter((line) => line.split(',')[1] >= START);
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
    for (const row of payload.data ?? []) {
      const date = isoDate(row.date);
      if (date < START) continue;
      if (!existing.has(`${scheme.id}|${date}`)) {
        additions.push(`${scheme.id},${date},${Number(row.nav)}`);
      }
    }
  }

  additions.sort();
  if (!additions.length && !pruned) {
    console.log(`navs.csv already up to date (${kept.length} rows from ${START})`);
    return;
  }
  await writeFile(CSV, `${[header, ...kept, ...additions].join('\n')}\n`);
  console.log(`appended ${additions.length} rows, pruned ${pruned} rows before ${START}, kept ${kept.length + additions.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
