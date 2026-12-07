# Kyron Phase 0 deployment checklist

## Before touching production

- [ ] Confirm the current Render service has a persistent disk mounted.
- [ ] Take and download a backup of the current `kyron-coach.sqlite` database and `competitions.json` from the existing `DATA_DIR`.
- [ ] Preserve the existing `KYRON_COACH_ID` value so the Akiles relationship mapping remains stable.
- [ ] Generate new, independent `JWT_SECRET`, `COACH_SIGNUP_SECRET`, `INGESTION_SECRET` and `AKILES_INTEGRATION_KEY` values. If rotating the integration key, update the Akiles Render service to the exact same new value before testing the connector.
- [ ] Record the exact production Vercel origin for `CORS_ORIGIN` (no trailing slash).

## Render backend

- [ ] Set the service root directory to `backend`.
- [ ] Build command: `npm ci && npm run build`.
- [ ] Start command: `npm start`.
- [ ] Set `DATA_DIR` to the mounted persistent disk path, for example `/var/data`.
- [ ] Configure all required environment variables from `backend/.env.example` and the root README.
- [ ] Keep `ENABLE_SCHEDULED_INGESTION=false` for the first rollout.
- [ ] Deploy and verify `/api/health` returns `{"status":"ok",...}`.

## First coach account and data claim

- [ ] Only after verifying the backup, open the frontend and register the intended owner coach first.
- [ ] Enter the private `COACH_SIGNUP_SECRET` invitation code.
- [ ] Confirm the existing pilot athletes, notes and training collections appear in that account.
- [ ] Create a second test coach and verify their workspace starts empty and cannot access the first coach's athlete IDs.

The first account claims existing rows labelled `legacy`; later accounts do not. Do not allow an untrusted person to register first.

## Vercel frontend

- [ ] Set the project root directory to `frontend`.
- [ ] Build command: `npm run build`.
- [ ] Output directory: `dist`.
- [ ] Set `VITE_API_URL` to the Render API origin, with no `/api` suffix.
- [ ] Deploy and test sign-in, sign-out, athlete CRUD, notes, sessions, camps and competitions.

## Akiles connector regression

- [ ] Confirm Akiles and Kyron have the identical `AKILES_INTEGRATION_KEY`.
- [ ] Confirm `KYRON_API_URL` on Akiles points to the Kyron API origin only.
- [ ] Send an Akiles onboarding invitation from an authenticated Kyron coach.
- [ ] Accept the invitation in Akiles.
- [ ] Complete a scheduled Kyron session and verify Akiles receives the assigned workout.
- [ ] Verify coach notes are visible only to the linked athlete account.

## GitHub CI/CD

- [ ] Copy this project into the Kyron GitHub repository, preserving `.github/workflows` and `tests`.
- [ ] Confirm the CI workflow passes on a pull request.
- [ ] Create a GitHub environment named `production` and add required reviewers.
- [ ] Add secrets `RENDER_DEPLOY_HOOK` and `VERCEL_DEPLOY_HOOK`.
- [ ] Add repository variable `KYRON_API_HEALTH_URL` pointing to `/api/health`.
- [ ] Run the manual production deployment workflow only after the environment and secrets are configured.
