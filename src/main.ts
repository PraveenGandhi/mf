import './styles/main.scss';
import { Alpine, ensureAlpine } from './alpine';
import { registerCompilers } from './compilers';
import { fetchNavs } from './data/navs';
import { fetchSchemes } from './data/schemes';
import { registerTxnStore, subscribeTransactions } from './data/transactions';
import { currentUser, isLoginPage, startFirebase } from './firebase';
import { initStores, navsStore, schemesStore } from './stores';
import up from './unpoly';

function configureUnpoly(): void {
  up.fragment.config.mainTargets.push('main');
  up.link.config.followSelectors.push('a[up-target]');
  up.fragment.config.navigateOptions.cache = false;
  up.fragment.config.navigateOptions.transition = 'cross-fade';

  // Keep the sidebar's active-link state fresh across fragment swaps.
  const syncPath = (): void => {
    document.body.classList.remove('nav-open');
    const ui = Alpine.store('ui') as { path: string };
    ui.path = location.pathname;
  };
  up.on('up:fragment:inserted', (event) => {
    // A modal mirrors its own URL into the address bar; only root-layer
    // navigation may repaint the sidebar's active link.
    const layer = (event as unknown as { layer?: { isRoot?: () => boolean } }).layer;
    if (layer?.isRoot && !layer.isRoot()) return;
    syncPath();
  });
  up.on('up:layer:closed', syncPath);

  up.on('up:link:follow', () => {
    (Alpine.store('ui') as unknown as { navigating: boolean }).navigating = true;
  });
  for (const event of ['up:fragment:inserted', 'up:fragment:aborted', 'up:error']) {
    up.on(event, () => {
      (Alpine.store('ui') as unknown as { navigating: boolean }).navigating = false;
    });
  }

  // Nothing loads through Unpoly while signed out (static files are public;
  // the gate below handles the visible redirect).
  up.on('up:link:follow', (event) => {
    if (!currentUser() && !isLoginPage()) event.preventDefault();
  });
}

function gate(): void {
  const authed = Boolean(currentUser());
  if (isLoginPage()) {
    if (authed) location.replace('./index.html');
    return;
  }
  if (!authed) {
    location.replace('./login.html');
    return;
  }
  void bootstrapData();
}

export async function bootstrapData(): Promise<void> {
  const [schemes, navs] = await Promise.all([
    fetchSchemes().catch((err) => {
      console.error('schemes load failed', err);
      return null;
    }),
    fetchNavs().catch((err) => {
      console.error('navs load failed', err);
      return null;
    }),
  ]);
  if (schemes) {
    schemesStore().list = schemes;
    schemesStore().loaded = true;
  }
  if (navs) {
    navsStore().data = navs;
    navsStore().loaded = true;
  }
  const user = currentUser();
  if (user) subscribeTransactions(user.uid);
}

configureUnpoly();
initStores();
registerTxnStore();
registerCompilers();

document.addEventListener('auth:change', gate);
void startFirebase();
// Start Alpine after the whole module graph has evaluated: components are
// registered via Alpine.data() in feature modules that still evaluate after
// this one (an immediate start leaves their x-data uninitialized). A
// microtask queued here runs once every module body has completed.
queueMicrotask(() => ensureAlpine());

// Offline support: the service worker caches the app shell and NAV data.
// Dev serves unbundled modules, so it stays out of the way there.
// One flag for the page-level progress bar: data still loading, a manual
// refresh running, or an Unpoly navigation in flight. The login page has no
// data to load, so it never shows the bar.
Alpine.effect(() => {
  const ui = Alpine.store('ui') as unknown as { loading: boolean; refreshing: boolean; navigating: boolean };
  // Pages without a data view (login) never show the bar.
  const expectsData = Boolean(document.querySelector('[data-view]'));
  const txns = Alpine.store('txns') as { loaded: boolean } | undefined;
  const navs = Alpine.store('navs') as { loaded: boolean } | undefined;
  const schemes = Alpine.store('schemes') as { loaded: boolean } | undefined;
  const dataReady = Boolean(txns?.loaded && navs?.loaded && schemes?.loaded);
  ui.loading = ui.refreshing || ui.navigating || (expectsData && !dataReady);
});

// Manual data refresh from the topbar: re-fetch NAVs and schemes without a
// full page reload (useful when the app runs from the PWA cache).
const ui = Alpine.store('ui') as unknown as { refreshing: boolean; refresh(): Promise<void> };
ui.refreshing = false;
ui.refresh = async () => {
  ui.refreshing = true;
  try {
    await bootstrapData();
  } finally {
    ui.refreshing = false;
  }
};

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(new URL('sw.js', document.baseURI), { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch((error: unknown) => console.error('service worker registration failed', error));
  });
}
