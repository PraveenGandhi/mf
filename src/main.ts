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
  up.on('up:fragment:inserted', () => {
    const ui = Alpine.store('ui') as { path: string };
    ui.path = location.pathname;
  });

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

async function bootstrapData(): Promise<void> {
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
ensureAlpine();
