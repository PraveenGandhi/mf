import type { Scheme } from '../types';

/** Load public/data/schemes.json (small structured file; navs ship as CSV). */
export async function fetchSchemes(): Promise<Scheme[]> {
  const response = await fetch(new URL('data/schemes.json', document.baseURI));
  if (!response.ok) throw new Error(`schemes.json: HTTP ${response.status}`);
  return (await response.json()) as Scheme[];
}
