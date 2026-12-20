import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.middleware';
import { passwordResetRateLimiter, adminOtpRateLimiter } from '../../../middleware/rateLimit.middleware';
import {
  requireAdminContext,
  requireAdminPermission,
  requireMainSuperAdmin,
  requireUnlockedAdminSession,
} from '../services/adminHierarchy';
import { AdminControlController } from '../controllers/adminControl.controller';

const router = Router();

// Single-use secondary admin activation (token-authenticated)
router.post('/activate', passwordResetRateLimiter, AdminControlController.activateInvitation);

// Authenticated presence heartbeat for live users tracking
router.post('/heartbeat', authenticate, AdminControlController.heartbeat);

// All administrative routes below require valid JWT + active AdminContext
router.use(authenticate, requireAdminContext);

// Session status, lock/unlock, and OTP request (must remain reachable while locked)
router.get('/me', AdminControlController.getMe);
router.post('/session/lock', AdminControlController.lockSession);
router.post('/session/unlock', adminOtpRateLimiter, AdminControlController.unlockSession);
router.post('/otp/request', adminOtpRateLimiter, requireMainSuperAdmin, AdminControlController.requestOtp);

// All operational & governance routes below strictly require an UNLOCKED admin session
router.use(requireUnlockedAdminSession);

router.get('/overview', requireAdminPermission('overview.read'), AdminControlController.getOverview);
router.get('/users', requireAdminPermission('users.read'), AdminControlController.listUsers);
router.get('/users/:userId', requireAdminPermission('users.read'), AdminControlController.getUserDetail);
router.patch('/users/:userId/status', requireAdminPermission('users.manage'), AdminControlController.setUserStatus);
router.post('/users/:userId/revoke-sessions', requireAdminPermission('sessions.manage'), AdminControlController.revokeUserSessions);

router.get('/live-sessions', requireAdminPermission('sessions.manage'), AdminControlController.getLiveSessions);
router.get('/subscriptions', requireAdminPermission('subscriptions.read'), AdminControlController.getSubscriptions);
router.get('/payments/:paymentId/receipt', requireAdminPermission('subscriptions.read'), AdminControlController.downloadPaymentReceipt);
router.get('/monitoring', requireAdminPermission('monitoring.read'), AdminControlController.getMonitoring);
router.get('/chat-feedback', requireAdminPermission('monitoring.read'), AdminControlController.getChatFeedback);
router.get('/notifications', requireAdminPermission('monitoring.read'), AdminControlController.getNotificationMetrics);
router.get('/diagnostics', requireAdminPermission('monitoring.read'), AdminControlController.getDiagnostics);
router.get('/email-diagnostics', requireMainSuperAdmin, AdminControlController.getEmailDiagnostics);
router.post('/email-diagnostics/send-test', adminOtpRateLimiter, requireMainSuperAdmin, AdminControlController.sendDiagnosticEmail);
router.post('/email-diagnostics/retry/:jobId', adminOtpRateLimiter, requireMainSuperAdmin, AdminControlController.retryEmailOutboxJob);
router.get('/audit-logs', requireAdminPermission('audit.read'), AdminControlController.listAuditLogs);

// Exclusive Main Super Admin Controls (Secondary Admins strictly managed by Main Admin)
router.get('/admins', requireMainSuperAdmin, AdminControlController.listAdmins);
router.post('/admins/create', requireMainSuperAdmin, AdminControlController.createSecondaryAdminDirect);
router.post('/admins/invite', requireMainSuperAdmin, AdminControlController.inviteSecondaryAdmin);
router.put('/admins/:userId/permissions', requireMainSuperAdmin, AdminControlController.updateAdminPermissions);
router.patch('/admins/:userId/status', requireMainSuperAdmin, AdminControlController.setAdminStatus);
router.post('/admins/:userId/reset-password', requireMainSuperAdmin, AdminControlController.resetSecondaryAdminPassword);
router.post('/admins/:userId/lock', requireMainSuperAdmin, AdminControlController.lockSecondaryAdmin);
router.post('/admins/:userId/unlock', requireMainSuperAdmin, AdminControlController.unlockSecondaryAdmin);
router.delete('/admins/:userId', requireMainSuperAdmin, AdminControlController.deleteSecondaryAdmin);
router.post('/admins/revoke-all-sessions', requireMainSuperAdmin, AdminControlController.revokeAllSecondarySessions);

export default router;
