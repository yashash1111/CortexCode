#!/usr/bin/env bash
set -euo pipefail

# Reproducible, strictly guarded fresh-database bootstrap for CortexCode API.
# Supported fresh-install strategy: `prisma db push --skip-generate` followed by
# baseline `prisma migrate resolve --applied` for the 9 historical migrations
# (does NOT replay historical SQL sequentially due to 20261120_centralized_ai_gateway < 20261120_init_phase1).

if [ "${CONFIRM_EMPTY_DATABASE_BOOTSTRAP:-}" != "YES" ]; then
  echo "ERROR: Explicit confirmation required. Set CONFIRM_EMPTY_DATABASE_BOOTSTRAP=YES to bootstrap an empty database." >&2
  exit 1
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL must be set." >&2
  exit 1
fi

# Parse host and database name without ever printing credentials
DB_TARGET_INFO="$(node -e '
try {
  const u = new URL(process.env.DATABASE_URL || "");
  if (!u.hostname || !u.pathname || u.pathname === "/") process.exit(2);
  console.log(`${u.hostname}/${u.pathname.replace(/^\//, "")}`);
} catch {
  process.exit(2);
}
')" || {
  echo "ERROR: Failed to parse database identity from DATABASE_URL (failing closed)." >&2
  exit 1
}

# Reject known production and rollback endpoints
case "$DB_TARGET_INFO" in
  *ep-royal-mud-bfjittfa*|*tiny-flower-97425620*|*old-sunset-82467672*)
    echo "ERROR: Refusing to bootstrap known production or rollback database target ($DB_TARGET_INFO)." >&2
    exit 1
    ;;
esac

if [ -n "${RENDER_SERVICE_ID:-}" ] || [ "${NODE_ENV:-}" = "production" ]; then
  echo "ERROR: Refusing to run fresh database bootstrap in production/Render environment." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$API_DIR"

echo "[bootstrap-db] Inspecting target database ($DB_TARGET_INFO)..."

INSPECT_RESULT="$(node -e '
const { PrismaClient } = require("@prisma/client");
(async () => {
  const p = new PrismaClient();
  try {
    const idRows = await p.$queryRawUnsafe("SELECT current_database() AS db, current_schema() AS sch");
    const dbName = idRows?.[0]?.db;
    if (!dbName) {
      console.error("ERR_NO_IDENTITY");
      process.exit(3);
    }

    const tables = await p.$queryRawUnsafe(
      "SELECT table_schema, table_name FROM information_schema.tables WHERE table_schema NOT IN (\x27pg_catalog\x27, \x27information_schema\x27) AND table_schema NOT LIKE \x27pg_toast%\x27"
    );
    const matviews = await p.$queryRawUnsafe(
      "SELECT schemaname, matviewname FROM pg_matviews WHERE schemaname NOT IN (\x27pg_catalog\x27, \x27information_schema\x27)"
    );
    const types = await p.$queryRawUnsafe(
      "SELECT n.nspname, t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname NOT IN (\x27pg_catalog\x27, \x27information_schema\x27) AND n.nspname NOT LIKE \x27pg_toast%\x27 AND t.typtype IN (\x27e\x27, \x27d\x27, \x27c\x27, \x27r\x27, \x27m\x27)"
    );
    const sequences = await p.$queryRawUnsafe(
      "SELECT sequence_schema, sequence_name FROM information_schema.sequences WHERE sequence_schema NOT IN (\x27pg_catalog\x27, \x27information_schema\x27)"
    );
    const migTable = await p.$queryRawUnsafe(
      "SELECT to_regclass(\x27public.\"_prisma_migrations\"\x27)::text AS m"
    );

    if (tables.length > 0 || matviews.length > 0 || types.length > 0 || sequences.length > 0 || migTable?.[0]?.m) {
      console.log(JSON.stringify({
        empty: false,
        dbName,
        tableCount: tables.length,
        matviewCount: matviews.length,
        typeCount: types.length,
        sequenceCount: sequences.length,
        hasMigrationsTable: Boolean(migTable?.[0]?.m)
      }));
    } else {
      console.log(JSON.stringify({ empty: true, dbName }));
    }
  } finally {
    await p.$disconnect();
  }
})();
')" || {
  echo "ERROR: Could not verify database identity or emptiness (failing closed)." >&2
  exit 1
}

IS_EMPTY="$(node -e 'const d = JSON.parse(process.argv[1]); console.log(d.empty ? "YES" : "NO");' "$INSPECT_RESULT")"
if [ "$IS_EMPTY" != "YES" ]; then
  echo "ERROR: Target database is NOT empty ($INSPECT_RESULT). Refusing bootstrap." >&2
  exit 1
fi

echo "[bootstrap-db] Confirmed empty database ($DB_TARGET_INFO). Pushing schema.prisma..."
npx prisma db push --skip-generate

echo "[bootstrap-db] Recording baseline migrations in _prisma_migrations..."
MIGRATIONS=(
  "20261120_init_phase1"
  "20261120_centralized_ai_gateway"
  "20261121_chat_persistence_and_mock_interviews"
  "20261121_user_profile_activity"
  "20261210003000_add_resume_analyzer"
  "20261210004500_profile_workspace_center"
  "20261210010500_add_razorpay_subscriptions"
  "20261210011500_add_super_admin_control_center"
  "20261217143500_add_submission_lease_fields"
  "20261219_auth_challenge_2fa_and_reset"
  "20261219_durable_storage_avatars_attachments"
  "20261219_support_ticket_eta_and_custom_reason"
  "20261219_phase3_billing_retention_indexes"
  "20261220_add_message_feedback_metadata"
  "20261220_add_support_feedback"
  "20261220_phase1_memory_metadata"
  "20261220180000_add_email_outbox_job"
)

for m in "${MIGRATIONS[@]}"; do
  npx prisma migrate resolve --applied "$m"
done

echo "[bootstrap-db] Verifying migration status and deploy idempotency..."
npx prisma migrate status
npx prisma migrate deploy

echo "[bootstrap-db] Fresh database bootstrap complete ($DB_TARGET_INFO)."
