'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

function readApi(relPath) {
  return fs.readFileSync(path.join(API_ROOT, relPath), 'utf8');
}

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('OAuth: frontend has no fake fallback, no synthetic GitHub email, and surfaces redirect errors', () => {
  const callbackSrc = readRepo('frontend/src/app/auth/callback/page.tsx');
  const firebaseSrc = readRepo('frontend/src/lib/firebase.ts');
  const loginSrc = readRepo('frontend/src/app/login/page.tsx');

  assert.equal(callbackSrc.includes('OAuthSessionSecret123!'), false);
  assert.equal(callbackSrc.includes('/api/auth/oauth/callback'), false);
  assert.equal(callbackSrc.includes('checkFirebaseRedirectResult'), true);
  assert.equal(callbackSrc.includes('loginWithFirebase'), true);
  assert.equal(firebaseSrc.includes('@users.noreply.github.com'), false);
  assert.equal(firebaseSrc.includes('auth/account-exists-with-different-credential'), true);
  assert.equal(loginSrc.includes('.catch('), true);
});

test('OAuth: backend blocks Main Super Admin, secondary admins, and unverified/missing emails', () => {
  const authServiceSrc = readApi('src/modules/auth/services/auth.service.ts');
  const fbAdminSrc = readApi('src/modules/notifications/services/firebaseAdmin.service.ts');
  const idx = authServiceSrc.indexOf('static async firebaseLogin');
  assert.ok(idx !== -1);
  const block = authServiceSrc.slice(idx, idx + 3500);

  assert.equal(block.includes('FirebaseAdminService.verifyIdToken'), true);
  assert.equal(block.includes('decoded.email_verified === true'), true);
  assert.equal(block.includes('if (!emailVerified)'), true);
  assert.equal(block.includes('isMainSuperAdminEmail(rawEmail)'), true);
  assert.equal(block.includes("user.role !== 'USER'"), true);
  assert.equal(fbAdminSrc.includes('verifyIdToken'), true);
});

test('Demo login: isolated per session, user-only role, and configurable disable flag', () => {
  const authServiceSrc = readApi('src/modules/auth/services/auth.service.ts');
  const loginSrc = readRepo('frontend/src/app/login/page.tsx');
  const nextCfgSrc = readRepo('frontend/next.config.ts');
  const idx = authServiceSrc.indexOf('static async demoLogin');
  assert.ok(idx !== -1);
  const block = authServiceSrc.slice(idx, idx + 900);

  assert.equal(block.includes("process.env.ALLOW_DEMO_LOGIN === 'false'"), true);
  assert.equal(block.includes("role: 'USER'"), true);
  assert.equal(block.includes('demo@cortexcode.ai'), false);
  assert.equal(block.includes('crypto.randomUUID()'), true);
  assert.equal(loginSrc.includes("NEXT_PUBLIC_ALLOW_DEMO_LOGIN === 'true'"), true);
  assert.equal(nextCfgSrc.includes('NEXT_PUBLIC_ALLOW_DEMO_LOGIN'), true);
});

test('GitHub login button and IPv4-only SMTP transport configuration', () => {
  const loginSrc = readRepo('frontend/src/app/login/page.tsx');
  const emailDispatcherSrc = readApi('src/modules/notifications/services/emailDispatcher.service.ts');
  const appSrc = readApi('src/app.ts');

  assert.equal(loginSrc.includes('Continue with GitHub'), true);
  assert.equal(loginSrc.includes('GitBranch'), false);
  assert.equal(emailDispatcherSrc.includes("dns.setDefaultResultOrder('ipv4first')"), true);
  assert.equal(emailDispatcherSrc.includes('setDefaultAutoSelectFamily(false)'), true);
  assert.equal(emailDispatcherSrc.includes('resolveIpv4Host'), true);
  assert.equal(emailDispatcherSrc.includes('dns.promises.resolve4'), true);
  assert.equal(emailDispatcherSrc.includes('servername: opts.hostname'), true);
  assert.equal(emailDispatcherSrc.includes('autoSelectFamily: false'), true);
  assert.equal(appSrc.includes("dns.setDefaultResultOrder('ipv4first')"), true);
});

test('Refresh token rotation: atomic transaction, reuse detection, active status check, and scoped logout', () => {
  const authServiceSrc = readApi('src/modules/auth/services/auth.service.ts');
  const refreshIdx = authServiceSrc.indexOf('static async refreshSession');
  const logoutIdx = authServiceSrc.indexOf('static async logoutSession');
  assert.ok(refreshIdx !== -1 && logoutIdx !== -1);

  const refreshBlock = authServiceSrc.slice(refreshIdx, logoutIdx);
  assert.equal(refreshBlock.includes("user.accountStatus !== 'active'"), true);
  assert.equal(refreshBlock.includes('matched.revokedAt !== null'), true);
  assert.equal(refreshBlock.includes('refresh_token_reuse_detected'), true);
  assert.equal(refreshBlock.includes('prisma.$transaction'), true);
  assert.equal(refreshBlock.includes('tx.refreshToken.updateMany'), true);
  assert.equal(refreshBlock.includes('claim.count !== 1'), true);

  const logoutBlock = authServiceSrc.slice(logoutIdx, logoutIdx + 1200);
  assert.equal(logoutBlock.includes('tokenHash'), true);
  assert.equal(logoutBlock.includes('remaining === 0'), true);
});

test('OTP & Throttling: atomic challenge issuance/attempts, invalidatedAt resend guard, and rate limiters', () => {
  const challengeSrc = readApi('src/modules/auth/services/authChallenge.service.ts');
  const authCtrlSrc = readApi('src/modules/auth/controllers/auth.controller.ts');
  const authRoutesSrc = readApi('src/modules/auth/routes/auth.routes.ts');
  const appSrc = readApi('src/app.ts');
  const authSvcSrc = readApi('src/modules/auth/services/auth.service.ts');

  assert.equal(challengeSrc.includes('prisma.$transaction'), true);
  assert.equal(challengeSrc.includes('attempts: { lt: challenge.maxAttempts }'), true);
  assert.equal(authCtrlSrc.includes('existing.invalidatedAt'), true);
  assert.equal(authRoutesSrc.includes("router.post('/refresh', authRateLimiter"), true);
  assert.equal(appSrc.includes("app.set('trust proxy', 1)"), true);
  assert.equal(authSvcSrc.includes('assertLoginNotThrottled'), true);
});

test('Admin RBAC standardized across adminAi, support attachments, and support notifications', () => {
  const adminAiSrc = readApi('src/modules/admin/routes/adminAi.routes.ts');
  const supportCtrlSrc = readApi('src/modules/support/support.controller.ts');
  const supportSvcSrc = readApi('src/modules/support/support.service.ts');

  assert.equal(adminAiSrc.includes('requireAdminContext, requireUnlockedAdminSession'), true);
  assert.equal(adminAiSrc.includes('rbac.middleware'), false);
  assert.equal(supportCtrlSrc.includes('adminCtx && !adminCtx.isLocked'), true);
  assert.equal(supportSvcSrc.includes("adminRole: { is: { status: 'active' } }"), true);
});

test('Admin lifecycle: no silent password overwrite, cache/socket revocation on lock/permissions/suspend', () => {
  const adminMgmtSrc = readApi('src/modules/admin/services/adminManagement.service.ts');
  const adminDashSrc = readApi('src/modules/admin/services/adminDashboard.service.ts');

  const directIdx = adminMgmtSrc.indexOf('static async createSecondaryAdminDirect');
  assert.ok(directIdx !== -1);
  const directBlock = adminMgmtSrc.slice(directIdx, directIdx + 3500);
  assert.equal(directBlock.includes('prisma.user.upsert'), false);
  assert.equal(directBlock.includes('already exists'), true);

  assert.equal(adminMgmtSrc.includes("disconnectUserSockets(actor.userId, 'admin_session_locked')"), true);
  assert.equal(adminMgmtSrc.includes("disconnectUserSockets(targetUserId, 'admin_permissions_updated')"), true);
  assert.equal(adminMgmtSrc.includes('invalidateAuthSessionCache(id)'), true);

  assert.equal(adminDashSrc.includes("disconnectUserSockets(targetUserId, 'account_suspended')"), true);
  assert.equal(adminDashSrc.includes("disconnectUserSockets(targetUserId, 'admin_revoked_sessions')"), true);
});

test('Main Super Admin data isolation from secondary admins', () => {
  const adminDashSrc = readApi('src/modules/admin/services/adminDashboard.service.ts');
  const adminCtrlSrc = readApi('src/modules/admin/controllers/adminControl.controller.ts');

  assert.equal(adminDashSrc.includes('includeMainSuperAdmin'), true);
  assert.equal(adminDashSrc.includes("actorLevel: 'MAIN_SUPER_ADMIN'"), true);
  assert.equal(adminDashSrc.includes('Main Super Admin profile is protected'), true);
  assert.equal(adminCtrlSrc.includes('req.adminContext?.isMainSuperAdmin'), true);
});

test('One-Click Interviewer Login: single-use HMAC token, RBAC, Main Super Admin protection, and proxy wiring', () => {
  const challengeSrc = readApi('src/modules/auth/services/authChallenge.service.ts');
  const interviewerSvcSrc = readApi('src/modules/interviewer/interviewer.service.ts');
  const interviewerCtrlSrc = readApi('src/modules/interviewer/interviewer.controller.ts');
  const interviewerRoutesSrc = readApi('src/modules/interviewer/interviewer.routes.ts');
  const appSrc = readApi('src/app.ts');
  const nextCfgSrc = fs.readFileSync(path.resolve(__dirname, '../../../frontend/next.config.ts'), 'utf8');
  const apiClientSrc = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/lib/apiClient.ts'), 'utf8');

  // Challenge service: single-use atomic consumption + HMAC hashing
  assert.equal(challengeSrc.includes("'INTERVIEWER_ONE_CLICK_LOGIN'"), true);
  assert.equal(challengeSrc.includes("hmacSha256Hex('interviewer_login'"), true);
  assert.equal(challengeSrc.includes('consumedAt: null'), true);
  assert.equal(challengeSrc.includes('invalidatedAt: null'), true);
  assert.equal(challengeSrc.includes('verifyAndConsumeOneClickInterviewerChallenge'), true);

  // Service & controller: strict INTERVIEWER role, active status, emailVerified, Main Super Admin exclusion, audit logs
  assert.equal(interviewerSvcSrc.includes("user.role !== 'INTERVIEWER'"), true);
  assert.equal(interviewerSvcSrc.includes("user.accountStatus !== 'active'"), true);
  assert.equal(interviewerSvcSrc.includes('isMainSuperAdminEmail'), true);
  assert.equal(interviewerSvcSrc.includes("action: 'INTERVIEWER_ONE_CLICK_LOGIN'"), true);
  assert.equal(interviewerSvcSrc.includes("action: 'INTERVIEWER_INVITED'"), true);
  assert.equal(interviewerSvcSrc.includes("action: 'INTERVIEWER_REVOKED'"), true);
  assert.equal(interviewerCtrlSrc.includes('requireInterviewerRole'), true);
  assert.equal(interviewerCtrlSrc.includes("redirectTo: '/interviewer'"), true);

  // Routes: rate limiters + RBAC + admin guards
  assert.equal(interviewerRoutesSrc.includes("router.post('/auth/request-link', adminOtpRateLimiter"), true);
  assert.equal(interviewerRoutesSrc.includes("router.post('/auth/verify-link', authRateLimiter"), true);
  assert.equal(interviewerRoutesSrc.includes("router.get('/dashboard', authenticate, requireInterviewerRole"), true);
  assert.equal(interviewerRoutesSrc.includes("requireAdminContext,\n  requireUnlockedAdminSession,\n  requireAdminPermission('users.manage')"), true);

  // Express mount + Next.js proxy + apiClient auth-route guard
  assert.equal(appSrc.includes("app.use('/api/interviewer', interviewerRoutes)"), true);
  assert.equal(nextCfgSrc.includes("source: '/api/interviewer/:path*'"), true);
  assert.equal(apiClientSrc.includes("urlStr.includes('/api/interviewer/auth/')"), true);
});
