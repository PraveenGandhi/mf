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

function isoDate(mfapiDate) {
  const [d, m, y] = mfapiDate.split('-');
  return `${y}-${m}-${d}`;
}

async function main() {
  const schemes = JSON.parse(await readFile('public/data/schemes.json', 'utf8'));
  const active = schemes.filter((s) => s.mfId != null);

  const lines = (await readFile(CSV, 'utf8')).split('\n').filter(Boolean);
  const existing = new Set();
  for (const line of lines.slice(1)) {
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
      if (!existing.has(`${scheme.id}|${date}`)) {
        additions.push(`${scheme.id},${date},${Number(row.nav)}`);
      }
    }
  }

  additions.sort();
  if (!additions.length) {
    console.log('navs.csv already up to date');
    return;
  }
  await writeFile(CSV, `${[...lines, ...additions].join('\n')}\n`);
  console.log(`appended ${additions.length} NAV rows`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
