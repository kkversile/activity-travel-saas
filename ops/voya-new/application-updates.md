# Application update operations

The frontend checks the release marker at its Vite base path when it starts, once a minute while visible, and when the browser resumes, regains focus or reconnects. Hosted builds use the deployment commit SHA in the running JavaScript, the HTML and `/voya/release.txt`. The marker changes after API readiness and public HTML verification. The browser checks that the current route serves the advertised release before showing the notice and again before refreshing. It then reloads that route using the browser’s existing session.

## Activate after approval

Use the approved release checkout on the demo host as an operator with sudo. This is the HTTPS vhost currently including `/etc/nginx/snippets/voya-public-cutover.conf`. Check its effective `add_header` directives first. Keep any existing security headers at their effective scope. On Nginx 1.24, adding `add_header` at a child scope replaces the inherited set. If the vhost inherits security headers from `http`, repeat the effective declarations at server scope beside the cutover include before validation. If the vhost already declares them, keep those declarations. Keep the installed TLS configuration and restricted deployment account.

```bash
set -euo pipefail
cd /path/to/approved/activity-travel-saas
sudo nginx -t
curl -fsSI https://demo.dhisoft.in/voya/
curl -fsSI https://demo.dhisoft.in/voya-old/
backup="$(sudo mktemp -d /root/voya-update-backup.XXXXXXXX)"
sudo cp -a /usr/local/sbin/voya-demo-deploy "$backup/voya-demo-deploy"
sudo cp -a /etc/nginx/snippets/voya-public-cutover.conf "$backup/voya-public-cutover.conf"
if sudo test -f /etc/nginx/conf.d/voya-frontend-cache.conf; then
  sudo cp -a /etc/nginx/conf.d/voya-frontend-cache.conf "$backup/voya-frontend-cache.conf"
fi
curl -fsS https://demo.dhisoft.in/voya/release.txt | sudo tee "$backup/previous-sha"
printf 'Record this backup directory for rollback: %s\n' "$backup"

bash -n ops/voya-new/deploy-demo.sh
sudo install -o root -g root -m 0644 ops/voya-new/nginx-frontend-cache.conf /etc/nginx/conf.d/voya-frontend-cache.conf
sudo install -o root -g root -m 0644 ops/voya-new/nginx-locations.conf /etc/nginx/snippets/voya-public-cutover.conf
sudo nginx -t
sudo systemctl reload nginx

# Atomically replace the installed command used by the existing SSH forced command.
sudo install -o root -g root -m 0755 ops/voya-new/deploy-demo.sh /usr/local/sbin/.voya-demo-deploy.next
sudo mv -fT /usr/local/sbin/.voya-demo-deploy.next /usr/local/sbin/voya-demo-deploy
```

If vhost edits were required to retain inherited headers, back up the edited vhost file before installation and restore it along with the two Nginx files during configuration rollback. Finish the header checks below before approving the merge. The next approved `main` merge triggers the existing **Deploy Voya to demo** workflow. The workflow can also be dispatched from an authorized release checkout.

```bash
git fetch origin main
expected_sha="$(git rev-parse origin/main)"
gh workflow run deploy-voya-demo.yml --ref main --repo kkversile/activity-travel-saas
gh run list --workflow deploy-voya-demo.yml --commit "$expected_sha" --event workflow_dispatch --limit 1 --repo kkversile/activity-travel-saas
read -r -p 'Workflow run ID: ' run_id
gh run watch "$run_id" --exit-status --repo kkversile/activity-travel-saas
```

Use the automatic run or dispatch a run when needed. The workflow deploys the SHA it checked out. If `main` advances during dispatch, use the SHA shown on the actual run for verification. GitHub Actions sends the two app directories and the SHA to the forced command. It cannot update the host script. The new script supports older source archives, so installation may precede the feature merge. If an old host script builds the feature source without `VOYA_RELEASE_ID`, that build leaves polling inactive. Rebuild after installing the new script to activate polling. A browser still running a pre-feature bundle starts checking after it next loads a versioned build.

## Verify the hosted deployment

Use the SHA from the approved workflow. Expect `200` and `no-cache, no-store, must-revalidate` on the shell, vendor/admin/agent deep links and the marker. The ready API should preserve its own cache policy. JavaScript and CSS emitted with content hashes should return `200` and `public, max-age=31536000, immutable`. A missing asset should return `404` without `immutable`.

```bash
set -euo pipefail
origin=https://demo.dhisoft.in
read -r -p 'Approved deployed commit SHA: ' expected_sha
test "$(curl -fsS "$origin/voya/release.txt?verify=$(date +%s)")" = "$expected_sha"
for path in /voya/ /voya/release.txt /voya/vendor/products /voya/admin/dashboard /voya/agent/dashboard /voya/api/health/ready; do
  curl -fsS -D - -o /dev/null "$origin$path"
done
curl -fsS "$origin/voya/" | grep -F "name=\"voya-release\" content=\"$expected_sha\""
while IFS= read -r asset; do
  curl -fsS -D - -o /dev/null "$origin$asset"
done < <(curl -fsS "$origin/voya/" | grep -Eo '/voya/assets/[^" ]+\.(js|css)')
curl -sS -D - -o /dev/null "$origin/voya/assets/missing-ABCDEF12.js"
curl -sS -D - -o /dev/null "$origin/voya/missing.css"
curl -sS -D - -o /dev/null "$origin/voya-new/vendor/products?verify=1"
curl -fsS -D - -o /dev/null "$origin/voya-new/api/health/ready"
curl -fsS -D - -o /dev/null "$origin/voya-old/"
```

Expect `/voya-new/vendor/products?verify=1` to redirect to `/voya/vendor/products?verify=1`. Compare the security headers and legacy results with the pre-activation responses. If an edge proxy or CDN fronts the host, check the same URLs through it and verify its HTML and marker rules honor `no-store`. Check `Age`, `Via` and any provider-specific cache response headers. Compare against an approved direct origin request if the edge and origin may differ.

Use the isolated test below for the missing-marker case. It requests the exact `/voya/release.txt` location after removing the marker from a temporary test directory and expects a `404` with `no-store`. The live marker stays available throughout hosted verification.

## Verify two releases on an isolated system

Use a loopback-only API with a dedicated test database, a vendor login and an existing unpublished product whose name starts with `QA `. Export `VOYA_UPDATE_VENDOR_PASSWORD` privately and set `VOYA_UPDATE_VENDOR_EMAIL` if it differs from `vendor@voya.demo`. Use Node 22+, Nginx and Python with the existing Playwright acceptance dependencies. Build both releases from the approved checkout with disposable preview credentials and `/voya/api` in the test build environment. The CLI also takes a standalone build compiled for `/`.

```bash
# Run from the repository root after npm ci in activity-saas-frontend.
repo="$PWD"
stage="$(mktemp -d)"
cd activity-saas-frontend
VOYA_RELEASE_ID=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa npm run build:demo -- /path/to/isolated-demo-build.env "$stage/a"
VOYA_RELEASE_ID=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb npm run build:demo -- /path/to/isolated-demo-build.env "$stage/b"
VITE_BASE_PATH=/ VITE_API_BASE_URL=/api npm run build -- --outDir "$stage/standalone"
cd "$repo"
read -r -p 'Unpublished local QA product ID: ' product_id
python ops/voya-new/verify-app-update.py --nginx "$(command -v nginx)" \
  --a "$stage/a" --b "$stage/b" --standalone "$stage/standalone" \
  --api-port 4491 --product "$product_id" --webkit
```

Install Playwright WebKit with `python -m playwright install webkit` for iPhone WebKit emulation. Hosted cache and routing checks, standalone cache checks, desktop Chrome, Android Chrome emulation and iPhone WebKit emulation use the same local API. The browser checks sign in, open the existing draft with a query string and fragment, make a temporary edit, verify Refresh now is disabled, restore the original field value and save the draft. They refresh to B, confirm the session and URL survive, then repeat the refresh after publishing A. The automated test uses the desktop clock to advance the polling timer and dispatches a mobile browser restoration event in emulation.

Use `--heic /path/to/fixture.heic` to also verify photo preview, crop controls and malformed HEIC handling. The test dismisses the previews before upload.

For device verification after an approved release, repeat the flow with a dedicated QA draft on Android Chrome and iOS Safari. Background and reopen the browser, confirm the notice remains readable at mobile width, and confirm the draft editor stays available while Refresh now is disabled. Use the isolated two-release environment for edits and rollback. In demo, use read-only deep links and the available test release to verify that the browser restores the route and session. Leave the draft unpublished.

## Roll back

The deploy script restores the previous HTML, marker and API files if publication fails. For a rollback after a successful deployment, redeploy the last known good commit with the same restricted SSH forced command. Confirm the old application remains compatible with migrations already applied. The retained static assets protect open tabs while the rollback builds.

Run from a trusted release checkout with an authorized restricted key and a pinned known-hosts file already provisioned. Obtain the prior SHA from the operator backup or the corresponding successful workflow.

```bash
set -euo pipefail
read -r -p 'Previous approved commit SHA: ' previous_sha
[[ "$previous_sha" =~ ^[0-9a-f]{40}$ ]]
git fetch origin main
git merge-base --is-ancestor "$previous_sha" origin/main
git archive --format=tar.gz "$previous_sha" -- activity-saas-backend activity-saas-frontend |
  ssh -T -i "$VOYA_DEPLOY_KEY_FILE" -o BatchMode=yes -o IdentitiesOnly=yes \
    -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$VOYA_DEPLOY_KNOWN_HOSTS" \
    -o ConnectTimeout=20 -o ServerAliveInterval=20 -o ServerAliveCountMax=6 \
    voya-demo-ci@189.72.156.212 "deploy $previous_sha"
test "$(curl -fsS https://demo.dhisoft.in/voya/release.txt)" = "$previous_sha"
curl -fsS https://demo.dhisoft.in/voya/api/health/ready
```

Keep the new host and Nginx configuration when rolling back just the application. If host configuration itself needs undoing, use the backup on the demo host during a deployment-free window. Restore any vhost file edited during activation before testing Nginx.

```bash
set -euo pipefail
backup=/root/voya-update-backup.RECORDED
sudo install -o root -g root -m 0755 "$backup/voya-demo-deploy" /usr/local/sbin/.voya-demo-deploy.restore
sudo mv -fT /usr/local/sbin/.voya-demo-deploy.restore /usr/local/sbin/voya-demo-deploy
sudo cp -a "$backup/voya-public-cutover.conf" /etc/nginx/snippets/voya-public-cutover.conf
if sudo test -f "$backup/voya-frontend-cache.conf"; then
  sudo cp -a "$backup/voya-frontend-cache.conf" /etc/nginx/conf.d/voya-frontend-cache.conf
else
  sudo rm -f -- /etc/nginx/conf.d/voya-frontend-cache.conf
fi
sudo nginx -t
sudo systemctl reload nginx
curl -fsS https://demo.dhisoft.in/voya/api/health/ready
```

Rolling back the host configuration also restores the previous cache policy. Keep it in place only if needed to recover service. The deployment script continues to retain old static assets. Review repeated update alerts against the current marker, route HTML and edge headers before retrying a refresh.
