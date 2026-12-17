# VOYA Vendor Platform

NestJS 11, Prisma 6 and PostgreSQL backend in activity-saas-backend; React and Vite frontend in activity-saas-frontend. Use Node.js 22 or newer. PostgreSQL 15 and 16 are covered by release rehearsal.

## Local setup

Install each project with npm ci. Copy each .env.example to .env and configure your local database, JWT and encryption secrets. Never point local setup, seeding or verifiers at the live demo.

From the backend, run `npm run prisma:generate`. For a new empty database, follow the [fresh migration runbook](docs/RELEASE_READINESS_OPERATIONS.md#database-paths) and use `npm run db:migrate:fresh`. It runs the original SQL in dependency order. A bare Prisma deploy from empty still sorts Phase 11.1 before Phase 11. Existing installations continue to use `npx prisma migrate deploy`. Never reset an existing database or edit applied migrations.

For a fresh, disposable database only, set NODE_ENV=development or NODE_ENV=demo, set DEMO_PASSWORD and use the same ONBOARDING_ENCRYPTION_KEY as the local API. Run npm run prisma:seed. Any existing tenant or user skips the entire seed, preserving credentials, vendor data and review decisions. Never seed a shared or production database.

Blue Mountain Adventures opens directly on the dashboard. The business identity, contacts with working hours, location, KYC samples and assigned INR account are fictional. The weekly settlement preference stays inactive and requires review. Payout examples are simulated. No agreement is signed or transfer requested.

Start the backend with npm run start:dev (API http://localhost:4007/api, Swagger /api/docs), and frontend with npm run dev (http://localhost:3007). Frontend local configuration uses VITE_API_BASE_URL=http://localhost:4007/api.

## Verification and handover

- Backend: npm test, npm run build, npm run test:operations, npm audit.
- Frontend: npm test, npm run build, node scripts/check-build-budget.mjs, npm audit.
- [Operations, guarded staging commands, storage and recovery](docs/RELEASE_READINESS_OPERATIONS.md).
- [Client UAT and acceptance worksheet](docs/RELEASE_READINESS_UAT.md).
- [19 November implementation and verification report](docs/RELEASE_READINESS_REPORT_2026-11-19.md).
- [Approved live deployment, fresh backups and verification](docs/RELEASE_READINESS_LIVE_DEPLOYMENT_20261119.md).

Staging scripts have explicit loopback DB guards and create synthetic data. Deployment and live database changes require separate approval.
