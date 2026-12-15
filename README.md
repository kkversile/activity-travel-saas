# VOYA Vendor Platform

NestJS 11, Prisma 6 and PostgreSQL backend in activity-saas-backend; React and Vite frontend in activity-saas-frontend. Use Node.js 22 or newer. PostgreSQL 15 and 16 are covered by release rehearsal.

## Local setup

Install each project with npm ci. Copy each .env.example to .env and configure your local database, JWT and encryption secrets. Never point local setup, seeding or verifiers at the live demo.

From the backend, run `npm run prisma:generate`. For a new empty database, follow the [fresh migration runbook](docs/RELEASE_READINESS_OPERATIONS.md#database-paths) and use `npm run db:migrate:fresh`. It runs the original SQL in dependency order. A bare Prisma deploy from empty still sorts Phase 11.1 before Phase 11. Existing installations continue to use `npx prisma migrate deploy`. Never reset an existing database or edit applied migrations.

For a disposable demonstration DB only, set NODE_ENV=development and DEMO_PASSWORD, then run npm run prisma:seed. On a fresh database the seeded Blue Mountain Adventures vendor is verified and approved, so signing in opens its dashboard directly. Sample documents are marked as demo-only. Bank verification and agreement signing remain separate. Reseeding preserves existing onboarding decisions. The seed resets demo credentials and must never run against a shared or production database. Start the backend with npm run start:dev (API http://localhost:4007/api, Swagger /api/docs), and frontend with npm run dev (http://localhost:3007). Frontend local configuration uses VITE_API_BASE_URL=http://localhost:4007/api.

## Verification and handover

- Backend: npm test, npm run build, npm run test:operations, npm audit.
- Frontend: npm test, npm run build, node scripts/check-build-budget.mjs, npm audit.
- [Operations, guarded staging commands, storage and recovery](docs/RELEASE_READINESS_OPERATIONS.md).
- [Client UAT and acceptance worksheet](docs/RELEASE_READINESS_UAT.md).
- [19 November implementation and verification report](docs/RELEASE_READINESS_REPORT_2026-11-19.md).
- [Approved live deployment, fresh backups and verification](docs/RELEASE_READINESS_LIVE_DEPLOYMENT_20261119.md).

Staging scripts have explicit loopback DB guards and create synthetic data. Deployment and live database changes require separate approval.
