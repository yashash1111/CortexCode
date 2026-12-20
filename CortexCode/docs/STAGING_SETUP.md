# CortexCode Staging Environment Setup Guide

This guide describes how to provision a **completely isolated staging environment** for CortexCode without touching production databases, production payment keys, or production deployments.

> [!CAUTION]
> Never point staging services or `.github/workflows/staging-verify.yml` at production or rollback Neon databases (`ep-royal-mud-bfjittfa`, `tiny-flower-97425620`, `old-sunset-82467672`) or live Razorpay keys (`rzp_live_*`).

---

## 1. Isolated Neon Staging Database (PostgreSQL 15+ with `pgvector`)
1. Create a **new** Neon project (e.g. `cortexcode-staging`) — do not branch or reuse `cortexcode` or `cortexcode-us-west-2`.
2. Enable `pgvector` (`CREATE EXTENSION IF NOT EXISTS vector;`) if not already enabled.
3. Copy the **pooled/direct SSL connection string** (`postgresql://<user>:<password>@<host>/<db>?sslmode=require`).
4. Apply migrations safely from `CortexCode/backend/api`:
   ```bash
   DATABASE_URL="postgresql://..." npx --workspace=backend/api prisma migrate deploy
   DATABASE_URL="postgresql://..." npx --workspace=backend/api prisma migrate status
   ```

## 2. TLS-Enabled Staging Redis
1. Provision a dedicated staging Redis 7 instance (e.g. Upstash Redis or Render Key Value with TLS enabled).
2. Use the **`rediss://`** scheme (`rediss://default:<password>@<host>:<port>`).
3. Certificate verification remains strictly enabled (`rejectUnauthorized: true` is enforced by `backend/api/src/config/redis.ts`).

## 3. Firebase Staging Authentication
1. Create a separate Firebase project (e.g. `cortexcode-staging`) with Google and GitHub OAuth providers enabled.
2. Add your Vercel staging domain to **Firebase Authentication → Settings → Authorized domains**.
3. Generate a Firebase Admin SDK service account for the Render staging API (`FIREBASE_SERVICE_ACCOUNT_JSON`, or the split vars `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` — must not use production project `cortexcode-e0352`).
4. Set the public web config on Vercel staging (`NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, etc.).

## 4. Razorpay Test Mode (Sandbox Only)
1. Switch the Razorpay Dashboard to **Test Mode**.
2. Generate test-mode API keys (`RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET=...`) and a staging webhook secret (`RAZORPAY_WEBHOOK_SECRET`).
3. Configure the Razorpay test webhook URL to `https://<your-staging-api>/api/billing/webhook`.

## 5. Render Staging API & Python AI Service
1. Deploy two staging web services from `yashash1111/CortexCode` (`main` or `staging` branch):
   - `cortexcode-api-staging` (root: `CortexCode/backend/api`)
   - `cortexcode-ai-staging` (root: `CortexCode/backend/ai-service`)
2. Set required high-entropy secrets on Render (never reuse production secrets):
   - `NODE_ENV=production`
   - `IS_STAGING=true` (enables strict staging isolation guards in `env.ts`, `cors.ts`, `redis.ts`, and `emailDispatcher.service.ts`)
   - `STAGING_EMAIL_ALLOWLIST` (optional comma-separated allowlist for QA emails; `@cortexcode.test`, `@example.com`, and `*+staging@*` are always allowed)
   - `DATABASE_URL` (staging Neon URL)
   - `REDIS_URL` (`rediss://...` staging Redis URL)
   - `JWT_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET`, `SUPPORT_ATTACHMENT_SECRET` (32+ random bytes each; optionally `TOKEN_ENCRYPTION_KEY` for GitHub/integration token encryption, which otherwise defaults to `JWT_SECRET`)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`)
   - `AI_SERVICE_TOKEN` (shared 24+ random bytes between API and AI service)
   - `AI_SERVICE_URL` (`https://<your-staging-ai-service>`)
   - `CLIENT_URL` / `FRONTEND_URL` (`https://<your-staging-vercel-url>`) and optionally `ALLOWED_ORIGINS` / `CORS_ORIGINS` (comma-separated for additional preview origins)
   - `RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
   - `RESEND_API_KEY` + `RESEND_FROM_EMAIL` (or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) for staging email delivery
   - On `cortexcode-ai-staging`, set `ENVIRONMENT=staging`, `AI_SERVICE_TOKEN` (matching API), and at least one AI provider key (`GEMINI_API_KEY` and/or `OPENAI_API_KEY`)
   - Note: `env.ts` validates `AI_SERVICE_URL` as a full URL (`http://...` or `https://...`); if deploying via Render `hostport` (which omits scheme), set `AI_SERVICE_URL` explicitly with `https://` or `http://`.
3. Verify health endpoints:
   ```bash
   curl -fsS "https://<your-staging-api>/health/live"
   curl -fsS "https://<your-staging-api>/health/ready"
   ```

## 6. Vercel Staging Frontend
1. Connect a staging/preview project in Vercel pointing to `CortexCode/frontend`.
2. Set environment variables:
   - `NEXT_PUBLIC_API_URL=https://<your-staging-api>` (required so Vercel preview/staging never falls back to production `cortexcode-api-8t3c.onrender.com`)
   - `INTERNAL_API_URL=https://<your-staging-api>`
   - `NEXT_PUBLIC_REALTIME_URL=https://<your-staging-api>`
   - `RAZORPAY_KEY_ID=rzp_test_...`, `RAZORPAY_KEY_SECRET` (if Next.js server-side `/api/billing/*` routes are used)
   - `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`
3. Verify `/login` loads cleanly (`HTTP 200`).

## 7. GitHub Actions Secrets (`Settings → Secrets and variables → Actions`)
Configure all of the following repository secrets before running **CortexCode Staging Verification** (`.github/workflows/staging-verify.yml`):

| Secret Name | Expected Format | Purpose |
|---|---|---|
| `PLAYWRIGHT_BASE_URL` | `https://<staging-frontend>.vercel.app` | Target URL for Playwright E2E |
| `STAGING_API_URL` | `https://<staging-api>.onrender.com` | Target URL for `/health/live` & `/health/ready` |
| `STAGING_DATABASE_URL` | `postgresql://...?sslmode=require` | Isolated Neon staging DB |
| `STAGING_REDIS_URL` | `rediss://...` | TLS-enabled staging Redis |
| `STAGING_RAZORPAY_KEY_ID` | `rzp_test_...` | Preflight guard ensures test mode only |
| `E2E_USER_EMAIL` | Dedicated staging user email | Authenticated user E2E flows |
| `E2E_USER_PASSWORD` | Dedicated staging user password | Authenticated user E2E flows |
| `E2E_ADMIN_EMAIL` | Dedicated staging admin email | Authenticated admin E2E flows |
| `E2E_ADMIN_PASSWORD` | Dedicated staging admin password | Authenticated admin E2E flows |

## 8. Running Staging Verification
1. Open **GitHub → Actions → CortexCode Staging Verification**.
2. Click **Run workflow** on `main`.
3. Missing secrets or production targets fail immediately with `BLOCKED`.
