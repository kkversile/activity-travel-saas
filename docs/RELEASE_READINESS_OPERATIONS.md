# Release operations — 19 November 2026

The subsequent approved release is recorded in [the live deployment report](RELEASE_READINESS_LIVE_DEPLOYMENT_20261119.md), including fresh backup and restore evidence. The checklist below remains the procedure for future approved releases.

## Database paths

**Existing installations:** preserve `_prisma_migrations`. Use `prisma migrate deploy` with existing history, followed by an approved multi-outlet backfill. Never apply the fresh baseline to an existing database. This change introduces no incremental schema migration; the frozen baseline covers all 98 migrations through `20261117100000_multi_outlet_core`.

The later [approved schema-alignment deployment](SCHEMA_ALIGNMENT_LIVE_DEPLOYMENT_20261119.md) adds migration 99. Use the latest complete migration source for subsequent deployments; the frozen baseline still covers only its original 98 files. Production migration commands require the database owner or a controlled migration role. The application's restricted role must not be granted broader privileges merely to run DDL. This deployment used an owner-private CLI workspace and local Unix-socket peer authentication, with no privileged password or application-role escalation. Preserve historical rolled-back attempts; use Prisma's supported rollback resolution only after proving a failed transactional attempt made no schema changes.

### Fresh migration replay

For a new database, use a dedicated empty database with exclusive access during setup. Replay targets the public schema and rejects existing relations, types or routines in any user schema. From `activity-saas-backend`, export an explicit `DATABASE_URL` for that database and generate Prisma Client. For example, with the isolated loopback PostgreSQL 16 target below, run

```powershell
$env:DATABASE_URL='postgresql://voya_local@127.0.0.1:55439/voya_readiness_replay?schema=public'
npm run prisma:generate
npm run db:migrate:fresh -- --expect-database=voya_readiness_replay
npm run db:migrate:fresh -- --expect-database=voya_readiness_replay --apply
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
```

The first call checks the target without writing to it. Both calls use the target restrictions below. A bare `prisma migrate deploy` on empty PostgreSQL hits P3018 because `20260914110000_phase11_1_demand_integrity` needs the enum and table created on September 24. The first deploy uses temporary copies through `20260924100000_phase11_demand_intelligence_core`, deferring only the September 14 demand change. The second uses the full original directory. Prisma runs each SQL file under its original name and records its checksum. The command applies the minimal reference defaults and checks migration status. No demo seed is run.

The two deploys commit separately. If interrupted, preserve the database and inspect migration status and logs. Use a separate empty database to retry a disposable rehearsal. Never reset a populated database, mark a failed migration as applied, or use `--resume-baseline` to recover a replay. After successful setup use ordinary `prisma migrate deploy` for upgrades. The fresh migration workflow tests this path on a disposable database and verifies the enum, foreign key, checksums, constraints and repeat deployment.

### Frozen baseline alternative

The original `npm run db:bootstrap:fresh` remains available for baseline rehearsals. `scripts/bootstrap-fresh-database.cjs` creates the current schema atomically, retains 27 CHECK/exclusion constraints and 15 partial unique indexes, records the covered history using Prisma's supported `migrate resolve --applied`, applies subsequent migrations, and inserts minimal system defaults. Payment collection remains `UNCONFIGURED`; no users, balances or approvals are inserted.

SQL and the manifest under `prisma/baseline/20261119` are frozen release artifacts. Do not regenerate them for future schema changes; add forward migrations. `build-fresh-baseline.cjs` is the historical reconstruction utility, not an application startup command.

The bootstrap requires explicit `DATABASE_URL`, exact `--expect-database`, and `--apply`. Without `--apply`, preflight performs no writes. It rejects non-empty databases. After interruption, `--resume-baseline` works only with the exact provenance marker written by its atomic schema transaction. Investigate a marker mismatch; do not manufacture markers or overwrite checksums.

Default guards allow dedicated loopback role/port pairs `voya_local:55439` and `voya_staging:55445`, with `voya_readiness_` or `voya_outlet_` database names. A separately approved real empty installation additionally requires `--allow-remote-empty-database`. That flag is a safeguard, not deployment approval.

The retained snapshot has one inherited checksum difference (`20261031120000_partner_hub_gap_models`) and line-ending differences. Rehearsal reports these without rewriting history. Use reviewed forward deployments, not `migrate dev/reset` or live rebaselining.

## Reproduce isolated verification

Run PowerShell from `activity-saas-backend`. Dedicated Docker PostgreSQL 16 listens on **127.0.0.1:55439**, user `voya_local`; PostgreSQL 15 uses **127.0.0.1:55445**, user `voya_staging`. These are local containers, not live tunnels. PostgreSQL tools default to `C:/Program Files/PostgreSQL/16/bin`; override with `VOYA_PG_BIN` (snapshot rehearsal uses `PG_BIN`). Create the empty database below once with `createdb` against the dedicated cluster.

```powershell
$env:DATABASE_URL='postgresql://voya_local@127.0.0.1:55439/voya_readiness_clean_20261119?schema=public'
npm run db:bootstrap:fresh -- --expect-database=voya_readiness_clean_20261119 --apply
$env:NODE_ENV='development'
$env:DEMO_PASSWORD='ReadinessLocal@20261119'
$env:STORAGE_ROOT=Join-Path $env:TEMP 'voya-readiness-storage-20261119'
npm run prisma:seed
$env:NODE_ENV='test'
npm run build
node scripts/prepare-readiness-fixture.cjs
npm run verify:release:matrix
npm run verify:readiness:mail
npm run verify:readiness:backup
```

The matrix creates a separate PostgreSQL copy for each phase. Successful copies are dropped; failure copies are retained and named in evidence. Keep clients disconnected from the template during cloning. SMTP checks use an authenticated in-process loopback sink that cannot forward messages. Booking, cancellation, payout and scheduled CSV attachments are checked, with same-day duplicate suppression.

`rehearse-staging-snapshot.cjs --apply` restores `STAGING_SNAPSHOT_FILE`, deploys the outlet migration and runs backfill twice. It compares original records excluding only newly attributed fields. Existing targets require explicit `--reset-staging`; target pairs are hardcoded. `verify-staging-copy.cjs --allow-staging-writes` checks portal/API/report compatibility. The writer mode is needed because an inherited onboarding GET normalizes supplemental data. All financial tables are fingerprinted before/after; external workers and delivery are disabled.

Use `VOYA_REHEARSAL_EVIDENCE_DIR=../outputs/release-readiness-20261119` to retain new evidence without overwriting previous reports. Retained snapshots and reports containing real user data stay private; do not commit or share them with clients. The load verifier requires `npm run serve:readiness` and exercises the dedicated synthetic multi-outlet database. Browser review uses the built frontend via `npm exec vite preview -- --host 127.0.0.1 --port 3007`; `/voya/api` is proxied to the local API on 4007.

## Storage and recovery

Local storage remains the default. Point `STORAGE_ROOT` at a persistent absolute directory mounted across releases, outside the web document root. Back it up consistently with PostgreSQL. Existing relative file keys and authorized file endpoints are preserved.

For S3/Spaces, set `STORAGE_DRIVER=s3`, HTTPS service-origin `STORAGE_S3_ENDPOINT` (no path/query), `STORAGE_S3_BUCKET`, `STORAGE_S3_REGION`, `STORAGE_S3_ACCESS_KEY_ID` and `STORAGE_S3_SECRET_ACCESS_KEY`. Optional `STORAGE_S3_PREFIX` is a validated relative prefix. `STORAGE_S3_FORCE_PATH_STYLE=true` supports compatible services. Misconfiguration fails instead of falling back to local storage. Only loopback emulators may use HTTP; credentials remain server-side.

Use a private bucket with public access blocked and least-privilege GetObject/PutObject/DeleteObject within the prefix. Even product media stay private at bucket level; the existing public-media API controls publication. KYC, fulfilment and voucher files stay authorized. The actual provider's policy/delivery cannot be verified until credentials are available. The Moto rehearsal covers round-trip, concurrent keys and anonymous-read denial.

Changing drivers does not migrate existing files. Before an approved cutover, copy and checksum every referenced `FileAsset.storageKey` to the matching prefix, verify authorized downloads and retain the old storage snapshot. No external storage cutover occurred in this task.

Recovery rehearsal creates a custom-format PostgreSQL dump, restores a new guarded local database and compares all table hashes/counts, including migration/financial history. It also copies and hashes local fixture files. `backup-restore.json` records the private temporary directory and dump SHA. Restore database, storage, configuration and original encryption keys as one consistent recovery set. Preserve `SECRET_ENCRYPTION_KEY` and onboarding encryption configuration securely; the dump alone cannot recover encrypted secrets. Client infrastructure selection is still needed for offsite retention, access controls and scheduled backups.

## Deployment checklist — pending separate approval

1. Review the diff and current live history. Rehearsal used the retained **17 November** snapshot. After approval, take fresh database/storage backups and verify recovery before changes.
2. Install locked dependencies, generate Prisma and build both apps. Preserve configuration, encryption keys, theme and persistent storage. Keep local storage unless a separate cloud cutover is approved.
3. Existing live DB: apply only pending forward migrations, inspect backfill dry-run, apply the approved backfill and repeat for idempotence. Do not use the baseline or demo seed on live.
4. Deploy both applications; smoke auth, approval, existing bookings, outlet isolation, voucher/files, reports, maker/checker and reconciliation. Use labelled sample records, no real transfers.
5. Record release IDs and client acceptance. For app rollback, keep additive DB columns and attribution. Database restore is a separately coordinated recovery decision because it discards later writes; do not issue destructive down-migrations.

No live deployment or database changes were performed in this task.
