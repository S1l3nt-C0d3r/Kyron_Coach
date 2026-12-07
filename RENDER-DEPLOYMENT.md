# Kyron production deployment — Render + Vercel

This repository is configured for a **paid Render web service (0.5 CPU, 512 MB plan) with a 1 GB persistent disk** and a Vercel-hosted frontend. The paid Render service is required because Kyron stores its operational data in SQLite. A free Render web service has an ephemeral filesystem and cannot provide the persistent disk Kyron needs.

## Critical: protect the current database first

**Do not redeploy, restart, or change the current free Render service until you have confirmed whether its existing SQLite database still exists and have exported a backup.** A free Render filesystem is ephemeral. If the service has already restarted, spun down, or been redeployed, its previous local SQLite data may already be unavailable. This release does not claim to recover missing data.

If you have a working copy of the current database, use the backend backup script while the service is not receiving writes:

```bash
cd backend
DATA_DIR=/path/to/current/data npm run backup
```

Keep the resulting backup outside the Render instance. Do not put the only backup on the same persistent disk as the live database.

## Configure the paid Render service

1. Push this repository to the GitHub repository used by your Render service.
2. In Render, create or update the service using the repository's `render.yaml` Blueprint. Review the plan and region before applying it; the Blueprint selects the paid `starter` plan in Singapore and provisions a 1 GB disk mounted at `/var/data`.
3. Confirm the service has `DATA_DIR=/var/data` and that the disk is attached to this web service.
4. Configure `CORS_ORIGIN` to the exact production Kyron Vercel origin, without a trailing slash. Add any additional exact production origins as comma-separated values.
5. Set `AKILES_INTEGRATION_KEY` to the exact same value configured in Akiles. Do not rotate it independently on one app.
6. Preserve the existing `KYRON_COACH_ID` value if the Akiles connector already uses a specific coach ID. If unset, the first coach registration uses `kyron-primary-coach`.
7. Store the generated `JWT_SECRET`, `COACH_SIGNUP_SECRET`, and `INGESTION_SECRET` securely. Share the coach signup code only with coaches you intend to invite. Never put it in Vercel variables.
8. Confirm the Render health check returns `{"status":"ok"}` at `/api/health`.

The Blueprint uses `npm ci && npm run build` and `npm start`, which runs compiled JavaScript from `dist/index.js`.

## Configure Vercel

- Keep the frontend on the Vercel free tier for now.
- Set the project root directory to `frontend`.
- Build command: `npm run build`.
- Output directory: `dist`.
- Set `VITE_API_URL` to the Render API origin, without a trailing `/api` (for example, `https://your-kyron-api.onrender.com`).
- Redeploy the frontend after changing `VITE_API_URL`.

## Configure GitHub Actions

Create a GitHub environment named `production`, add required reviewers, and configure:

- Secret `RENDER_DEPLOY_HOOK`
- Secret `VERCEL_DEPLOY_HOOK`
- Repository variable `KYRON_API_HEALTH_URL`, set to the full Render `/api/health` URL

The deploy workflow is manual-only. It runs CI first, deploys the backend, waits for health, and then triggers the frontend deployment. It does not create Render resources or Vercel environment variables; those are configured in their dashboards/Blueprint.

## First coach account and data migration

- The first successful coach registration claims legacy rows in the existing SQLite schema. Register the intended owner account first.
- If a previous coach account already exists in the migrated database, do not register a duplicate owner account. Use the existing login.
- Confirm athlete counts, notes, sessions, camps, workout logs, and Akiles invitation/relationship flows before inviting more coaches.
- Test with two coach accounts and verify that one cannot read or mutate the other's athletes or collections.

## Backups and operations

Run `npm run backup` from `backend` to create a consistent SQLite backup using SQLite's online backup API. Copy backups off the Render disk and test restoration periodically. The included script is manual; it does not create an offsite backup schedule. The Render persistent disk is primary storage, not a backup.
