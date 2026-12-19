# CortexCode Backup, Disaster Recovery & Deployment Runbook

## 1. Recovery Objectives
- **RPO (Recovery Point Objective):** `<= 15 minutes` via managed PostgreSQL Point-in-Time Recovery (PITR) and automated daily encrypted logical snapshots.
- **RTO (Recovery Time Objective):** `<= 30 minutes` for full service restoration (PostgreSQL + Redis + API + AI Service + Web).

## 2. What Must Be Backed Up
1. **PostgreSQL Database (`DATABASE_URL`):**
   - Contains all users, workspaces, repositories, `Payment`, `Subscription`, `UserEntitlement`, `SupportTicket`, `SupportTicketAttachment.fileData` (`BYTEA`), `UserAvatar.data` (`BYTEA`), `AdminAuditLog`, and `SecurityEvent` records.
   - Encrypted at rest via managed provider (Neon / Render Postgres) + daily encrypted `pg_dump` snapshots stored in private, access-restricted object storage with 30-day retention.
2. **Infrastructure & Configuration:**
   - Git-tracked `render.yaml`, `docker-compose.yml`, `frontend/next.config.ts`, `backend/api/prisma/migrations/`, and `.github/workflows/ci.yml`.
   - Production secrets stored exclusively in Vercel / Render secret managers (never in Git).

## 3. Isolated Restore Verification Procedure
> **CRITICAL:** Never restore directly into the production database. Always restore into an isolated disposable database first.
1. Provision a disposable target database (`RESTORE_TEST_DATABASE_URL`).
2. Restore the encrypted snapshot:
   ```bash
   pg_restore --no-owner --clean --if-exists -d "$RESTORE_TEST_DATABASE_URL" backup.dump
   ```
3. Verify schema, row counts, and binary attachment integrity:
   - Run `npx prisma migrate status` against `RESTORE_TEST_DATABASE_URL`.
   - Verify non-zero counts on `User`, `Payment`, `Subscription`, `SupportTicket`, `SupportTicketAttachment`, and `UserAvatar`.
   - Verify `SupportTicketAttachment.fileData` SHA-256 matches `SupportTicketAttachment.sha256`.
4. Only after verification succeeds should DNS/connection cutover be performed.

## 4. Controlled Migration & Rollback Strategy
- Production deployments run `npx prisma migrate deploy` (never `db push` or `migrate reset`).
- All Phase 3+ migrations are forward-only and idempotent (`IF NOT EXISTS` / `DROP CONSTRAINT IF EXISTS`).
- On migration failure, halt deployment via Render `healthCheckPath: /health/ready` and restore from PITR or apply a forward-fix migration.

## 5. Production Deployment Verification Checklist
1. Confirm `git rev-parse HEAD` matches deployed commit on Vercel & Render.
2. Verify `GET /health/live` returns `200` and `GET /health/ready` returns `200` on `cortexcode-api` and `cortexcode-ai`.
3. Verify `npx prisma migrate status` reports zero pending migrations.
4. Verify login, session refresh, avatar display, support attachment download, Socket.IO real-time events, AI generation, and Razorpay test-mode webhook delivery.
