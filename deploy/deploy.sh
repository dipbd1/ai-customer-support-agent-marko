#!/bin/sh
# Deploys one image tag on this server, and goes back by itself if it is not healthy.
#   deploy/deploy.sh <commit>     deploy, or roll back to, that commit's image
# Migrations only ever add things, so an older image still works on a newer database.
set -eu
cd "$(dirname "$0")/.."
new=${1:?usage: deploy/deploy.sh <image tag>}
current_file=deploy/.current
previous=$(cat "$current_file" 2>/dev/null || true)
compose="docker compose -f compose.yaml -f compose.prod.yaml"

start() {
	export IMAGE_TAG=$1
	$compose pull -q setup api worker || return 1
	# db and payments are started when missing and never recreated: a restart wipes the payment mock's records.
	$compose up -d --no-recreate db payments || return 1
	$compose run --rm setup || return 1
	$compose up -d --no-deps --wait --wait-timeout 90 api worker caddy || return 1
	$compose exec -T api wget -qO- http://127.0.0.1:8080/healthz | grep -q "\"version\":\"$1\""
}

if start "$new"; then
	echo "$new" >"$current_file"
	echo "$(date -u +%FT%TZ) $new" >>deploy/.history
	echo "Running $new. Previous: ${previous:-none}"
	exit 0
fi
echo "Version $new is not healthy." >&2
if [ -n "$previous" ] && [ "$previous" != "$new" ]; then
	echo "Going back to $previous." >&2
	start "$previous" && echo "Back on $previous." >&2
fi
exit 1
