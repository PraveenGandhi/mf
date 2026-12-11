import { Alpine } from './alpine';
import { signInWithGoogle, signOutUser } from './firebase';
import type { NavSeries, Scheme, Txn } from './types';
import { chartTxns, filterTxns, summary, xirr } from './calc/series';

export interface UiStore {
  /** Current pathname; kept fresh across fragment swaps by the router glue. */
  path: string;
  /** True while data loads, a refresh runs or a navigation is in flight. */
  loading: boolean;
  refreshing: boolean;
  navigating: boolean;
  readonly isDashboard: boolean;
  totals(): { invested: number; running: number; profit: number; asOf: string | null };
  money(v: number | null): string;
  num(v: number | null, digits?: number): string;
  qty(v: number | null): string;
  schemeName(id: number): string;
  scopedTxns(): Txn[];
  txnCount(): number;
  xirrRate(): number | null;
  toggleTheme(): void;
}

export interface SessionStore {
  signIn(): void;
  signOut(): void;
}

export function initStores(): void {
  Alpine.store('ui', {
    path: location.pathname,
    loading: false,
    refreshing: false,
    navigating: false,
    get isDashboard() {
      const p = this.path;
      return p.endsWith('/') || p.endsWith('/index.html');
    },
    totals() {
      const txns = Alpine.store('txns') as { list: Txn[] };
      const schemes = Alpine.store('schemes') as { list: Scheme[] } | undefined;
      const filter = filterStore();
      const scoped = chartTxns(filterTxns(txns.list, filter), schemes?.list ?? []);
      return summary(scoped, (Alpine.store('navs') as { data: NavSeries }).data);
    },
    scopedTxns() {
      const txns = Alpine.store('txns') as { list: Txn[] };
      const schemes = Alpine.store('schemes') as { list: Scheme[] } | undefined;
      return chartTxns(filterTxns(txns.list, filterStore()), schemes?.list ?? []);
    },
    txnCount() {
      return this.scopedTxns().length;
    },
    xirrRate() {
      return xirr(this.scopedTxns(), (Alpine.store('navs') as { data: NavSeries }).data);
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
    signIn() {
      void signInWithGoogle();
    },
    signOut() {
      void signOutUser();
    },
  } as SessionStore);

  Alpine.store('schemes', { list: [] as Scheme[], loaded: false });
  Alpine.store('navs', { data: {} as NavSeries, loaded: false });
  Alpine.store('filter', {
    schemeId: 0,
    startDate: '',
    endDate: '',
    reset() {
      this.schemeId = 0;
      this.startDate = '';
      this.endDate = '';
    },
  } as FilterStore);
}

export function schemesStore(): { list: Scheme[]; loaded: boolean } {
  return Alpine.store('schemes') as { list: Scheme[]; loaded: boolean };
}

export function navsStore(): { data: NavSeries; loaded: boolean } {
  return Alpine.store('navs') as { data: NavSeries; loaded: boolean };
}

export interface FilterStore {
  /** 0 = all schemes */
  schemeId: number;
  /** Inclusive YYYY-MM-DD or '' */
  startDate: string;
  /** Inclusive YYYY-MM-DD or '' */
  endDate: string;
  reset(): void;
}

export function filterStore(): FilterStore {
  return Alpine.store('filter') as FilterStore;
}
