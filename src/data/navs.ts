import type { NavSeries } from '../types';
import { parseCsv } from './csv';

function parseNavCsv(text: string): NavSeries {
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

/** Load public/data/navs.csv (scheme,date,nav) into schemeId -> date -> nav. */
export async function fetchNavs(): Promise<NavSeries> {
  // GitHub Pages sends cache-control: max-age=600 for static files, so a
  // cached copy can hide a fresh deploy; NAV history is always read live.
  const response = await fetch(new URL('data/navs.csv', document.baseURI), { cache: 'no-store' });
  if (!response.ok) throw new Error(`navs.csv: HTTP ${response.status}`);
  return parseNavCsv(await response.text());
}

/** NAVs for switched schemes, used only by SIP simulations. */
export async function fetchSwitchedNavs(): Promise<NavSeries> {
  const response = await fetch(new URL('data/navs-switched.csv', document.baseURI), { cache: 'no-store' });
  if (!response.ok) return {};
  return parseNavCsv(await response.text());
}
