export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
  /** reCAPTCHA Enterprise site key registered with Firebase App Check. */
  appCheckSiteKey?: string;
  /** Connect Auth and Firestore to the local emulators. */
  useEmulators?: boolean;
}

/**
 * One Firebase project serves localhost and GitHub Pages: `localhost`,
 * `127.0.0.1` and the Pages domain are all in Authorized domains. The config
 * lives in public/config/firebase.json (gitignored; Actions writes it from
 * repo secrets at build time) and is fetched at runtime, so the bundle never
 * bakes keys. Returns null when the file is absent (VITE_STATIC=1 dev, or
 * config missing) — the app then runs in static mode with everything locked
 * behind the sign-in gate.
 */
export async function loadFirebaseConfig(): Promise<FirebaseWebConfig | null> {
  if (import.meta.env.VITE_STATIC === '1') return null;

  let response: Response;
  try {
    response = await fetch(new URL('config/firebase.json', document.baseURI), { cache: 'no-store' });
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
    throw new Error('config/firebase.json is not valid JSON');
  }
  if (!config.apiKey || !config.projectId || !config.appId) return null;
  return config;
}
