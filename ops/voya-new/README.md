# Voya New demo

The current portal is served at `/voya/` on demo.dhisoft.in and its NestJS API uses `/voya/api/`. The original portal is archived at `/voya-old/` with its existing API and database. Links using `/voya-new/` redirect to the current portal. Requests to `/voya-new/api/` and `/voya-new/assets/` continue to work directly. GitHub Actions deploys this portal when changes land on `main`. Each environment has its own database, upload directory, signing keys and review accounts.

| Component | Local acceptance | Hosted demo |
| --- | --- | --- |
| React | Vite on 3307 | Nginx serves `/srv/voya-new/web/voya` |
| NestJS | 4407 | `voya-new-api.service` on loopback 4417 |
| PostgreSQL | `voya_new_local` | `voya_new` in `voya-new-postgres` |
| Database listener | Loopback 55437 | Loopback 55437 |
| Backend environment | `activity-saas-backend/.env` | `/etc/voya-new/api.env` |
| Uploads | Configured by `STORAGE_ROOT` | `/srv/voya-new/storage` |

## Build and deploy

See the [application update runbook](application-updates.md) for the host-script activation, cache checks, two-release browser test and rollback commands.

The Deploy Voya to demo workflow uses the main-only `voya-demo` GitHub environment and its `VOYA_DEMO_DEPLOY_SSH_KEY` secret. The demo host uses a dedicated SSH account with a forced command for the root-owned `/usr/local/sbin/voya-demo-deploy` installed from `ops/voya-new/deploy-demo.sh`. Install changes to that host script before relying on them in Actions. The workflow verifies the published commit at `/voya/release.txt` and checks API readiness after deployment.

Use `npm ci` and `npm run build` in each app. Build the hosted demo frontend with `npm run build:demo -- /etc/voya-new/public-demo-build.env`. Set `VITE_BASE_PATH=/voya/` and `VITE_API_BASE_URL=/voya/api` in that file. It also supplies the four public preview accounts for the sign-in shortcuts. The hosted preview accounts are distinct from the private review accounts. Regular local builds default to `/voya-new/` and omit the shortcuts. On the demo host, use Node from `/opt/node-v22.23.5-linux-x64/bin`. The backend checkout is under `/srv/voya-new/release/activity-saas-backend`. Install its Linux dependencies, generate Prisma Client, build and restart `voya-new-api.service`. Publish the new frontend assets before replacing the index under `/srv/voya-new/web/voya`. The two configuration files in this directory record the service and Nginx locations.

The initial database uses the repository's empty-database bootstrap. Subsequent schema revisions use Prisma migrations targeted at the new database. The demo seed provisions the synthetic tenants and an approved vendor on a fresh database. The optional `scripts/prepare-voya-new-demo.cjs` sets up identifiers, appearance and demo agent commercial terms without changing onboarding decisions. Live supplier and payment credentials are outside this deployment.

## Temporary client preview

On the isolated demo, setting `VOYA_DEMO_PUBLIC_PREVIEW_LOGIN=true` in `/etc/voya-new/api.env` and restarting `voya-new-api.service` permits the two configured staff preview accounts to use their passwords from any client network. The prefilled shortcuts give **every visitor Admin and Super Admin privileges** in the demo. Use synthetic data only. The API verifies the configured account IDs, preview email addresses, roles and passwords. Other staff still need two-step sign-in.

To end the preview, remove the flag and restart the service. Sessions outside the approved network lose access on their next request. Remove the public prefill settings, rebuild the web app and rotate the preview passwords before repurposing the environment. Keep all demo settings out of production.

## Acceptance checks

Run `verify-editor-v2.py` with Python, Playwright, Pillow and Chrome. Set `VOYA_NEW_VENDOR_PASSWORD` and `VOYA_NEW_ADMIN_PASSWORD` privately. Choose the hosted target with `VOYA_NEW_URL=https://demo.dhisoft.in/voya-new` or use the local default. Set `VOYA_NEW_RESULT` to a file path to capture the created product ID. Each run creates a labeled QA product.

On the corresponding backend, run `node --env-file=<backend-env> scripts/verify-voya-new-sale.cjs <product-id>` with the vendor, admin and agent test passwords in their respective `VOYA_NEW_<ROLE>_PASSWORD` variables. This continues the review of that product, activates the demo agent channel, books one traveller and checks the voucher in twice to verify that redemption is idempotent. The script accepts only the dedicated Voya New databases and QA product names.

For a release check, compare the original portal's index digest and API process ID before and after deployment. Check both portals' HTTP readiness endpoints and load a deep link under `/voya-new/vendor/products/`.

## Vendor storefront, social and support

The growth migrations add storefront drafts and published snapshots, merchant payment
attempts, provider connections and delivery jobs, and support conversations. `VENDOR_WEBSITE`
is a separate direct booking channel. Successful payments create a canonical booking and
allocate the held slot. The vendor receives payment through their own Razorpay account.
The sale does not create a Voya settlement. The first checkout release supports dated,
instant-confirmation INR sessions. Existing support staff can review and resolve vendor
requests from Support tickets. Finance sees payment tickets.

### Hosted setup

- To enable the five Step 2 **Improve with AI** controls, configure
  `AI_LISTING_REWRITE_ENABLED=true`, `AI_PROVIDER=openai`, the private `OPENAI_API_KEY`
  and Voya's approved `OPENAI_MODEL` in the Voya New API environment. Keep `AI_ACTIVITY_ENABLED=false` when the
  full draft generator should stay disabled. Vendors review and apply each
  suggestion before saving. The service uses the selected field and listing
  context to research the venue and shows the vendor its sources.

- Set `VOYA_NEW_PUBLIC_URL` to the HTTPS portal base. The demo uses
  `https://demo.dhisoft.in/voya` and the shared address is `/voya/site/<slug>`.
- A workspace owner connects their vendor-owned Razorpay key ID and secrets in My
  website. Add the displayed webhook to that merchant account for `payment.captured`.
  The owner can alternatively connect Cashfree with their client ID and secret, or PayU
  with their merchant key and salt. Each connection uses the selected test or live
  environment. Allow the storefront hostname in the Cashfree merchant dashboard.
  PayU must be able to POST to the HTTPS portal at
  `/voya/api/storefront/payu/<gateway-id>/return`. Existing orders and refunds keep
  their original merchant connection after switching providers.
  Enable automatic capture in Razorpay. Set `VENDOR_WEBSITE_ALLOW_LIVE_PAYMENTS=true`
  only for an environment approved to accept live transactions. Confirmed website
  cancellations use the original merchant account and the saved booking policy.
  Vendors can offer weather rescheduling. The guest can make their choice from the
  original checkout session or the private manage-booking link. Finance can reconcile
  a failed or ambiguous refund.
- Configure `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, and the provider's `SMTP_PORT`
  on the Voya New API to send guest confirmations. Set `SMTP_FROM_EMAIL` to a verified
  sender if it differs from `SMTP_USER`. Delivery uses TLS and queues when SMTP is
  unavailable. New confirmed website payments send a reusable private link valid for
  90 days after the original activity date, or 90 days after purchase if later.
  The guest opens it on any device to see the booking, download its current voucher,
  cancel under the saved policy, track a refund, or resolve a weather offer.
- Configure `VOYA_META_APP_ID` and `VOYA_META_APP_SECRET` for Facebook Pages and
  Instagram professional accounts linked to Pages. Use `VOYA_META_GRAPH_VERSION` if the
  reviewed app uses a different supported version. Configure `VOYA_GOOGLE_CLIENT_ID` and
  `VOYA_GOOGLE_CLIENT_SECRET` for Google Business Profile and YouTube. Set
  `VOYA_YOUTUBE_PUBLIC_UPLOADS=true` after the Google project is allowed to upload
  public videos. The hosted `VOYA_SOCIAL_CALLBACK_BASE_URL` preserves existing registrations.
  Register one exact callback per provider at
  `/voya-new/api/vendor/social/oauth/<provider>/callback` with provider values
  `FACEBOOK`, `INSTAGRAM`, `GOOGLE_BUSINESS`, and `YOUTUBE`. Provider credentials stay
  encrypted in the dedicated database. Enable the provider APIs and get the scopes
  approved in the provider consoles before accepting real accounts.
- If a social delivery enters Needs review, check the account for the post before
  scheduling again. Voya shows the confirmed provider reference when one is available.
  For Razorpay Refund review, reconcile the payment reference in the merchant account
  before attempting another refund.

- Before publication, the website checks upcoming bookable calendar departures
  against comparable published Agent and OTA channel rates. The vendor sees the
  affected activity, plan, departure, party and prices. Drafts remain saveable.
  The check uses representative eligible parties and ticket categories. Checkout
  compares the exact selection and keeps the highest comparable price, including
  changes made after publication. Private agent pricing is outside the comparison.
  Optional add-ons are priced separately. Quotes are rechecked before payment and
  after capture.
- A dated commission boost adds a relevance signal, controlled by
  `VENDOR_COMMISSION_RANK_WEIGHT` (default 0.25 points per percentage point).
  An eligible agent quote passes through the extra commission after applying the
  vendor-funded discount, subject to the vendor floor and available Voya margin.
- Autopilot plans from verified live activities with available departures. The
  owner controls the time, destinations and approval mode. Google Business Profile
  and YouTube use approval before scheduling. Optional AI drafts use Groq when
  `VENDOR_SOCIAL_AI_ENABLED=true` and `GROQ_API_KEY` are configured. AI drafts
  always require review.

### Vendor website addresses

Set `VENDOR_WEBSITE_FRONTEND_INDEX` to the absolute deployed frontend `index.html`
and `VENDOR_WEBSITE_DOMAIN` to the base domain for free websites. Point
`*.<base domain>` and `sites.<base domain>` at the storefront edge. The example
`Caddyfile.vendor-websites` runs on a separate listener or host from the main
portal web server. When that edge is on a separate host, adjust the API upstream
and mount or sync the published frontend assets. The API must remain private to
the portal and the edge. Caddy obtains certificates only for published vendor
subdomains and custom domains that have both the requested CNAME and ownership TXT
record. Set `VOYA_WEBSITE_ACME_EMAIL` on the edge. Without this setup, the shared
`/voya/site/<slug>` URL continues to work.

Use `GOOGLE_PLACES_API_KEY` for server-side rating and review counts and
`GOOGLE_MAPS_EMBED_PUBLIC_KEY` for embedded maps. Restrict the public key to
the Maps Embed API and the published storefront origins. Set
`VENDOR_WEBSITE_AI_ENABLED=true` with `GROQ_API_KEY` for SEO suggestions.
Use `VENDOR_WEBSITE_AI_PROVIDER=openai` to use the portal's `OPENAI_API_KEY`
and `OPENAI_MODEL`. The suggestion uses only the public business name, city
and selected activity names.
Without AI configuration, the editor uses a suggestion drawn from the verified
business profile and selected activities.

### Isolated acceptance

Apply the migrations to `voya_new_local`, start fixture providers with
`node ops/voya-new/vendor-growth-fixtures.cjs`, and start the API with
`VENDOR_GROWTH_TEST_ORIGIN=http://127.0.0.1:4767` and
`VOYA_NEW_PUBLIC_URL=http://127.0.0.1:3311/voya-new`. Serve Vite on 3311. Run
`node --env-file=.env scripts/verify-voya-new-growth.cjs` from the backend after
seeding an instant QA product. Fixture settings are rejected in production and outside
the dedicated acceptance database. The acceptance run uses synthetic accounts and
does not contact live providers.

The seeded Sunrise Trek can exercise the website without the extra growth QA product.
Run `node --env-file=.env scripts/verify-midnight-website.cjs RAZORPAY` from
the backend, then repeat for `CASHFREE` and `PAYU`. With the website domain
and built index configured, the script also checks DNS ownership and public metadata.
It checks merchant capture, duplicate callbacks, cancellation and refund using the
loopback providers. Use real sandbox merchant accounts and a publicly reachable
HTTPS callback to verify provider-hosted checkout before production activation.

- [Razorpay Standard Checkout](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps)
- [Meta Page publishing](https://developers.facebook.com/docs/graph-api/reference/page/feed/)
- [Instagram content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)
- [Google Business Profile OAuth](https://developers.google.com/my-business/content/implement-oauth)
- [YouTube public upload requirements](https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits)
