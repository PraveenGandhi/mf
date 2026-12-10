export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  /** reCAPTCHA Enterprise site key registered with Firebase App Check. */
  appCheckSiteKey?: string;
  /** Point Auth and Firestore at the local emulators. */
  useEmulators?: boolean;
}

const isLocal = (): boolean =>
  ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/**
 * Firebase config is fetched at runtime from public/config/ (gitignored): the
 * dev project serves localhost, the production project serves GitHub Pages.
 * Actions writes the prod file from repo secrets at build time, so no
 * credentials are committed. Returns null when the file is absent
 * (VITE_STATIC=1 dev, or config missing) — the app then runs in static mode
 * with everything locked behind the sign-in gate.
 */
export async function loadFirebaseConfig(): Promise<FirebaseWebConfig | null> {
  if (import.meta.env.VITE_STATIC === '1') return null;

  const file = isLocal() ? 'config/firebase.dev.json' : 'config/firebase.prod.json';
  let response: Response;
  try {
    response = await fetch(new URL(file, document.baseURI), { cache: 'no-store' });
  } catch {
    return null;
  }

  // Vite's dev fallback serves index.html for a missing JSON file.
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || type.includes('text/html')) return null;

  let config: FirebaseWebConfig;
  try {
    config = (await response.json()) as FirebaseWebConfig;
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
  if (!config.apiKey || !config.projectId || !config.appId) return null;
  return config;
}
