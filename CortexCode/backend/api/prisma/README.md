# CortexCode Prisma Migrations Guide

## Why a Bootstrap Script Exists for Fresh Databases
Historically, `20261120_centralized_ai_gateway` was created with the same date prefix as `20261120_init_phase1`. Because `'c' < 'i'`, Prisma sorts `20261120_centralized_ai_gateway` before `20261120_init_phase1` on an empty database, causing `P3018: relation "User" does not exist`.

Renaming the historical folder would break existing production `_prisma_migrations` history on Neon Oregon (`tiny-flower-97425620`). Instead:

- **Existing Databases (Production / Staging):**
  Run normal migrations only:
  ```bash
  npx prisma migrate status
  npx prisma migrate deploy
  ```
- **Brand-New Empty Databases (Local / CI / New Environments):**
  The supported fresh-install strategy uses `npx prisma db push --skip-generate` followed by baseline `npx prisma migrate resolve --applied` for the 9 historical migrations (it does **not** replay the 9 historical SQL files sequentially).
  Run with explicit confirmation:
  ```bash
  CONFIRM_EMPTY_DATABASE_BOOTSTRAP=YES DATABASE_URL="postgresql://..." npm run prisma:bootstrap
  ```
  `bootstrap-db.sh` fails closed if `CONFIRM_EMPTY_DATABASE_BOOTSTRAP=YES` is missing, if `DATABASE_URL` matches a known production/rollback target, if database identity cannot be determined, or if any non-system tables, views, materialized views, custom enums/types, or `_prisma_migrations` already exist.
