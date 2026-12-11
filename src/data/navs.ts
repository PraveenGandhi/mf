import type { NavSeries } from '../types';
import { parseCsv } from './csv';

/** Load public/data/navs.csv (scheme,date,nav) into schemeId -> date -> nav. */
export async function fetchNavs(): Promise<NavSeries> {
  // GitHub Pages sends cache-control: max-age=600 for static files, so a
  // cached copy can hide a fresh deploy; NAV history is always read live.
  const response = await fetch(new URL('data/navs.csv', document.baseURI), { cache: 'no-store' });
  if (!response.ok) throw new Error(`navs.csv: HTTP ${response.status}`);
  const text = await response.text();

  const navs: NavSeries = {};
  for (const row of parseCsv(text)) {
    const scheme = row['scheme'];
    const date = row['date'];
    const nav = Number(row['nav']);
    if (!scheme || !date || !Number.isFinite(nav)) continue;
    (navs[scheme] ??= {})[date] = nav;
  }
  return navs;
}
