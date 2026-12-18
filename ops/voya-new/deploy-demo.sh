#!/usr/bin/env bash
set -euo pipefail
umask 022

if [[ $# != 1 || ! $1 =~ ^(check|deploy)\ ([0-9a-f]{40})$ ]]; then
  echo 'Expected a check or deploy command with a commit SHA.' >&2
  exit 2
fi
operation="${BASH_REMATCH[1]}"
revision="${BASH_REMATCH[2]}"
root=/srv/voya-new
build_user=voya-demo-ci
node_path=/opt/node-v22.23.5-linux-x64/bin
live_api="$root/release/activity-saas-backend"
live_web="$root/web/voya"
service=voya-new-api.service
public_url=https://demo.dhisoft.in/voya

exec 9>"$root/ci/deploy.lock"
flock 9

work="$(mktemp -d "$root/ci/release.XXXXXXXX")"
chmod 0755 "$work"
rollback_api="$work/previous-api"
release_file="$live_web/release.txt"
api_moved=false
web_changed=false
finish() {
  status=$?
  trap - EXIT
  if (( status != 0 )); then
    if [[ "$web_changed" == true ]]; then
      install -m 0644 "$work/previous-index" "$live_web/.index.rollback"
      mv -fT "$live_web/.index.rollback" "$live_web/index.html"
      if [[ -f "$work/previous-release" ]]; then
        install -m 0644 "$work/previous-release" "$live_web/.release.rollback"
        mv -fT "$live_web/.release.rollback" "$release_file"
      else
        rm -f -- "$release_file"
      fi
    fi
    if [[ "$api_moved" == true ]]; then
      if [[ -e "$live_api" ]]; then mv -T "$live_api" "$work/failed-api"; fi
      mv -T "$rollback_api" "$live_api"
      systemctl restart "$service"
    fi
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap finish EXIT

build() {
  runuser -u "$build_user" -- env -i \
    HOME="$root/ci/login" PATH="$node_path:/usr/bin:/bin" \
    npm_config_cache="$root/ci/login/.npm" NODE_OPTIONS=--max-old-space-size=4096 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 "$@"
}

archive="$work/source.tgz"
head -c $(( 512 * 1024 * 1024 + 1 )) > "$archive"
test -s "$archive"
test "$(stat -c %s "$archive")" -le $(( 512 * 1024 * 1024 ))
install -d -o "$build_user" -g "$build_user" "$work/source"
build python3 - "$archive" "$work/source" <<'PYTHON'
import sys
import tarfile

with tarfile.open(sys.argv[1], "r:gz") as archive:
    members = archive.getmembers()
    if len(members) > 100_000 or sum(member.size for member in members) > 1024**3:
        raise ValueError("Release source exceeds extraction limits")
    archive.extractall(sys.argv[2], members=members, filter="data")
PYTHON

api="$work/source/activity-saas-backend"
web="$work/source/activity-saas-frontend"
install -o "$build_user" -g "$build_user" -m 0600 \
  /etc/voya-new/public-demo-build.env "$work/source/demo-build.env"
(cd "$api" &&
  build npm ci --include=dev --no-audit --no-fund &&
  build npm run prisma:generate &&
  build npm run build &&
  build node --check dist/main.js)
(cd "$web" &&
  build npm ci --include=dev --no-audit --no-fund &&
  build npm run test:demo-build &&
  build env VOYA_RELEASE_ID="$revision" npm run build:demo -- "$work/source/demo-build.env")
# Stamp the legacy HTML on a deliberately deployed older archive so clients
# with the update manager can also refresh into that rollback target.
if [[ -f "$web/scripts/validate-demo-release.mjs" ]]; then
  (cd "$web" && build node scripts/validate-demo-release.mjs dist "$revision")
else
  build python3 - "$web/dist" "$revision" <<'PYTHON'
from pathlib import Path
import sys

dist, revision = Path(sys.argv[1]), sys.argv[2]
index = dist / "index.html"
html = index.read_text(encoding="utf-8")
if html.count("</head>") != 1 or 'name="voya-release"' in html:
    raise ValueError("Could not assign the legacy frontend release")
index.write_text(html.replace("</head>", f'<meta name="voya-release" content="{revision}">\n</head>'), encoding="utf-8")
(dist / "release.txt").write_text(revision + "\n", encoding="utf-8")
PYTHON
fi
build test -s "$api/dist/main.js"
build test -s "$web/dist/index.html"
build grep -q '/voya/assets/' "$web/dist/index.html"
if [[ "$operation" == check ]]; then
  echo "Voya demo build verified for $revision"
  exit 0
fi

# Build output becomes read-only to the SSH account before publication.
chown -hR root:root "$work/source"
chmod -R go-w "$work/source"
test -d "$api" && test ! -L "$api"
test -d "$web/dist" && test ! -L "$web" && test ! -L "$web/dist"
test -f "$web/dist/index.html" && test ! -L "$web/dist/index.html"

# Only the migration command receives the private demo database configuration.
systemd-run --quiet --wait --pipe --collect \
  --property=User=voya-new --property=Group=voya-new \
  --property="WorkingDirectory=$api" --property=EnvironmentFile=/etc/voya-new/api.env \
  "$node_path/node" "$api/node_modules/prisma/build/index.js" migrate deploy
cp "$live_web/index.html" "$work/previous-index"
if [[ -f "$release_file" ]]; then cp "$release_file" "$work/previous-release"; fi
mv -T "$live_api" "$rollback_api"
api_moved=true
mv -T "$api" "$live_api"
systemctl restart "$service"
for attempt in {1..30}; do
  if curl -fsS --max-time 5 "$public_url/api/health/ready" > /dev/null; then break; fi
  if [[ "$attempt" == 30 ]]; then
    echo 'The new Voya API did not become ready.' >&2
    exit 1
  fi
  sleep 2
done

rsync -rt --exclude=/index.html --exclude=/release.txt "$web/dist/" "$live_web/"
install -m 0644 "$web/dist/index.html" "$live_web/.index.$revision"
web_changed=true
mv -fT "$live_web/.index.$revision" "$live_web/index.html"
local_index="$(sha256sum < "$live_web/index.html")"
public_index="$(curl -fsS --max-time 15 "$public_url/" | sha256sum)"
test "$local_index" = "$public_index"
install -m 0644 "$web/dist/release.txt" "$live_web/.release.$revision"
mv -fT "$live_web/.release.$revision" "$release_file"
test "$(curl -fsS --max-time 15 "$public_url/release.txt")" = "$revision"
echo "Published and verified $revision at $public_url/"
