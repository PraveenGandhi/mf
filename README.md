# mf — mutual fund portfolio tracker

Static multi-page app on GitHub Pages. Unpoly loads fragments between pages,
Alpine handles the client state, TypeScript + Vite build it. Private data
(transactions) lives in Firestore behind Firebase Auth; NAV history ships as a
committed CSV that a scheduled Action appends to daily.

```
GitHub Pages (praveengandhi.github.io/mf)
        │
        ├── Firebase Auth (email/password, single user)
        ├── Firestore (transactions only — private)
        ├── public/data/schemes.json + navs.csv (public fund reference data)
        └── update-nav Action (weekdays 10:00 IST, appends to navs.csv)
```

## Pages

| Page | Purpose |
|---|---|
| `index.html` | Dashboard: invested / current / profit stats + value chart |
| `transactions.html` | Filterable transaction list (DataTables-style filtering is client-side) |
| `manage.html` | Create / edit / delete transactions |
| `login.html` | Email + password sign-in |

## Development

```bash
npm install
npm run dev -- --mode static   # VITE_STATIC=1: no Firebase, everything gated
npm run check && npm test      # tsc --noEmit + vitest (XIRR golden fixtures vs the Go service)
npm run build                  # dist/ for all four pages
```

`VITE_STATIC=1` builds run with no Firebase config at all — useful for offline
UI work. Every protected page redirects to `login.html`, which reports
"No Firebase config: sign-in is unavailable." on submit.

### Real Firebase locally

Create the two projects first (next section), then write the dev config:

```bash
cp public/config/firebase.example.json public/config/firebase.dev.json
# fill in the DEV project's values (Firebase console → Project settings)
```

Both real config files are gitignored; only `firebase.example.json` is
committed. To use the local Firebase emulators, add `"useEmulators": true`.

## Firebase setup — two projects, two domains

Separate **dev** and **prod** projects so a leaked localhost credential can
never touch production data.

1. Create `mf-prod` (and optionally `mf-dev`) at console.firebase.google.com.
2. Project settings → **Add web app** to each; copy each config into
   `public/config/firebase.dev.json` (dev) and keep the prod values for secrets.
3. Authentication → Sign-in method → enable **Email/Password**; then
   Authentication → Users → add your single user.
4. Authentication → Settings → **Authorized domains**: add
   `praveengandhi.github.io` (localhost is pre-authorized).
5. Authentication → Settings → **Session length**: pick the shortest the
   console offers (floor is 1 hour). The app additionally hard-signs-out
   **30 minutes** after sign-in (`SESSION_TTL_MS` in `src/firebase.ts`) —
   single-user choice, independent of the console floor.
6. **App Check** → register each web app with a reCAPTCHA key
   (`appCheckSiteKey` in the config). Start in *monitor* mode, then flip
   Firestore to *enforced* once real traffic verifies.
7. Firestore → create database (production mode) → paste rules:

   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{uid}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
     }
   }
   ```

8. Seed transactions once:

   ```bash
   GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json \
     node scripts/seed-firestore.mjs --uid <firebase-auth-uid>
   ```

   The service-account key stays on disk outside the repo;
   `scripts/transactions-seed.json` (exported from the SQLite DB) is gitignored.

## Secrets (GitHub repo settings)

`Actions → Secrets and variables → Actions`:

| Secret | Value |
|---|---|
| `FIREBASE_API_KEY` | prod project apiKey |
| `FIREBASE_AUTH_DOMAIN` | `mf-prod….firebaseapp.com` |
| `FIREBASE_PROJECT_ID` | prod projectId |
| `FIREBASE_STORAGE_BUCKET` | prod storageBucket |
| `FIREBASE_MESSAGING_SENDER_ID` | prod messagingSenderId |
| `FIREBASE_APP_ID` | prod appId |
| `FIREBASE_APPCHECK_SITE_KEY` | reCAPTCHA site key |

`deploy.yml` writes `public/config/firebase.prod.json` from these before the
build — no credential is committed to the repository.

## Deploy

Push to `main` → Actions runs `deploy.yml` → GitHub Pages.
NAV history: `update-nav.yml` runs weekdays at 10:00 IST, appends new NAVs to
`public/data/navs.csv` and commits.

## Security model

- Transactions never appear in the repo or the static build — Firestore only,
  readable solely by `request.auth.uid == uid`.
- App Check rejects non-browser clients once enforced.
- Dev and prod are separate Firebase projects; prod secrets live only in
  GitHub Actions secrets and the local service-account file.
- Sessions expire client-side after 30 minutes; the login page explains it.
