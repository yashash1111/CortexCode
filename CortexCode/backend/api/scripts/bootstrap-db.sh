#!/usr/bin/env bash
set -euo pipefail

# Reproducible fresh-database bootstrap for CortexCode API.
# Preserves historical migration names in prisma/migrations/ (required by production)
# while avoiding the 20261120_centralized_ai_gateway < 20261120_init_phase1 lexical ordering issue
# on brand-new empty PostgreSQL databases.

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERROR: DATABASE_URL must be set." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$API_DIR"

# Safety guard: refuse to run against an existing populated database
USER_TABLE_EXISTS="$(node -e '
const { PrismaClient } = require("@prisma/client");
(async () => {
  const p = new PrismaClient();
  try {
    const r = await p.$queryRawUnsafe("SELECT to_regclass(\x27public.\"User\"\x27)::text AS t");
    console.log(r?.[0]?.t ? "YES" : "NO");
  } finally {
    await p.$disconnect();
  }
})();
')"

if [ "$USER_TABLE_EXISTS" = "YES" ]; then
  echo "ERROR: Database already contains application tables (\"User\" exists). Use \"npx prisma migrate deploy\" instead of bootstrap-db.sh." >&2
  exit 1
fi

echo "[bootstrap-db] Pushing schema.prisma to empty PostgreSQL database..."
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
)

for m in "${MIGRATIONS[@]}"; do
  npx prisma migrate resolve --applied "$m"
done

echo "[bootstrap-db] Verifying migration status and deploy idempotency..."
npx prisma migrate status
npx prisma migrate deploy

echo "[bootstrap-db] Fresh database bootstrap complete."
