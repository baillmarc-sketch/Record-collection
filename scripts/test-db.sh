#!/usr/bin/env bash
# Applies the migration to a throwaway Postgres with a stubbed Supabase auth schema,
# then checks RLS, the sync trigger and the queue views. Needs Postgres 15+ binaries.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
DIR=$(mktemp -d)
PORT=${PG_PORT:-54329}
RUN_AS=""
if [ "$(id -u)" = "0" ]; then chown -R postgres "$DIR"; RUN_AS="runuser -u postgres --"; fi
$RUN_AS "$BIN/initdb" -D "$DIR" -U postgres -A trust >/dev/null
$RUN_AS "$BIN/pg_ctl" -D "$DIR" -o "-p $PORT -k $DIR" -l "$DIR/log" start >/dev/null
trap '$RUN_AS "$BIN/pg_ctl" -D "$DIR" stop -m fast >/dev/null; rm -rf "$DIR"' EXIT
PSQL="psql -h $DIR -p $PORT -U postgres -v ON_ERROR_STOP=1 -q -X -t -o /dev/null"

$PSQL <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
SQL
$PSQL -f supabase/migrations/0001_init.sql
$PSQL -f scripts/test-db.sql
echo "DB tests passed"
