#!/bin/sh
# Builds dist/ and puts it on the server: deploy/rollout.sh <user@host>
# The folder there is /srv/drawframe; its .env sets DRAWFRAME_BIND and,
# where another Caddy image is at hand, DRAWFRAME_IMAGE.
set -eu
host="${1:?usage: deploy/rollout.sh <user@host>}"
cd "$(dirname "$0")/.."
corepack pnpm install --frozen-lockfile
corepack pnpm build
node test/roundtrip.mjs
node test/drawio.mjs
node test/edit.mjs
ssh "$host" 'mkdir -p /srv/drawframe/dist'
rsync -a --delete dist/ "$host:/srv/drawframe/dist/"
rsync -a deploy/docker-compose.yml deploy/Caddyfile "$host:/srv/drawframe/"
ssh "$host" 'cd /srv/drawframe && docker compose up -d && docker compose restart drawframe'
