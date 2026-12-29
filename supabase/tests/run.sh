#!/bin/sh
# Tests the migration on a throwaway database of a local Postgres 15+ server.
# Uses the usual PG* environment variables. Usage: sh supabase/tests/run.sh
set -e
cd "$(dirname "$0")"
DB=instech_erp_schema_test
dropdb --if-exists "$DB"
createdb "$DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f local_stub.sql
for file in ../migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$file"; done
psql -At -d "$DB" -f schema_test.sql 2>&1 | sed '/^$/d'
dropdb "$DB"
