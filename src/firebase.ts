import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import {
  connectAuthEmulator,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import { loadFirebaseConfig, type FirebaseWebConfig } from './config';
import { Alpine } from './alpine';

export interface AuthState {
  ready: boolean;
  user: User | null;
  error: string | null;
  /** True while the Google popup flow is in flight. */
  pending: boolean;
  /** Set when the 30-minute session cap forced a sign-out. */
  expired: boolean;
}

/**
 * Single-user app: only this Google account may ever use the app. Firestore
 * rules enforce the same check server-side; this gate signs out anyone else
 * the moment they land in a session.
 */
export const OWNER_EMAIL = 'praveengandhi.p@gmail.com';
/**
 * App Check's production reCAPTCHA provider rejects localhost. In dev, use a
 * registered debug token (VITE_APPCHECK_DEBUG_TOKEN) or skip App Check.
 */
function initializeAppCheckFor(app: FirebaseApp, config: FirebaseWebConfig): void {
  const siteKey = config.appCheckSiteKey?.trim();
  if (!siteKey) return;
  if (import.meta.env.DEV) {
    const debugToken = (import.meta.env.VITE_APPCHECK_DEBUG_TOKEN as string | undefined)?.trim();
    if (!debugToken) return;
    (globalThis as typeof globalThis & { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN =
      debugToken;
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

let auth: Auth | null = null;
let db: Firestore | null = null;

/**
 * Single-user app: hard sign-out 30 minutes after sign-in, independent of
 * whatever session length the Firebase console allows (its floor is 1 hour).
 */
const SESSION_TTL_MS = 30 * 60 * 1000;
let sessionTimer: ReturnType<typeof setTimeout> | null = null;

function clearSessionTimer(): void {
  if (sessionTimer) {
    clearTimeout(sessionTimer);
    sessionTimer = null;
  }
}

function armSessionTimer(state: AuthState): void {
  clearSessionTimer();
  sessionTimer = setTimeout(() => {
    try {
      localStorage.setItem('mf-session-expired', '1');
    } catch {
      // Private mode: the hint just won't persist across the redirect.
    }
    state.expired = true;
    void signOutUser();
  }, SESSION_TTL_MS);
}

export function currentUser(): User | null {
  const state = Alpine.store('auth') as AuthState | undefined;
  return state?.user ?? null;
}

export function isLoginPage(): boolean {
  return document.body.dataset.page === 'login';
}

/** Boot Firebase (or the static fallback) and mirror session state into Alpine. */
export async function startFirebase(): Promise<void> {
  Alpine.store('auth', { ready: false, user: null, error: null, pending: false, expired: false } as AuthState);
  const state = Alpine.store('auth') as AuthState;
  try {
    state.expired = localStorage.getItem('mf-session-expired') === '1';
  } catch {
    // Private mode: no persistence, no hint.
  }

  const config = await loadFirebaseConfig();
  if (!config) {
    // Static mode (no config files): ready but signed out — the gate keeps
    // every protected page pointed at login.html.
    state.ready = true;
    document.dispatchEvent(new CustomEvent('auth:change'));
    return;
  }

  const app: FirebaseApp = getApps()[0] ?? initializeApp(config);
  auth = getAuth(app);
  // Persistent IndexedDB cache: transactions (and their charts) stay
  // available offline and across reloads.
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });

  // App Check: requests without a valid reCAPTCHA token from this app are
  // rejected by Firestore once enforcement is switched on in the console.
  initializeAppCheckFor(app, config);

  if (config.useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099');
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const currentAuth = auth;
  onAuthStateChanged(currentAuth, (user) => {
    if (user && user.email !== OWNER_EMAIL) {
      // Not the owner: sign out immediately (rules would deny all data anyway).
      state.user = null;
      state.ready = true;
      state.error = 'Access is restricted to the app owner.';
      void signOut(currentAuth);
      document.dispatchEvent(new CustomEvent('auth:change'));
      return;
    }
    state.user = user;
    state.ready = true;
    state.error = null;
    if (user) {
      state.expired = false;
      try {
        localStorage.removeItem('mf-session-expired');
      } catch {
        // Private mode: ignore.
      }
      armSessionTimer(state);
    } else {
      clearSessionTimer();
    }
    document.dispatchEvent(new CustomEvent('auth:change'));
  });
}

export function getDb(): Firestore | null {
  return db;
}

export function getFirebaseAuth(): Auth | null {
  return auth;
}


function googleError(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Sign-in cancelled.';
  }
  if (code === 'auth/popup-blocked') {
    return 'The browser blocked the sign-in popup — allow popups for this site.';
  }
  if (
    code === 'auth/operation-not-allowed' ||
    code === 'auth/configuration-not-found' ||
    code === 'auth/unauthorized-domain'
  ) {
    return 'Google sign-in is not enabled for this project yet.';
  }
  return 'Sign-in failed. Try again.';
}

/** Google popup sign-in; failures land on the auth store for the page. */
export async function signInWithGoogle(): Promise<void> {
  const state = Alpine.store('auth') as AuthState;
  if (!auth) {
    state.error = 'No Firebase config: sign-in is unavailable.';
    return;
  }
  state.error = null;
  state.pending = true;
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (err) {
    state.error = googleError(err);
  } finally {
    state.pending = false;
  }
}

export async function signOutUser(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}
