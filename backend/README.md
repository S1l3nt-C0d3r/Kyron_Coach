# Kyron Coach API

Node.js 22 + Express 5 + TypeScript API with SQLite persistence and the existing Akiles server-to-server connector.

## Local setup

```bash
cp .env.example .env
npm ci
npm run dev
```

Set distinct local values for `JWT_SECRET`, `COACH_SIGNUP_SECRET`, `AKILES_INTEGRATION_KEY` and `INGESTION_SECRET`. Use the exact same `AKILES_INTEGRATION_KEY` in Akiles. The frontend registration screen asks for the backend-only coach invitation code; never expose it in a `VITE_*` variable.

## Build and run

```bash
npm run build
npm start
```

The production start command runs compiled JavaScript from `dist/index.js`, not the TypeScript development runner.

## Persistence and backup

Set `DATA_DIR` to an absolute persistent-disk path in production. The API refuses to start in production without it. SQLite uses WAL, foreign keys, a busy timeout and full synchronous durability. Before schema upgrades, take a database backup. Run `npm run backup` from this directory to create a consistent SQLite backup under `DATA_DIR/backups`.

## Coach authentication

- `POST /api/auth/register` requires `{ name, email, password, signupCode }`.
- `POST /api/auth/login` requires `{ email, password }`.
- `GET /api/auth/me` validates the current bearer token.
- Coach passwords use salted scrypt hashes; bearer sessions expire after 12 hours.
- Production registration requires a private `COACH_SIGNUP_SECRET`.
- Authentication attempts are rate-limited in-process for the current single-instance pilot.

## Private workspace boundary

Athlete CRUD, coach notes, training sessions, camps and workout logs are scoped to the authenticated coach ID. The client cannot submit or override `owner_id`. The app-state API only reads and replaces the current coach's collections. A coach cannot enumerate or access another coach's athlete records by guessing IDs.

## Akiles connector contract retained

The following routes continue to use the existing `AKILES_INTEGRATION_KEY` server-to-server bearer header where applicable:

- `GET /api/integrations/coaches`
- `GET /api/integrations/onboarding-invitations?email=...`
- `POST /api/integrations/onboarding-invitations/:id/respond`
- `GET /api/integrations/relationship?email=...`
- `POST /api/integrations/workout-completions`
- `GET /api/integrations/assigned-workouts?email=...`
- `GET /api/integrations/coach-notes?email=...`

Coach-originated invitation creation and coach-facing completion/workout-history routes use the coach bearer token. Existing endpoint names and the shared integration-key contract are preserved. Relationship resolution and coach notes/workouts are filtered to the relationship's owning coach.

## Competition ingestion

`POST /api/internal/ingestion/run` remains protected by `INGESTION_SECRET`. Automatic startup and periodic scraping are disabled by default. Set `ENABLE_SCHEDULED_INGESTION=true` only if the source sites' terms and your operational needs permit scheduled fetching; configure `INGESTION_INTERVAL_MINUTES` (minimum 15).

## Production configuration

See the root `README.md`, `PRODUCTION-OPERATIONS.md` and `DEPLOYMENT-CHECKLIST.md` for Render/Vercel environment settings, data migration, backups and deployment steps.
