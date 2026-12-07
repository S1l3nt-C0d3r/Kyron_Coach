# Production operations and service decisions

## Required before production use

1. **Persistent SQLite storage:** Mount a Render persistent disk and set `DATA_DIR` to its mount path. Do not run a production coach workspace on an ephemeral filesystem.
2. **Backups:** Back up the SQLite database file while writes are paused or use SQLite's online backup API. Retain off-instance copies and perform a restore drill. The current source does not configure automated offsite backups.
3. **Secrets:** Rotate any credentials that were ever included in a source ZIP or committed to Git. Set new independent values for `JWT_SECRET`, `COACH_SIGNUP_SECRET`, `AKILES_INTEGRATION_KEY` and `INGESTION_SECRET`.
4. **GitHub approvals:** Add required reviewers to the `production` environment. A workflow environment without reviewers is not an approval gate.
5. **Monitoring:** Configure Render health checks and review application logs. A paid error-monitoring product is not required for the Phase 0 pilot.

## When a paid service becomes worthwhile

- **Render paid instance + persistent disk:** Recommended before real customer data is stored if the current service is on a free/ephemeral tier. This is the highest-priority paid infrastructure decision because data durability matters more than advanced product features.
- **Automated offsite backups:** Prefer a managed backup capability or a scheduled encrypted backup to a separate storage account. This may incur storage/egress costs. Do not treat the Render disk itself as a backup.
- **Redis/Upstash rate-limit store:** Not needed for the current single-instance pilot. Revisit when running multiple API instances because the current authentication rate limiter is process-local.
- **Sentry or equivalent:** Optional after the pilot has active users; not needed to launch Phase 0.
- **Managed PostgreSQL:** Not recommended as a Phase 0 migration. Keep Kyron's existing SQLite architecture for now; Areté can use PostgreSQL as a separate future service.

## Deployment decision selected

The selected direction is to upgrade both Kyron and Akiles from free hosting before production use, starting with Kyron. For Kyron, use a paid Render web service (0.5 CPU, 512 MB plan) with a persistent disk and keep the Vercel frontend free. The repository includes `render.yaml` and `RENDER-DEPLOYMENT.md`. Akiles should receive the equivalent persistent-storage upgrade in its own Phase 0 pass.

**Before any Kyron redeploy:** confirm the current free service database can be exported and retain an off-instance backup. Do not assume a free Render filesystem still contains data after a restart, spin-down or redeploy.
