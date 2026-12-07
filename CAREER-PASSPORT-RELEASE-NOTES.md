# Kyron Career Passport Release Notes

- Adds coach-owned professional Passport profile and records.
- Adds private-by-default, scoped, expiring and revocable share grants.
- Adds one-time share-token issuance; only SHA-256 token hashes are persisted.
- Adds a read-only public share projection with no-store caching and access logging.
- Preserves the existing Kyron/Akiles connector routes and auth semantics.
- Adds API tests for coach workspace isolation, sharing, and revocation.
- Migration is additive and runs on startup; back up SQLite before deploying.
