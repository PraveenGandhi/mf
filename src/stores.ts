import { Alpine } from './alpine';
import { signIn, signOutUser } from './firebase';
import type { NavSeries, Scheme, Txn } from './types';
import { summary } from './calc/series';

export interface UiStore {
  /** Current pathname; kept fresh across fragment swaps by the router glue. */
  path: string;
  readonly isDashboard: boolean;
  totals(): { invested: number; running: number; profit: number; asOf: string | null };
  money(v: number | null): string;
  num(v: number | null, digits?: number): string;
  qty(v: number | null): string;
  schemeName(id: number): string;
  toggleTheme(): void;
}

export interface SessionStore {
  signIn(email: string, password: string): void;
  signOut(): void;
}

export function initStores(): void {
  Alpine.store('ui', {
    path: location.pathname,
    get isDashboard() {
      const p = this.path;
      return p.endsWith('/') || p.endsWith('/index.html');
    },
    totals() {
      const txns = Alpine.store('txns') as { list: Txn[] };
      return summary(txns.list, (Alpine.store('navs') as { data: NavSeries }).data);
    },
    money(v) {
      if (v == null) return '—';
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
      }).format(v);
    },
    num(v, digits = 2) {
      if (v == null) return '—';
      return new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(v);
    },
    qty(v) {
      return this.num(v, 3);
    },
    schemeName(id) {
      const schemes = Alpine.store('schemes') as { list: Scheme[] } | undefined;
      return schemes?.list.find((s) => s.id === id)?.name ?? `#${id}`;
    },
    toggleTheme() {
      const root = document.documentElement;
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      try {
        localStorage.setItem('mf-theme', next);
      } catch {
        // Private mode: the choice just won't persist.
      }
      document.dispatchEvent(new CustomEvent('theme:change', { detail: next }));
    },
  } as UiStore);

  Alpine.store('session', {
    signIn(email, password) {
      void signIn(email, password);
    },
    signOut() {
      void signOutUser();
    },
  } as SessionStore);

  Alpine.store('schemes', { list: [] as Scheme[], loaded: false });
  Alpine.store('navs', { data: {} as NavSeries, loaded: false });
}

export function schemesStore(): { list: Scheme[]; loaded: boolean } {
  return Alpine.store('schemes') as { list: Scheme[]; loaded: boolean };
}

export function navsStore(): { data: NavSeries; loaded: boolean } {
  return Alpine.store('navs') as { data: NavSeries; loaded: boolean };
}
