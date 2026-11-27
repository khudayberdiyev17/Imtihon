#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if ! command -v docker >/dev/null || ! docker info >/dev/null 2>&1; then
  echo "Docker Desktop va Ubuntu WSL integration'ni yoqing." >&2
  exit 1
fi
if [ ! -f .env.local ]; then
  command -v openssl >/dev/null
  (umask 077; set -o noclobber; printf '%s\n' \
    "MONGO_PASSWORD=$(openssl rand -hex 24)" \
    "JWT_SECRET=$(openssl rand -hex 32)" \
    'ADMIN_USERNAME=admin' \
    "ADMIN_PASSWORD=$(openssl rand -hex 16)" \
    'HTTP_PORT=8082' \
    'ALLOWED_ORIGINS=http://localhost:8082,http://127.0.0.1:8082' > .env.local)
fi
compose=(docker compose --env-file .env.local -p imtihon-local -f docker-compose.yml -f compose.local.yml)
"${compose[@]}" config --quiet
if [ "${1:-}" = '--build' ] || ! docker image inspect imtihon-local-server >/dev/null 2>&1; then
  "${compose[@]}" up -d --build --wait --wait-timeout 180
else
  "${compose[@]}" up -d --no-build --wait --wait-timeout 180
fi
"${compose[@]}" exec -T server node src/create-admin.js
curl --fail --silent --max-time 15 http://localhost:8082/health >/dev/null
printf '\nAdmin panel: http://localhost:8082\nLogin: admin\n'
if [ "${1:-}" != '--check' ]; then
  sed -n 's/^ADMIN_PASSWORD=/Parol: /p' .env.local
  if command -v powershell.exe >/dev/null && command -v wslpath >/dev/null; then
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(wslpath -w "$PWD/deploy/start-client-local.ps1")"
  else
    echo 'Windows PowerShell: powershell -ExecutionPolicy Bypass -File deploy/start-client-local.ps1'
  fi
fi
printf '\nToxtatish: bash stop-local.sh\nKod yangilangach: bash start-local.sh --build\n'
