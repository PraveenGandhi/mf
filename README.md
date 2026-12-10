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
| `transactions.html` | Filterable transaction list |
| `manage.html` | Create / edit / delete transactions |
| `login.html` | Email + password sign-in |

## Development

```bash
npm install
npm run dev -- --mode static   # VITE_STATIC=1: no Firebase, everything gated
npm run check && npm test      # tsc --noEmit + vitest (XIRR golden fixtures vs the Go service)
npm run build                  # dist/ for all four pages
npm run emulators              # local Auth + Firestore emulators (demo-mf-web)
```

`VITE_STATIC=1` builds run with no Firebase config at all — useful for offline
UI work. Every protected page redirects to `login.html`, which reports
"No Firebase config: sign-in is unavailable." on submit.

### Local development

One Firebase project serves localhost and GitHub Pages; the web config
(`public/config/firebase.json`) is committed — it holds only public
identifiers, exactly like the deployed bundle. Local sign-in runs through the
emulators (`npm run emulators` + `"useEmulators": true` in the config).

App Check's production reCAPTCHA provider rejects localhost: for local work
either use the emulators, or register a debug token in the App Check console
and run with `VITE_APPCHECK_DEBUG_TOKEN=<token> npm run dev`.

## Firebase setup (single project)

1. Project `mf-portfolio` at console.firebase.google.com; add a **Web app**.
2. Fill `public/config/firebase.json` with the values from Project settings.
3. Authentication → Sign-in method → enable **Email/Password**; then
   Authentication → Users → add your single user.
4. Authentication → Settings → **Authorized domains**: add
   `praveengandhi.github.io` (`localhost` and `127.0.0.1` are pre-authorized).
5. Authentication → Settings → **Session length**: pick the shortest the
   console offers (floor is 1 hour). The app additionally hard-signs-out
   **30 minutes** after sign-in (`SESSION_TTL_MS` in `src/firebase.ts`) —
   single-user choice, independent of the console floor.
6. **App Check** → register the web app with a reCAPTCHA Enterprise key
   (`appCheckSiteKey` in the config). Start in *monitor* mode, then flip
   Firestore to *enforced* once real traffic verifies.
7. Firestore → create database (production mode) → deploy the rules:

   ```bash
   npx firebase-tools deploy --only firestore
   ```

8. Seed transactions once:

   ```bash
   GOOGLE_APPLICATION_CREDENTIALS=/path/service-account.json \
     node scripts/seed-firestore.mjs --uid <firebase-auth-uid>
   ```

   The service-account key stays on disk outside the repo;
   `scripts/transactions-seed.json` (exported from the SQLite DB) is gitignored.

No GitHub secrets are needed: the Firebase web config is public identifiers
only, committed like the app itself. The only credentials are the
service-account key (on disk, outside the repo) and the seed data
(`scripts/transactions-seed.json`, gitignored).

## Deploy

Push to `main` → Actions runs `deploy.yml` → GitHub Pages.
NAV history: `update-nav.yml` runs weekdays at 10:00 IST, appends new NAVs to
`public/data/navs.csv` and commits; the deploy workflow chains off its run.

## Security model

- Transactions never appear in the repo or the static build — Firestore only,
  readable solely by `request.auth.uid == uid`.
- App Check rejects non-browser clients once enforced; localhost uses a
  registered debug token instead of the production provider.
- The Firebase web config is fetched at runtime and gitignored; prod values
  live only in GitHub Actions secrets and the local service-account file.
- Sessions expire client-side after 30 minutes; the login page explains it.
