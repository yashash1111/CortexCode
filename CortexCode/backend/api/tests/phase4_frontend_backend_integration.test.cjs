'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('Next.js rewrites cover /api/ai, /api/memories, /api/assessments and support INTERNAL_API_URL', () => {
  const nextCfg = readRepo('frontend/next.config.ts');
  assert.equal(nextCfg.includes("source: '/api/ai/:path*'"), true);
  assert.equal(nextCfg.includes("source: '/api/memories'"), true);
  assert.equal(nextCfg.includes("source: '/api/memories/:path*'"), true);
  assert.equal(nextCfg.includes("source: '/api/assessments'"), true);
  assert.equal(nextCfg.includes("source: '/api/assessments/:path*'"), true);
  assert.equal(nextCfg.includes('resolveBackendRewriteUrl'), true);
  const rewriteTarget = readRepo('frontend/src/lib/rewriteTarget.mjs');
  assert.equal(rewriteTarget.includes('INTERNAL_API_URL'), true);
});

test('apiConfig isTrustedApiTarget uses strict URL origin comparison (no prefix bypass)', () => {
  const apiCfg = readRepo('frontend/src/lib/apiConfig.ts');
  assert.equal(apiCfg.includes('baseURL.startsWith('), false);
  assert.equal(apiCfg.includes('new URL(urlStr).origin'), true);
});

test('apiClient 401 retry clears stale Authorization on cookie-only refresh and checks trusted origin', () => {
  const client = readRepo('frontend/src/lib/apiClient.ts');
  assert.equal(client.includes('freshToken || readValidAccessToken()'), false);
  assert.equal(client.includes('delete originalRequest.headers.Authorization'), true);
  assert.equal(client.includes('isTrustedApiTarget(originalRequest.url, originalRequest.baseURL)'), true);
});

test('Frontend workspace & security views use apiClient without hardcoded localhost:3001 or fake password success', () => {
  const codePage = readRepo('frontend/src/app/workspace/[repositoryId]/code/page.tsx');
  const repoLayout = readRepo('frontend/src/app/workspace/[repositoryId]/layout.tsx');
  const secView = readRepo('frontend/src/features/workspace/SecuritySettingsView.tsx');

  for (const src of [codePage, repoLayout, secView]) {
    assert.equal(src.includes("from 'axios'"), false);
    assert.equal(src.includes('localhost:3001'), false);
    assert.equal(src.includes("from '@/lib/apiClient'"), true);
  }
  assert.equal(secView.includes('Password updated successfully for your workspace session.'), false);
});

test('Frontend timeouts are realistic (>= 5s health probe, >= 15s profile API)', () => {
  const profileApi = readRepo('frontend/src/features/profile/profile.api.ts');
  const workspacePage = readRepo('frontend/src/app/workspace/page.tsx');

  assert.equal(profileApi.includes('timeout: 1800'), false);
  assert.equal(profileApi.includes('timeout: 15000'), true);
  assert.equal(workspacePage.includes('AbortSignal.timeout(500)'), false);
  assert.equal(workspacePage.includes('AbortSignal.timeout(5000)'), true);
});

test('MemoryManager, BillingDashboard, Composer, and interview.api handle errors, aborts, and session tokens', () => {
  const memoryMgr = readRepo('frontend/src/features/workspace/MemoryManager.tsx');
  const billing = readRepo('frontend/src/features/billing/BillingDashboard.tsx');
  const composer = readRepo('frontend/src/features/chat/Composer.tsx');
  const interviewApi = readRepo('frontend/src/features/mock-interviews/interview.api.ts');

  assert.equal(memoryMgr.includes('controller.abort()'), true);
  assert.equal(billing.includes('!plansRes.ok || !statusRes.ok'), true);
  assert.equal(composer.includes('AbortSignal.timeout(30000)'), true);
  assert.equal(composer.includes('File Processing Failed'), true);
  assert.equal(interviewApi.includes("sessionStorage.getItem('accessToken')"), true);
});

test('Chat feedback: classifies content type, persists via API, and exposes admin endpoint', () => {
  const { classifyMessageContentType } = require('../dist/modules/chat/services/conversation.service');
  assert.equal(classifyMessageContentType({ mode: 'image' }), 'Image Generation');
  assert.equal(classifyMessageContentType({ mode: 'debug' }), 'Debugging');
  assert.equal(classifyMessageContentType({ mode: 'explain' }), 'Code Explanation');
  assert.equal(classifyMessageContentType({ moduleType: 'doc', mode: 'chat' }), 'Document / RAG Answer');
  assert.equal(classifyMessageContentType({ moduleType: 'repo', mode: 'chat' }), 'Repository Analysis');
  assert.equal(
    classifyMessageContentType({ mode: 'chat', content: 'Here is code:\n```ts\nconst x = 1;\n```' }),
    'Code & Technical Answer'
  );
  assert.equal(classifyMessageContentType({ mode: 'chat', content: 'Hello world' }), 'General AI Response');

  const convRoutes = readRepo('backend/api/src/modules/chat/routes/conversation.routes.ts');
  assert.equal(convRoutes.includes("router.patch('/:id/messages/:messageId/feedback'"), true);

  const adminRoutes = readRepo('backend/api/src/modules/admin/routes/adminControl.routes.ts');
  assert.equal(
    adminRoutes.includes("router.get('/chat-feedback', requireAdminPermission('monitoring.read'), AdminControlController.getChatFeedback)"),
    true
  );

  const messageItem = readRepo('frontend/src/features/chat/MessageItem.tsx');
  assert.equal(messageItem.includes('/messages/${message.id}/feedback'), true);

  const adminPage = readRepo('frontend/src/features/admin/AdminControlCenter.tsx');
  assert.equal(adminPage.includes('/api/admin/control/chat-feedback'), true);
  assert.equal(adminPage.includes('ChatFeedbackSection'), true);
});

test('Persistent AI Memory, Hybrid RAG, GitHub Intelligence, and safe schema guard', () => {
  const memSvc = readRepo('backend/api/src/modules/ai/services/memory.service.ts');
  const hybridRag = readRepo('backend/api/src/modules/ai/services/hybridRag.service.ts');
  const memRoutes = readRepo('backend/api/src/modules/ai/routes/memory.routes.ts');
  const convCtrl = readRepo('backend/api/src/modules/chat/controllers/conversation.controller.ts');
  const webhookCtrl = readRepo('backend/api/src/modules/github/controllers/webhook.controller.ts');
  const serverSrc = readRepo('backend/api/src/server.ts');

  // Expanded memory layers + cross-conversation retrieval + secret protection
  assert.equal(memSvc.includes("'Decisions'"), true);
  assert.equal(memSvc.includes("'Tasks'"), true);
  assert.equal(memSvc.includes("'Bugs'"), true);
  assert.equal(memSvc.includes('retrieveRelevantConversationSnippets'), true);
  assert.equal(memSvc.includes('extractAndPersistFromTurn'), true);
  assert.equal(memSvc.includes('containsSensitiveSecret'), true);

  // Hybrid RAG combines indexed CodeChunk, MemoryService, and GitHubService
  assert.equal(hybridRag.includes('retrieveIndexedCodeChunks'), true);
  assert.equal(hybridRag.includes('GitHubService.getChatContextForUser'), true);
  assert.equal(hybridRag.includes('[SOURCE VERIFICATION POLICY]'), true);
  assert.equal(convCtrl.includes('HybridRagService.buildUnifiedContext'), true);
  assert.equal(convCtrl.includes('MemoryService.extractAndPersistFromTurn'), true);

  // Continuous sync + Memory Dashboard intelligence endpoints + idempotent startup schema guard
  assert.equal(webhookCtrl.includes('GitHubService.invalidateUserRepoCache'), true);
  assert.equal(memRoutes.includes("router.get('/intelligence'"), true);
  assert.equal(memRoutes.includes("router.post('/sync'"), true);
  assert.equal(serverSrc.includes('ensureCriticalSchemaColumns'), true);
});

test('Resume Analyzer: bounded queue enqueue, duplicate prevention, decoupled live job matching, and safe OCR header', () => {
  const queueSrc = readRepo('backend/api/src/jobs/queues/resume_analysis.queue.ts');
  const ctrlSrc = readRepo('backend/api/src/modules/resume-analyzer/controllers/resume.controller.ts');
  const pipelineSrc = readRepo('backend/api/src/modules/resume-analyzer/services/resumePipeline.ts');
  const extractorSrc = readRepo('backend/api/src/modules/resume-analyzer/services/pdfExtractor.ts');
  const frontendApiSrc = readRepo('frontend/src/features/resume-analyzer/resume.api.ts');

  assert.equal(queueSrc.includes('Redis queue enqueue timeout'), true);
  assert.equal(ctrlSrc.includes('existingActive'), true);
  assert.equal(ctrlSrc.includes("processingMode: 'deduplicated'"), true);
  assert.equal(pipelineSrc.includes('Non-fatal job match failure'), true);
  assert.equal(extractorSrc.includes("'x-goog-api-key': apiKey"), true);
  assert.equal(extractorSrc.includes('?key='), false);
  assert.equal(frontendApiSrc.includes('timeout: 45000'), true);
  assert.equal(frontendApiSrc.includes('timeout: 60000'), true);
});

test('Profile performance & Customize Cover: supports gradients, compressed images, URLs, reset, and async activity', () => {
  const { preferencesSchema } = require(path.resolve(
    __dirname,
    '../dist/modules/profile/services/profile.service.js'
  ));
  assert.ok(
    preferencesSchema.parse({
      coverImageUrl: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 45%, #0f172a 100%)',
    })
  );
  assert.ok(preferencesSchema.parse({ coverImageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4' }));
  assert.ok(preferencesSchema.parse({ coverImageUrl: 'https://example.com/banner.jpg' }));
  assert.ok(preferencesSchema.parse({ coverImageUrl: '' }));
  assert.throws(() =>
    preferencesSchema.parse({ coverImageUrl: 'linear-gradient(red, blue); background: url(https://evil.test)' })
  );
  assert.throws(() => preferencesSchema.parse({ coverImageUrl: 'javascript:alert(1)' }));

  const profileSvcSrc = readRepo('backend/api/src/modules/profile/services/profile.service.ts');
  assert.equal(profileSvcSrc.includes('await recordProfileActivity('), false);
  assert.equal(profileSvcSrc.includes('void recordProfileActivity('), true);
  assert.equal(profileSvcSrc.includes('void revokeUserSessions('), true);

  const profileUiSrc = readRepo('frontend/src/features/profile/ProfilePageContent.tsx');
  assert.equal(profileUiSrc.includes('compressCoverImage'), true);
  assert.equal(profileUiSrc.includes('Reset to Default'), true);
});

test('Auth, OAuth, One-Click Login & Email Delivery: envelope, race guard, welcome email, and password reset', () => {
  const interviewerCtrl = readRepo('backend/api/src/modules/interviewer/interviewer.controller.ts');
  const interviewerSvc = readRepo('backend/api/src/modules/interviewer/interviewer.service.ts');
  const authCtrl = readRepo('backend/api/src/modules/auth/controllers/auth.controller.ts');
  const authSvc = readRepo('backend/api/src/modules/auth/services/auth.service.ts');
  const emailDispatcher = readRepo('backend/api/src/modules/notifications/services/emailDispatcher.service.ts');
  const authProvider = readRepo('frontend/src/providers/AuthProvider.tsx');
  const firebaseClient = readRepo('frontend/src/lib/firebase.ts');
  const forgotPwdPage = readRepo('frontend/src/app/forgot-password/page.tsx');

  // 1. One-click interviewer login returns canonical { success: true, data: { user, accessToken, refreshToken } } and public app URL
  assert.equal(interviewerCtrl.includes('success: true,'), true);
  assert.equal(interviewerCtrl.includes("redirectTo: '/interviewer'"), true);
  assert.equal(interviewerSvc.includes('getPublicAppUrl()'), true);
  assert.equal(interviewerSvc.includes("process.env.FRONTEND_URL || 'http://localhost:3000'"), false);

  // 2. AuthProvider guards against stale checkAuth() race, syncs tabs via storage, and verifies token before success toast
  assert.equal(authProvider.includes('authEpochRef'), true);
  assert.equal(authProvider.includes("event.key === 'cortexcode_logout_at'"), true);
  assert.equal(authProvider.includes('if (!token && !readValidAccessToken())'), true);

  // 3. Firebase client caches auth instance, skips unnecessary signOut, and enforces provider fetch timeouts
  assert.equal(firebaseClient.includes('cachedAuthPromise'), true);
  assert.equal(firebaseClient.includes('if (auth.currentUser)'), true);
  assert.equal(firebaseClient.includes('AbortSignal.timeout(4000)'), true);

  // 4. OAuth new users trigger idempotent welcome email; forgotPassword guards suspended accounts and cleans up on send failure
  assert.equal(authSvc.includes('let isNewUser = false;'), true);
  assert.equal(authCtrl.includes('if (result.isNewUser)'), true);
  assert.equal(authCtrl.includes("eventId: `auth_welcome_${user.id}`"), true);
  assert.equal(authCtrl.includes("user.accountStatus === 'suspended'"), true);

  // 5. EmailDispatcher resolves Gmail From on Resend sandbox fallback, bypasses Resend sandbox when Gmail/SMTP is configured, and bounds Resend HTTP fetch
  assert.equal(emailDispatcher.includes('resolveSmtpFrom'), true);
  assert.equal(emailDispatcher.includes('sendViaSmtpWithFallback'), true);
  assert.equal(emailDispatcher.includes('excludeResendSmtp'), true);
  assert.equal(emailDispatcher.includes('getSmtpTransporter(undefined, true)'), true);
  assert.equal(emailDispatcher.includes('AbortSignal.timeout('), true);
  assert.equal(emailDispatcher.includes('input.interactiveFast ? 6000 : 10000'), true);

  // 6. Forgot password rejects unregistered emails without issuing OTPs or sending emails
  assert.equal(authCtrl.includes('No account found with this email address. Please check your email or create an account.'), true);
  assert.equal(forgotPwdPage.includes('Create an account'), true);
});

test('Forgot Password: unregistered email returns 404 and never generates OTP or sends email', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { AuthController } = require(path.resolve(__dirname, '../dist/modules/auth/controllers/auth.controller.js'));
  const { AuthChallengeService } = require(path.resolve(__dirname, '../dist/modules/auth/services/authChallenge.service.js'));
  const { EmailDispatcherService } = require(path.resolve(__dirname, '../dist/modules/notifications/services/emailDispatcher.service.js'));

  const origFindUser = prisma.user.findUnique;
  const origIssue = AuthChallengeService.issueChallenge;
  const origSend = EmailDispatcherService.sendEmail;
  let issuedCalled = false;
  let sendCalled = false;

  try {
    prisma.user.findUnique = async () => null;
    AuthChallengeService.issueChallenge = async () => {
      issuedCalled = true;
      throw new Error('Should not issue OTP for unregistered email');
    };
    EmailDispatcherService.sendEmail = async () => {
      sendCalled = true;
      throw new Error('Should not send email for unregistered email');
    };

    const out = { statusCode: 200, body: null };
    const res = {
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; },
    };

    await AuthController.forgotPassword({ body: { email: 'unregistered-user@example.com' }, ip: '127.0.0.1' }, res);
    assert.equal(out.statusCode, 404);
    assert.equal(out.body?.success, false);
    assert.equal(
      out.body?.error?.message,
      'No account found with this email address. Please check your email or create an account.'
    );
    assert.equal(issuedCalled, false);
    assert.equal(sendCalled, false);
  } finally {
    prisma.user.findUnique = origFindUser;
    AuthChallengeService.issueChallenge = origIssue;
    EmailDispatcherService.sendEmail = origSend;
  }
});

test('Math & Markdown rendering: formats inline/block LaTeX without corrupting currency or code', () => {
  const mathFmtSrc = readRepo('frontend/src/features/chat/mathFormatter.ts');
  const messageItemSrc = readRepo('frontend/src/features/chat/MessageItem.tsx');
  const modePromptsSrc = readRepo('backend/api/src/modules/ai/services/modePrompts.ts');

  assert.equal(mathFmtSrc.includes('export function formatLatexMath('), true);
  assert.equal(mathFmtSrc.includes('export function tokenizeInlineWithMath('), true);
  assert.equal(mathFmtSrc.includes('export function extractBlockMath('), true);
  assert.equal(mathFmtSrc.includes('isLikelyCurrencyOrVariable'), true);

  assert.equal(messageItemSrc.includes('tokenizeInlineWithMath(text)'), true);
  assert.equal(messageItemSrc.includes('extractBlockMath(lines, i)'), true);
  assert.equal(modePromptsSrc.includes('n! = n × (n − 1)!'), true);
});

test('Help & Support: resolved tickets are permanently locked across user and admin APIs and read-only in UI', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { SupportService } = require(path.resolve(__dirname, '../dist/modules/support/support.service.js'));
  const userSupportUi = readRepo('frontend/src/app/support/page.tsx');
  const adminSupportUi = readRepo('frontend/src/features/admin/SupportAdminSection.tsx');

  const origFindFirst = prisma.supportTicket.findFirst;
  const origFindUnique = prisma.supportTicket.findUnique;
  const resolvedTicket = {
    id: 'tkt-resolved-1',
    ticketCode: 'SUP-9999',
    userId: 'user-1',
    status: 'resolved',
    priority: 'medium',
    subject: 'Resolved Issue',
    user: { id: 'user-1', name: 'Test User', email: 'user@example.com' },
  };
  const adminCtx = {
    userId: 'admin-1',
    email: 'yashashyashash1@gmail.com',
    level: 'MAIN_SUPER_ADMIN',
    isMainSuperAdmin: true,
    isLocked: false,
    permissions: ['users.read', 'users.manage'],
  };

  try {
    prisma.supportTicket.findFirst = async () => resolvedTicket;
    prisma.supportTicket.findUnique = async () => resolvedTicket;

    await assert.rejects(
      () => SupportService.addUserMessage('user-1', 'tkt-resolved-1', 'Follow up', []),
      (err) => err?.status === 409 && /resolved and is now closed/i.test(err.message)
    );

    await assert.rejects(
      () => SupportService.updateUserTicketStatus('user-1', 'tkt-resolved-1', 'reopened'),
      (err) => err?.status === 409 && /cannot be reopened/i.test(err.message)
    );

    await assert.rejects(
      () => SupportService.addAdminReply(adminCtx, 'tkt-resolved-1', 'Admin follow up', []),
      (err) => err?.status === 409 && /resolved and is now closed/i.test(err.message)
    );

    await assert.rejects(
      () => SupportService.updateAdminTicket(adminCtx, 'tkt-resolved-1', { status: 'open', priority: 'high' }),
      (err) => err?.status === 409 && /cannot be modified or reopened/i.test(err.message)
    );
  } finally {
    prisma.supportTicket.findFirst = origFindFirst;
    prisma.supportTicket.findUnique = origFindUnique;
  }

  assert.equal(userSupportUi.includes('This ticket has been resolved and is now closed.'), true);
  assert.equal(userSupportUi.includes('Reopen Issue'), false);
  assert.equal(adminSupportUi.includes('This ticket has been resolved and is now closed.'), true);
  assert.equal(adminSupportUi.includes("disabled={updatingMeta || detail.status === 'resolved'}"), true);
});

test('Settings performance & Logo consistency: lazy per-section loading and unified GitHubLogo', () => {
  const settingsSrc = readRepo('frontend/src/features/settings/SettingsCenter.tsx');
  const loginSrc = readRepo('frontend/src/app/login/page.tsx');
  const registerSrc = readRepo('frontend/src/app/register/page.tsx');
  const githubSettingsSrc = readRepo('frontend/src/app/settings/github/page.tsx');

  // Settings loads profile immediately and fetches secondary sections lazily without activeTheme reload loop
  assert.equal(settingsSrc.includes('loadSectionData'), true);
  assert.equal(settingsSrc.includes('loadedSectionsRef'), true);
  assert.equal(settingsSrc.includes('}, [applyPreferences]);'), true);

  // Unified GitHubLogo used across Settings, Login, Register, and GitHub Settings
  assert.equal(settingsSrc.includes('<GitHubLogo'), true);
  assert.equal(loginSrc.includes('<GitHubLogo'), true);
  assert.equal(registerSrc.includes('<GitHubLogo'), true);
  assert.equal(githubSettingsSrc.includes('<GitHubLogo'), true);
});

test('Support thumbnails & non-blocking reply email: authenticated fallback and per-reply notification', () => {
  const thumbSrc = readRepo('frontend/src/features/support/SupportAttachmentThumb.tsx');
  const adminSupportSrc = readRepo('frontend/src/features/admin/SupportAdminSection.tsx');
  const userSupportSrc = readRepo('frontend/src/app/support/page.tsx');
  const supportSvcSrc = readRepo('backend/api/src/modules/support/support.service.ts');

  assert.equal(thumbSrc.includes('toDirectAttachmentPath'), true);
  assert.equal(thumbSrc.includes("responseType: 'blob'"), true);
  assert.equal(adminSupportSrc.includes('<SupportAttachmentThumb'), true);
  assert.equal(userSupportSrc.includes('<SupportAttachmentThumb'), true);
  assert.equal(supportSvcSrc.includes('void NotificationService.notify('), true);
  assert.equal(supportSvcSrc.includes('eventId: `support_user_reply_${msg.id}`'), true);
});

test('Forgot password & admin OTP use interactiveFast bounded email retries, sessionStorage recovery, and currentPassword check', () => {
  const dispatcherSrc = readRepo('backend/api/src/modules/notifications/services/emailDispatcher.service.ts');
  const authCtrlSrc = readRepo('backend/api/src/modules/auth/controllers/auth.controller.ts');
  const adminOtpSrc = readRepo('backend/api/src/modules/admin/services/adminOtp.service.ts');
  const forgotPageSrc = readRepo('frontend/src/app/forgot-password/page.tsx');
  const adminControlUiSrc = readRepo('frontend/src/features/admin/AdminControlCenter.tsx');
  const adminLockScreenSrc = readRepo('frontend/src/features/admin/AdminLockScreen.tsx');

  assert.equal(dispatcherSrc.includes('interactiveFast?: boolean'), true);
  assert.equal(authCtrlSrc.includes('interactiveFast: true'), true);
  assert.equal(adminOtpSrc.includes('interactiveFast: true'), true);
  assert.equal(forgotPageSrc.includes("RESET_STORAGE_KEY = 'cortexcode_pwd_reset_flow'"), true);
  assert.equal(forgotPageSrc.includes('new AbortController()'), true);
  assert.equal(forgotPageSrc.includes('timeout: 15000'), true);
  assert.equal(adminControlUiSrc.includes('currentPassword: superPassword'), true);
  assert.equal(adminLockScreenSrc.includes('currentPassword: password'), true);
});

test('AdminControlController.requestOtp strictly verifies currentPassword before generating any OTP', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { hashPassword } = require(path.resolve(__dirname, '../dist/shared/utils/password.js'));
  const { AdminOtpService } = require(path.resolve(__dirname, '../dist/modules/admin/services/adminOtp.service.js'));
  const { AdminControlController } = require(path.resolve(__dirname, '../dist/modules/admin/controllers/adminControl.controller.js'));

  const origFindUnique = prisma.user.findUnique;
  const origRequestOtp = AdminOtpService.requestOtp;
  const origAuditCreate = prisma.adminAuditLog.create;

  let otpCalled = 0;
  let auditActions = [];
  const validHash = await hashPassword('CorrectAdminPass#123');

  prisma.user.findUnique = async () => ({ passwordHash: validHash });
  AdminOtpService.requestOtp = async () => {
    otpCalled += 1;
    return { expiresInSeconds: 600, deliveryChannel: 'email' };
  };
  prisma.adminAuditLog.create = async (args) => {
    if (args?.data?.action) auditActions.push(args.data.action);
    return { id: 'audit-1' };
  };

  function makeRes() {
    const out = { statusCode: 200, body: null };
    return {
      status(code) {
        out.statusCode = code;
        return this;
      },
      json(payload) {
        out.body = payload;
        return out;
      },
      out,
    };
  }

  try {
    // 1. Missing currentPassword -> 400, no OTP generated
    const resMissing = makeRes();
    await AdminControlController.requestOtp(
      {
        body: { purpose: 'create_secondary_admin' },
        adminContext: { userId: 'admin-1', email: 'admin@example.com', role: 'MAIN_SUPER_ADMIN', sessionId: 's1' },
        ip: '127.0.0.1',
        headers: {},
      },
      resMissing
    );
    assert.equal(resMissing.out.statusCode, 400);
    assert.equal(otpCalled, 0);

    // 2. Wrong currentPassword -> 401, audit logged, no OTP generated
    const resWrong = makeRes();
    await AdminControlController.requestOtp(
      {
        body: { purpose: 'create_secondary_admin', currentPassword: 'WrongPassword#999' },
        adminContext: { userId: 'admin-1', email: 'admin@example.com', role: 'MAIN_SUPER_ADMIN', sessionId: 's1' },
        ip: '127.0.0.1',
        headers: {},
      },
      resWrong
    );
    assert.equal(resWrong.out.statusCode, 401);
    assert.equal(otpCalled, 0);
    assert.equal(auditActions.includes('ADMIN_OTP_PASSWORD_FAILED'), true);

    // 3. Correct currentPassword -> 200, OTP generated once
    const resOk = makeRes();
    await AdminControlController.requestOtp(
      {
        body: { purpose: 'create_secondary_admin', currentPassword: 'CorrectAdminPass#123' },
        adminContext: { userId: 'admin-1', email: 'admin@example.com', role: 'MAIN_SUPER_ADMIN', sessionId: 's1' },
        ip: '127.0.0.1',
        headers: {},
      },
      resOk
    );
    assert.equal(resOk.out.statusCode, 200);
    assert.equal(otpCalled, 1);
  } finally {
    prisma.user.findUnique = origFindUnique;
    AdminOtpService.requestOtp = origRequestOtp;
    prisma.adminAuditLog.create = origAuditCreate;
  }
});

test('Support notifications: reply-only, status-only, combined reply+status, owner isolation, and failure tracking', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { SupportService } = require(path.resolve(__dirname, '../dist/modules/support/support.service.js'));
  const { NotificationService } = require(path.resolve(__dirname, '../dist/modules/notifications/services/notification.service.js'));

  const origTicketFindUnique = prisma.supportTicket.findUnique;
  const origTicketUpdate = prisma.supportTicket.update;
  const origTransaction = prisma.$transaction;
  const origGetAdminDetail = SupportService.getAdminTicketDetail;
  const origNotify = NotificationService.notify;

  const notifyCalls = [];
  const ticketUpdates = [];
  let auditSeq = 0;
  let msgSeq = 0;

  let currentTicket = {
    id: 'ticket-user-a',
    ticketCode: 'CC-SUP-101',
    subject: 'Login issue on workspace',
    category: 'technical_error',
    customReason: null,
    status: 'open',
    priority: 'high',
    timezone: 'UTC',
    assignedAdminId: null,
    resolvedAt: null,
    expectedResolutionAt: null,
    userId: 'user-a',
    user: { id: 'user-a', name: 'User A', email: 'user-a@example.com' },
  };

  prisma.supportTicket.findUnique = async () => currentTicket;
  prisma.supportTicket.update = async (args) => {
    ticketUpdates.push(args.data);
    return currentTicket;
  };
  prisma.$transaction = async (fn) => {
    const tx = {
      supportTicket: {
        updateMany: async () => ({ count: 1 }),
      },
      supportTicketMessage: {
        create: async (args) => {
          msgSeq += 1;
          return { id: `msg-${msgSeq}`, ...args.data };
        },
      },
      supportTicketStatusHistory: {
        create: async () => ({ id: `hist-${msgSeq}` }),
      },
      adminAuditLog: {
        create: async () => {
          auditSeq += 1;
          return { id: `audit-${auditSeq}` };
        },
      },
    };
    return fn(tx);
  };
  SupportService.getAdminTicketDetail = async () => ({ id: currentTicket.id, status: currentTicket.status });

  let nextEmailResult = { success: true, provider: 'resend_api', providerMessageId: 're_123' };
  NotificationService.notify = async (input) => {
    notifyCalls.push(input);
    return {
      notification: { id: `notif-${notifyCalls.length}` },
      deduplicated: false,
      emailDeliveryPromise: Promise.resolve(nextEmailResult),
    };
  };

  const adminCtx = { userId: 'admin-1', email: 'admin@example.com', level: 'MAIN_SUPER_ADMIN', sessionId: 's-1' };

  try {
    // 1. Combined admin reply + status change (open -> in_progress) sends ONE email containing both
    await SupportService.addAdminReply(adminCtx, currentTicket.id, 'We are investigating your workspace login.', [], 'in_progress');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(notifyCalls.length, 1);
    assert.equal(notifyCalls[0].userId, 'user-a');
    assert.equal(notifyCalls[0].email.subject.includes('CC-SUP-101'), true);
    assert.equal(notifyCalls[0].email.subject.includes('IN PROGRESS'), true);
    assert.equal(notifyCalls[0].email.text.includes('We are investigating your workspace login.'), true);
    assert.equal(notifyCalls[0].email.text.includes('OPEN → IN PROGRESS'), true);
    assert.equal(ticketUpdates.some((u) => u.emailDeliveryStatus === 'provider_accepted'), true);

    // 2. Status-only update (in_progress -> pending) sends distinct email with unique auditLog eventId
    currentTicket = { ...currentTicket, status: 'in_progress' };
    await SupportService.updateAdminTicket(adminCtx, currentTicket.id, { status: 'pending', note: 'Waiting on DNS' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(notifyCalls.length, 2);
    assert.equal(notifyCalls[1].userId, 'user-a');
    assert.equal(notifyCalls[1].eventId, 'support_user_update_audit-2');
    assert.equal(notifyCalls[1].email.subject.includes('PENDING'), true);
    assert.equal(notifyCalls[1].email.text.includes('Waiting on DNS'), true);

    // 3. Rapid second status update (pending -> resolved) in same second does NOT collide and tracks email failure accurately
    currentTicket = { ...currentTicket, status: 'pending' };
    nextEmailResult = { success: false, provider: 'smtp', error: 'SMTP connection refused' };
    await SupportService.updateAdminTicket(adminCtx, currentTicket.id, { status: 'resolved', note: 'Issue fixed' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(notifyCalls.length, 3);
    assert.equal(notifyCalls[2].eventId, 'support_user_update_audit-3');
    assert.equal(notifyCalls[2].email.subject.includes('Ticket Resolved'), true);
    assert.equal(
      ticketUpdates.some((u) => u.emailDeliveryStatus === 'failed' && String(u.lastEmailError).includes('SMTP connection refused')),
      true
    );
  } finally {
    prisma.supportTicket.findUnique = origTicketFindUnique;
    prisma.supportTicket.update = origTicketUpdate;
    prisma.$transaction = origTransaction;
    SupportService.getAdminTicketDetail = origGetAdminDetail;
    NotificationService.notify = origNotify;
  }
});

test('Forgot Password: slow email provider (>2.5s) persists EmailOutboxJob and returns 202 queued immediately without blocking UI', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { AuthController } = require(path.resolve(__dirname, '../dist/modules/auth/controllers/auth.controller.js'));
  const { AuthChallengeService } = require(path.resolve(__dirname, '../dist/modules/auth/services/authChallenge.service.js'));
  const { EmailOutboxService } = require(path.resolve(__dirname, '../dist/modules/notifications/services/emailOutbox.service.js'));

  const origFindUser = prisma.user.findUnique;
  const origIssue = AuthChallengeService.issueChallenge;
  const origEnqueue = EmailOutboxService.enqueue;
  const origProcessNow = EmailOutboxService.processJobNow;

  let persistedBeforeAck = false;
  prisma.user.findUnique = async () => ({
    id: 'user-slow-smtp',
    name: 'Slow SMTP User',
    email: 'slow@example.com',
    accountStatus: 'active',
  });
  AuthChallengeService.issueChallenge = async () => ({
    challengeId: 'ch-slow-1',
    otpCode: '654321',
    resetToken: 'tok-slow-1',
    expiresAt: new Date(Date.now() + 300_000),
  });
  EmailOutboxService.enqueue = async () => {
    persistedBeforeAck = true;
    return {
      job: {
        id: 'outbox-job-1',
        eventId: 'pwd_reset_ch-slow-1',
        status: 'queued',
        provider: null,
        providerMessageId: null,
        lastError: null,
      },
      deduplicated: false,
    };
  };
  let slowTimer = null;
  EmailOutboxService.processJobNow = () =>
    new Promise((resolve) => {
      slowTimer = setTimeout(() => resolve({ success: true, provider: 'smtp', providerMessageId: 'msg-1' }), 4000);
    });

  const out = { statusCode: 0, body: null };
  const res = {
    status(code) {
      out.statusCode = code;
      return this;
    },
    json(payload) {
      out.body = payload;
      return out;
    },
  };

  try {
    const start = Date.now();
    await AuthController.forgotPassword(
      { body: { email: 'slow@example.com' }, ip: '127.0.0.1' },
      res
    );
    const elapsedMs = Date.now() - start;
    assert.equal(persistedBeforeAck, true);
    assert.equal(out.statusCode, 202);
    assert.equal(out.body?.success, true);
    assert.equal(out.body?.data?.emailDelivery, 'queued');
    assert.equal(out.body?.data?.jobId, 'outbox-job-1');
    assert.equal(elapsedMs < 3500, true);
  } finally {
    if (slowTimer) clearTimeout(slowTimer);
    prisma.user.findUnique = origFindUser;
    AuthChallengeService.issueChallenge = origIssue;
    EmailOutboxService.enqueue = origEnqueue;
    EmailOutboxService.processJobNow = origProcessNow;
  }
});

test('EmailDispatcher: never defaults to onboarding@resend.dev and does not treat RESEND_API_KEY as Resend SMTP', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { EmailDispatcherService, getEmailProviderConfig } = require(
    path.resolve(__dirname, '../dist/modules/notifications/services/emailDispatcher.service.js')
  );

  const savedEnv = { ...process.env };
  const origFindLog = prisma.notificationDeliveryLog.findUnique;
  const origUpsertLog = prisma.notificationDeliveryLog.upsert;
  prisma.notificationDeliveryLog.findUnique = async () => null;
  prisma.notificationDeliveryLog.upsert = async () => ({ id: 'log-1' });

  try {
    process.env.RESEND_API_KEY = 're_test_key_only';
    delete process.env.RESEND_SMTP_PASS;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_FROM;
    process.env.EMAIL_TRANSPORT = 'auto';

    const cfg = getEmailProviderConfig();
    assert.equal(cfg.resendApiConfigured, true);
    assert.equal(cfg.resendSmtpConfigured, false);
    assert.equal(cfg.from, '');

    process.env.RESEND_FROM_EMAIL = 'CortexCode <onboarding@resend.dev>';
    process.env.EMAIL_TRANSPORT = 'resend';
    const res = await EmailDispatcherService.sendEmail({
      eventId: 'test-sandbox-block-1',
      to: 'real-user@gmail.com',
      subject: 'Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.equal(res.success, false);
    assert.equal(String(res.error).includes('onboarding@resend.dev'), true);

    const { PASSWORD_RESET_OTP_VALIDITY_SECONDS } = require(
      path.resolve(__dirname, '../dist/modules/auth/services/authChallenge.service.js')
    );
    assert.equal(PASSWORD_RESET_OTP_VALIDITY_SECONDS, 300);
  } finally {
    process.env = savedEnv;
    prisma.notificationDeliveryLog.findUnique = origFindLog;
    prisma.notificationDeliveryLog.upsert = origUpsertLog;
  }
});

test('Secondary Admin: durable outbox OTP/invite/create, no plaintext password in email, and responsive controls', () => {
  const adminOtpSrc = readRepo('backend/api/src/modules/admin/services/adminOtp.service.ts');
  const adminMgmtSrc = readRepo('backend/api/src/modules/admin/services/adminManagement.service.ts');
  const adminCtrlUi = readRepo('frontend/src/features/admin/AdminControlCenter.tsx');
  const adminSectionUi = readRepo('frontend/src/features/admin/AdminsAuditSettingsSection.tsx');

  assert.equal(adminOtpSrc.includes('EmailOutboxService.enqueue'), true);
  assert.equal(adminMgmtSrc.includes('EmailOutboxService.enqueue'), true);
  assert.equal(adminMgmtSrc.includes('admin_invite_${invitation.id}'), true);
  // Ensure plaintext generatedPassword is never embedded in email HTML/text
  assert.equal(adminMgmtSrc.includes('Temporary Password: ${generatedPassword}'), false);
  assert.equal(adminMgmtSrc.includes('setupPasswordUrl'), true);
  assert.equal(adminCtrlUi.includes('if (inviting || adminActionRef.current)'), true);
  assert.equal(adminCtrlUi.includes('onRefreshAdmins'), true);
  assert.equal(adminSectionUi.includes('onRefreshAdmins?.()'), true);
});

test('Email Infrastructure: missing outbox recovery, exact sender domain, out-of-order webhook guard, and resume critical email', async () => {
  const prisma = require(path.resolve(__dirname, '../dist/config/prisma.js')).default;
  const { NotificationService } = require(
    path.resolve(__dirname, '../dist/modules/notifications/services/notification.service.js')
  );
  const { EmailOutboxService } = require(
    path.resolve(__dirname, '../dist/modules/notifications/services/emailOutbox.service.js')
  );
  const { extractEmailDomain, shouldTransitionEmailStatus } = require(
    path.resolve(__dirname, '../dist/modules/notifications/services/emailDispatcher.service.js')
  );

  // 1. Exact sender domain extraction & out-of-order webhook monotonic transition guard
  assert.equal(extractEmailDomain('CortexCode <noreply@mail.cortexcode.dev>'), 'mail.cortexcode.dev');
  assert.equal(extractEmailDomain('plain@example.org'), 'example.org');
  assert.equal(shouldTransitionEmailStatus('delivered', 'sent'), false);
  assert.equal(shouldTransitionEmailStatus('delivered', 'delayed'), false);
  assert.equal(shouldTransitionEmailStatus('provider_accepted', 'delivered'), true);
  assert.equal(shouldTransitionEmailStatus('delivered', 'bounced'), true);

  // 2. Resume completion notification is critical so optional AI prefs cannot suppress it
  const resumeSrc = readRepo('backend/api/src/modules/resume-analyzer/services/resumePipeline.ts');
  assert.equal(resumeSrc.includes('critical: true'), true);

  // 3. Existing notification with missing EmailOutboxJob recovers and dispatches the missing job
  const origFindUser = prisma.user.findUnique;
  const origFindNotif = prisma.notification.findUnique;
  const origFindJob = prisma.emailOutboxJob.findUnique;
  const origEnqueue = EmailOutboxService.enqueue;
  const origProcessNow = EmailOutboxService.processJobNow;

  let recoveredEventId = null;
  let processedJobId = null;

  prisma.user.findUnique = async () => ({
    id: 'user-rec-1',
    email: 'recover@example.com',
    name: 'Recover User',
    preferences: { emailNotifications: true },
    accountStatus: 'active',
  });
  prisma.notification.findUnique = async () => ({
    id: 'notif-existing-1',
    userId: 'user-rec-1',
    eventId: 'auth_welcome_user-rec-1',
  });
  prisma.emailOutboxJob.findUnique = async () => null;
  EmailOutboxService.enqueue = async (input) => {
    recoveredEventId = input.eventId;
    return {
      job: {
        id: 'recovered-job-1',
        eventId: input.eventId,
        status: 'queued',
        provider: null,
        providerMessageId: null,
        lastError: null,
      },
      deduplicated: false,
    };
  };
  EmailOutboxService.processJobNow = async (jobId) => {
    processedJobId = jobId;
    return { success: true, provider: 'resend_api', providerMessageId: 're_rec_1' };
  };

  try {
    const res = await NotificationService.notify({
      userId: 'user-rec-1',
      eventId: 'auth_welcome_user-rec-1',
      type: 'system',
      category: 'auth',
      critical: true,
      title: 'Welcome',
      content: 'Welcome to CortexCode',
      email: { subject: 'Welcome', html: '<p>Hi</p>', text: 'Hi' },
    });
    const emailRes = await res?.emailDeliveryPromise;
    assert.equal(recoveredEventId, 'auth_welcome_user-rec-1');
    assert.equal(processedJobId, 'recovered-job-1');
    assert.equal(emailRes?.success, true);
  } finally {
    prisma.user.findUnique = origFindUser;
    prisma.notification.findUnique = origFindNotif;
    prisma.emailOutboxJob.findUnique = origFindJob;
    EmailOutboxService.enqueue = origEnqueue;
    EmailOutboxService.processJobNow = origProcessNow;
  }
});

test.after(async () => {
  try {
    const { closeRedisConnection } = require(path.resolve(__dirname, '../dist/config/redis.js'));
    await closeRedisConnection();
  } catch {
    // Ignore if dist/config/redis.js is not loaded
  }
});

test('OTP validation performance & safety: non-blocking audit/metadata updates, parallel session revocation, and UI dedup', () => {
  const authSvc = readRepo('backend/api/src/modules/auth/services/auth.service.ts');
  const authCtrl = readRepo('backend/api/src/modules/auth/controllers/auth.controller.ts');
  const otpInput = readRepo('frontend/src/features/admin/SixDigitOtpInput.tsx');
  const lockScreen = readRepo('frontend/src/features/admin/AdminLockScreen.tsx');

  // 1. Main Admin session revocation runs in parallel and lastLoginAt/sessionLockedAt updates are non-blocking
  assert.equal(authSvc.includes('await Promise.all([\n        prisma.refreshToken.updateMany('), true);
  assert.equal(authSvc.includes('void prisma.user\n      .update('), true);
  assert.equal(authSvc.includes('void prisma.adminRole\n        .update('), true);

  // 2. Admin login OTP audit logs do not block the verification response
  assert.equal(authCtrl.includes('void prisma.adminAuditLog.create('), true);

  // 3. SixDigitOtpInput prevents duplicate concurrent verification and supports multi-digit autofill
  assert.equal(otpInput.includes('inFlightRef.current'), true);
  assert.equal(otpInput.includes('maxLength={1}'), false);

  // 4. AdminLockScreen prevents duplicate submit while unlock verification is in flight
  assert.equal(lockScreen.includes("if (unlocking) {\n      return { ok: false, message: 'Verification already in progress.' };"), true);
});

test('Workspace: automatically creates a fresh empty conversation on login/entry without reopening old chats', () => {
  const workspaceSrc = readRepo('frontend/src/app/workspace/page.tsx');
  const authProviderSrc = readRepo('frontend/src/providers/AuthProvider.tsx');

  assert.equal(authProviderSrc.includes("localStorage.setItem('cortexcode_start_new_chat', '1');"), true);
  assert.equal(workspaceSrc.includes('autoCreateConvRef'), true);
  assert.equal(workspaceSrc.includes('!forceNewChat && requestedChatId && requestedChatId !== DEFAULT_CONV_ID'), true);
  assert.equal(workspaceSrc.includes("apiClient\n          .post('/api/conversations'"), true);
  assert.equal(workspaceSrc.includes('const firstConv = Object.values(grouped).flat()[0];'), false);
});

test('Super Admin switching, real-time chat feedback, and attachment preview/download fallback', () => {
  const adminCenter = readRepo('frontend/src/features/admin/AdminControlCenter.tsx');
  const messageItem = readRepo('frontend/src/features/chat/MessageItem.tsx');
  const convCtrl = readRepo('backend/api/src/modules/chat/controllers/conversation.controller.ts');
  const socketSvc = readRepo('backend/api/src/modules/realtime/socket.service.ts');
  const supportCtrl = readRepo('backend/api/src/modules/support/support.controller.ts');
  const viewer = readRepo('frontend/src/features/support/SupportAttachmentViewer.tsx');

  // 1. AdminControlCenter hydrates cached admin context synchronously and unifies tab/URL navigation
  assert.equal(adminCenter.includes('const navigateToTab = useCallback('), true);
  assert.equal(adminCenter.includes('onNavigateTab={navigateToTab}'), true);
  assert.equal(adminCenter.includes("chat_feedback: ['overview', 'feedback']"), true);

  // 2. Chat feedback never fakes success on unsaved messages and emits realtime admin events
  assert.equal(messageItem.includes("toast.showWarning('Feedback Not Saved'"), true);
  assert.equal(convCtrl.includes("type: 'chat_feedback'"), true);
  assert.equal(socketSvc.includes("'chat_feedback'"), true);

  // 3. Support attachments fall back to authenticated JWT/cookie when signed URLs expire
  assert.equal(supportCtrl.includes('if (!viewerUserId && uid && sig && Number.isFinite(exp))'), true);
  assert.equal(viewer.includes('fetchAttachmentWithFallback'), true);
  assert.equal(viewer.includes('handleAuthenticatedDownload'), true);
  assert.equal(viewer.includes('handleAuthenticatedOpen'), true);
});
