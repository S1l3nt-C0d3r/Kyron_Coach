# Kyron Coach — Phase 0 production foundation

Kyron is the private operating system for combat-sports coaches. This release keeps the existing React/Vite frontend, Express/TypeScript API, SQLite persistence and Akiles integration contract, while adding coach authentication, workspace isolation, safer deployment defaults and CI/CD.

## Repository layout

```text
backend/                 Express + TypeScript API, SQLite and Akiles connector
frontend/                React + TypeScript + Vite application
.github/workflows/       CI and manually gated production deployment
 tests/                   API security and isolation tests
```

## Requirements

- Node.js 22.x
- npm 10.x
- A paid Render web service with a persistent disk mounted for the backend's `DATA_DIR` in production

## Local development

1. Copy `backend/.env.example` to `backend/.env`.
2. Set distinct random values for `JWT_SECRET`, `COACH_SIGNUP_SECRET`, `AKILES_INTEGRATION_KEY` and `INGESTION_SECRET`.
3. Install and build the backend:

   ```bash
   cd backend
   npm ci
   npm run build
   npm run dev
   ```

4. In another terminal:

   ```bash
   cd frontend
   cp .env.example .env
   npm ci
   npm run dev
   ```

5. Open `http://localhost:5173`. Create the first coach account using the `COACH_SIGNUP_SECRET` from the backend environment. The signup code is not a frontend environment variable and must never be committed to the repository.

The frontend stores its 12-hour bearer token in `sessionStorage`, not persistent browser storage. Signing out removes the token. A valid session survives a page refresh in the same browser tab.

## Production environment

Configure these on the paid Render backend service. The included `render.yaml` provisions a paid 0.5 CPU, 512 MB web service and a persistent disk mounted at `/var/data`; review `RENDER-DEPLOYMENT.md` before applying it. Do not redeploy the existing free service until its current SQLite data has been backed up.

| Variable | Purpose |
|---|---|
| `NODE_ENV` | Set to `production` |
| `PORT` | Supplied by Render |
| `DATA_DIR` | Path on the mounted persistent disk, e.g. `/var/data` |
| `JWT_SECRET` | Unique random secret, at least 32 characters |
| `COACH_SIGNUP_SECRET` | Private coach invitation code, at least 24 characters |
| `CORS_ORIGIN` | Exact Vercel production origin(s), comma-separated; no wildcard |
| `AKILES_INTEGRATION_KEY` | Same shared secret configured on Akiles; at least 32 characters |
| `INGESTION_SECRET` | Separate secret for the manual ingestion endpoint |
| `ENABLE_SCHEDULED_INGESTION` | Keep `false` unless periodic source polling is intentionally enabled |
| `KYRON_COACH_ID` | Preserve the configured primary coach ID used by the existing Akiles connector |
| `KYRON_COACH_NAME` | Coach profile returned by the existing connector |

Configure `VITE_API_URL` on Vercel to the Kyron API origin (no trailing `/api`).

**Important:** The SQLite database must live on persistent storage. An ephemeral container filesystem is not a production database. Back up the SQLite database regularly and test restoration before relying on it.

## Authentication and privacy

- Coach registration requires the private signup code.
- Passwords are stored as salted scrypt hashes; plaintext passwords are never stored.
- Coach bearer tokens expire after 12 hours.
- Athlete, notes, sessions, camps and workout-log access is scoped to the authenticated coach ID.
- A coach cannot read, update or delete another coach's athlete by guessing its ID.
- App-state collection replacement is scoped to the current coach workspace.
- Akiles continues to authenticate server-to-server using the existing `AKILES_INTEGRATION_KEY` contract. Existing invitation, relationship, assigned-workout and coach-note routes are retained.
- The existing first-coach registration migration assigns legacy pilot records to the first created coach account. Protect the signup code and create the intended owner account first.

## Data migration and backup

On startup, the API adds missing ownership columns to existing tables and labels pre-authentication records as `legacy`. The first coach account claims those legacy rows. This is an additive migration; it does not delete the SQLite database. **Before deploying over an existing production database, stop writes and take a complete backup of the database file.** Keep the original backup until the migrated application has been verified.

## CI

`.github/workflows/ci.yml` runs on pushes to `main`, pull requests and manual dispatch. It:

- installs locked dependencies using `npm ci`;
- builds/typechecks the backend and frontend;
- runs API tests covering authentication, private coach workspaces, app-state separation, CORS and the Akiles integration-key contract.

The tests use a temporary SQLite database and CI-only secrets.

## Production deployment

`.github/workflows/deploy.yml` is manual-only and first calls the CI workflow. Configure a GitHub environment named `production` and add required reviewers before using it.

Required GitHub configuration:

- Secret `RENDER_DEPLOY_HOOK`
- Secret `VERCEL_DEPLOY_HOOK`
- Repository variable `KYRON_API_HEALTH_URL`, e.g. `https://your-kyron-api.onrender.com/api/health`

The workflow deploys Render first, waits for the API health endpoint, then triggers Vercel. It does not create Render disks, configure service environment variables, set Vercel build variables, or create deployment hooks automatically.

## No paid vendor dependency added

Phase 0 uses the existing Render/Vercel deployment model, SQLite, GitHub Actions and Node packages. No paid authentication, monitoring, queue or database vendor has been introduced. See `RENDER-DEPLOYMENT.md` for the paid Render/Vercel setup and `PRODUCTION-OPERATIONS.md` for persistence, backups and optional paid services.

## Career Passport (Phase 1)

The authenticated coach can open **Career Passport** in the sidebar to maintain a professional headline, discipline, experience, specialties, qualifications, achievements and contributions. New records are `self_reported`. Sharing is private by default and uses a named recipient, selected scopes, a 1–90 day expiry and a revocable one-time bearer token. See the ecosystem release's `PHASE1-CAREER-PASSPORT.md` for the API contract and Areté integration plan.
