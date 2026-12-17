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
  Run the safe, guarded bootstrap script (which refuses to run if `"User"` already exists):
  ```bash
  DATABASE_URL="postgresql://..." npm run prisma:bootstrap
  ```
  This pushes `schema.prisma`, records all 9 baseline migrations in `_prisma_migrations`, and verifies `prisma migrate status` and `prisma migrate deploy` succeed cleanly.
