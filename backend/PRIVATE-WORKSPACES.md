# Kyron private coach workspaces

## Behaviour

- Coaches register and sign in with `POST /api/auth/register` and `POST /api/auth/login`.
- Registration requires the backend-only `COACH_SIGNUP_SECRET`; never expose it through a `VITE_*` variable.
- Both endpoints return a 12-hour bearer token. `GET /api/auth/me` validates the session.
- The frontend keeps the token in tab-scoped `sessionStorage`, attaches it through a shared API helper, and clears the session on a 401 or explicit sign-out.
- Every Kyron athlete, coach note, session, camp, and workout-log request requires `Authorization: Bearer <coach-token>`.
- Workspace ownership is derived from the verified token. A client cannot choose or override `owner_id`.
- Requests for another coach's athlete/session return `404`; list and collection reads only return the signed-in coach's records.
- Akiles server-to-server requests continue to use the existing `AKILES_INTEGRATION_KEY`. Athlete-to-coach relationships resolve the owning coach, and assigned workouts and notes are filtered to that coach's workspace.
- Public competition data remains shared and is not treated as private coach data.

## Frontend compatibility requirement

The Kyron frontend must persist the returned token for the signed-in coach and attach it as a bearer token to:

- `/api/athletes/**`
- `/api/app-state/**`
- `/api/integrations/onboarding-invitations` (POST)
- `/api/integrations/athletes/:athleteId/workouts` (GET)
- `/api/integrations/training-sessions/:sessionId/complete` (POST)

The included Kyron frontend implements the login/register flow and authenticated API helper for these routes. This backend archive intentionally does not alter the frontend.

## Existing data migration

The first coach account created against an existing database claims the old pilot workspace. Later coach accounts start with empty workspaces. The migration adds `owner_id` columns with a legacy default and does not delete records. Back up the Render persistent disk before deploying. Do not create the first coach account until the intended owner of the existing pilot data is ready to claim it.

## Environment

Set a unique `JWT_SECRET` of at least 32 characters in the Kyron Render service. Keep the existing `AKILES_INTEGRATION_KEY` identical in both backends. Continue setting `CORS_ORIGIN`, `DATA_DIR`, and `INGESTION_SECRET` as described in `.env.example`.

## Verification

Run `npm ci`, `npm run build`, then the existing API tests. Add two-coach integration tests before public rollout: create coach A and B, create private athletes/sessions/notes under each, and assert neither token can list, read, update, delete, complete, or retrieve the other's records. Also verify Akiles can only receive the assigned athlete's sessions and notes using the existing integration key.
