#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker compose --env-file .env.local -p imtihon-local -f docker-compose.yml -f compose.local.yml stop
