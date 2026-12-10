# Voya New demo

The React frontend is served at `/voya-new/`. Its NestJS API uses `/voya-new/api/`. Source lives on the `codex/voya-new` branch. Each environment has its own PostgreSQL 16 database, upload directory, signing keys and review accounts.

| Component | Local acceptance | Hosted demo |
| --- | --- | --- |
| React | Vite on 3307 | Nginx serves `/srv/voya-new/web/voya-new` |
| NestJS | 4407 | `voya-new-api.service` on loopback 4417 |
| PostgreSQL | `voya_new_local` | `voya_new` in `voya-new-postgres` |
| Database listener | Loopback 55437 | Loopback 55437 |
| Backend environment | `activity-saas-backend/.env` | `/etc/voya-new/api.env` |
| Uploads | Configured by `STORAGE_ROOT` | `/srv/voya-new/storage` |

## Build and deploy

Use `npm ci` and `npm run build` in each app. Build the hosted demo frontend with `npm run build:demo -- /etc/voya-new/public-demo-build.env`. The build configuration points at `/voya-new/api` and supplies the four public preview accounts for the sign-in shortcuts. The hosted preview accounts are distinct from the private review accounts. Regular builds use the default Voya New base path and omit the shortcuts. On the demo host, use Node from `/opt/node-v22.23.5-linux-x64/bin`. The backend checkout is under `/srv/voya-new/release/activity-saas-backend`. Install its Linux dependencies, generate Prisma Client, build and restart `voya-new-api.service`. Publish the new frontend assets before replacing its index file. The two configuration files in this directory record the installed service and Nginx locations.

The initial database uses the repository's empty-database bootstrap. Subsequent schema revisions use Prisma migrations targeted at the new database. The demo seed and `scripts/prepare-voya-new-demo.cjs` provision synthetic tenants, an approved vendor and demo agent commercial terms. Live supplier and payment credentials are outside this deployment.

## Acceptance checks

Run `verify-flow.py` with Python, Playwright, Pillow and Chrome. Set `VOYA_NEW_VENDOR_PASSWORD` and `VOYA_NEW_ADMIN_PASSWORD` privately. Choose the hosted target with `VOYA_NEW_URL=https://demo.dhisoft.in/voya-new` or use the local default. Set `VOYA_NEW_RESULT` to a file path to capture the created product ID. Each run creates a labeled QA product.

On the corresponding backend, run `node --env-file=<backend-env> scripts/verify-voya-new-sale.cjs <product-id>` with the vendor, admin and agent test passwords in their respective `VOYA_NEW_<ROLE>_PASSWORD` variables. This continues the review of that product, activates the demo agent channel, books one traveller and checks the voucher in twice to verify that redemption is idempotent. The script accepts only the dedicated Voya New databases and QA product names.

For a release check, compare the original portal's index digest and API process ID before and after deployment. Check both portals' HTTP readiness endpoints and load a deep link under `/voya-new/vendor/products/`.
