#!/usr/bin/env bash
# Local Supabase-equivalent stack: Postgres 16 + GoTrue (Supabase Auth) + PostgREST + gateway on :54321.
# Binaries are downloaded into .local/ (gitignored). Secrets here are local-only throwaway values.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
L="$ROOT/.local"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PGDATA="$L/pgdata"
PGPORT=54322
LOGS="$L/logs"
export LOCAL_JWT_SECRET="local-dev-jwt-secret-not-for-production-0123456789"
mkdir -p "$L/bin" "$LOGS"

as_pg() { if [ "$(id -u)" = "0" ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }

download() {
  if [ ! -x "$L/bin/postgrest" ]; then
    curl -sSfL -o "$L/pgrst.tar.xz" https://github.com/PostgREST/postgrest/releases/download/v12.2.3/postgrest-v12.2.3-linux-static-x64.tar.xz
    tar xJf "$L/pgrst.tar.xz" -C "$L/bin" && rm "$L/pgrst.tar.xz"
  fi
  if [ ! -x "$L/gotrue/auth" ]; then
    mkdir -p "$L/gotrue"
    curl -sSfL -o "$L/auth.tar.gz" https://github.com/supabase/auth/releases/download/v2.170.0/auth-v2.170.0-x86.tar.gz
    tar xzf "$L/auth.tar.gz" -C "$L/gotrue" && rm "$L/auth.tar.gz"
  fi
}

wait_port() { for _ in $(seq 1 100); do (echo > /dev/tcp/127.0.0.1/$1) >/dev/null 2>&1 && return 0; sleep 0.2; done; echo "port $1 not ready"; return 1; }

start() {
  download
  if [ ! -d "$PGDATA" ]; then
    mkdir -p "$PGDATA" && chown -R postgres:postgres "$L" 2>/dev/null || true
    as_pg "$PGBIN/initdb -D '$PGDATA' -U postgres --auth=trust >/dev/null"
    echo "listen_addresses='127.0.0.1'" >> "$PGDATA/postgresql.conf"
    echo "port=$PGPORT" >> "$PGDATA/postgresql.conf"
  fi
  chown -R postgres:postgres "$PGDATA" "$LOGS" 2>/dev/null || true
  as_pg "$PGBIN/pg_ctl -D '$PGDATA' -l '$LOGS/postgres.log' -w start >/dev/null 2>&1 < /dev/null" || true
  wait_port $PGPORT
  psql -h 127.0.0.1 -p $PGPORT -U postgres -q -f "$ROOT/scripts/local/bootstrap.sql" >/dev/null
  if ! (echo > /dev/tcp/127.0.0.1/9999) >/dev/null 2>&1; then
    ( cd "$L/gotrue" && \
      GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin:postgres@127.0.0.1:$PGPORT/postgres?sslmode=disable" \
      GOTRUE_DB_MIGRATIONS_PATH="$L/gotrue/migrations" API_EXTERNAL_URL="http://127.0.0.1:54321/auth/v1" GOTRUE_SITE_URL="http://localhost:5173" \
      GOTRUE_API_HOST=127.0.0.1 PORT=9999 GOTRUE_JWT_SECRET="$LOCAL_JWT_SECRET" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated \
      GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_ADMIN_ROLES=service_role GOTRUE_EXTERNAL_EMAIL_ENABLED=true \
      GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED=true GOTRUE_DISABLE_SIGNUP=false \
      GOTRUE_RATE_LIMIT_ANONYMOUS_USERS=100000 GOTRUE_RATE_LIMIT_EMAIL_SENT=100000 GOTRUE_LOG_LEVEL=warn \
      setsid nohup ./auth > "$LOGS/gotrue.log" 2>&1 < /dev/null & )
    wait_port 9999
    # GoTrue runs its own migrations on boot; wait for auth.users
    for _ in $(seq 1 100); do psql -h 127.0.0.1 -p $PGPORT -U postgres -tAc "select to_regclass('auth.users') is not null" | grep -q t && break; sleep 0.2; done
  fi
  node "$ROOT/scripts/migrate.mjs" --quiet
  if ! (echo > /dev/tcp/127.0.0.1/3000) >/dev/null 2>&1; then
    PGRST_DB_URI="postgres://authenticator:postgres@127.0.0.1:$PGPORT/postgres" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
      PGRST_JWT_SECRET="$LOCAL_JWT_SECRET" PGRST_SERVER_PORT=3000 PGRST_SERVER_HOST=127.0.0.1 PGRST_LOG_LEVEL=warn PGRST_DB_MAX_ROWS=1000 \
      setsid nohup "$L/bin/postgrest" > "$LOGS/postgrest.log" 2>&1 < /dev/null &
    wait_port 3000
  fi
  if ! (echo > /dev/tcp/127.0.0.1/54321) >/dev/null 2>&1; then
    setsid nohup node "$ROOT/scripts/local/gateway.mjs" > "$LOGS/gateway.log" 2>&1 < /dev/null &
    wait_port 54321
  fi
  node "$ROOT/scripts/local/keys.mjs" > "$L/keys.env"
  if [ ! -f "$ROOT/apps/worker/.dev.vars" ]; then
    { grep -E '^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY|JWT_SECRET)=' "$L/keys.env"
      echo "TICKET_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
      echo "ALLOWED_ORIGINS=*"
      echo "ENVIRONMENT=local"; } > "$ROOT/apps/worker/.dev.vars"
    echo "wrote apps/worker/.dev.vars (local only, gitignored)"
  fi
  echo "local stack ready: gateway http://127.0.0.1:54321  db postgres://postgres@127.0.0.1:$PGPORT/postgres  keys in .local/keys.env"
}

stop() {
  pkill -f "$L/bin/postgrest" 2>/dev/null || true
  pkill -f "$L/gotrue/auth" 2>/dev/null || true
  pkill -f "scripts/local/gateway.mjs" 2>/dev/null || true
  [ -d "$PGDATA" ] && as_pg "$PGBIN/pg_ctl -D '$PGDATA' -w stop >/dev/null" 2>/dev/null || true
  echo stopped
}

case "${1:-start}" in
  start) start ;;
  stop) stop ;;
  reset) stop; rm -rf "$PGDATA"; start ;;
  *) echo "usage: stack.sh start|stop|reset"; exit 1 ;;
esac
