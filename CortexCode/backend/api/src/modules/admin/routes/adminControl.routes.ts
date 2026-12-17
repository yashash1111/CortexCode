import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.middleware';
import { passwordResetRateLimiter } from '../../../middleware/rateLimit.middleware';
import {
  requireAdminContext,
  requireAdminPermission,
  requireMainSuperAdmin,
  requireUnlockedAdminSession,
} from '../services/adminHierarchy';
import { AdminControlController } from '../controllers/adminControl.controller';

const router = Router();

// Single-use secondary admin activation is permanently disabled under Sole Main Admin policy
router.post('/activate', passwordResetRateLimiter, (_req, res) => {
  return res.status(403).json({
    success: false,
    error: {
      code: 'SOLE_MAIN_ADMIN_POLICY',
      message: 'Secondary admin activation is permanently disabled. Only yashashyashash1@gmail.com holds administrative authority.',
    },
  });
});

// Authenticated presence heartbeat for live users tracking
router.post('/heartbeat', authenticate, AdminControlController.heartbeat);

// All administrative routes below require valid JWT + active AdminContext
router.use(authenticate, requireAdminContext);

// Session status, lock/unlock, and OTP request (must remain reachable while locked)
router.get('/me', AdminControlController.getMe);
router.post('/session/lock', AdminControlController.lockSession);
router.post('/session/unlock', passwordResetRateLimiter, AdminControlController.unlockSession);
router.post('/otp/request', passwordResetRateLimiter, requireMainSuperAdmin, AdminControlController.requestOtp);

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
router.get('/notifications', requireAdminPermission('monitoring.read'), AdminControlController.getNotificationMetrics);
router.get('/diagnostics', requireAdminPermission('monitoring.read'), AdminControlController.getDiagnostics);
router.get('/audit-logs', requireAdminPermission('audit.read'), AdminControlController.listAuditLogs);

// Exclusive Main Super Admin Controls (Secondary admin creation/promotion permanently disabled)
router.get('/admins', requireMainSuperAdmin, AdminControlController.listAdmins);
router.post('/admins/create', requireMainSuperAdmin, (_req, res) => {
  return res.status(403).json({
    success: false,
    error: {
      code: 'SOLE_MAIN_ADMIN_POLICY',
      message: 'Creating secondary admins is permanently disabled. yashashyashash1@gmail.com is the sole Main Admin.',
    },
  });
});
router.post('/admins/invite', requireMainSuperAdmin, (_req, res) => {
  return res.status(403).json({
    success: false,
    error: {
      code: 'SOLE_MAIN_ADMIN_POLICY',
      message: 'Inviting secondary admins is permanently disabled. yashashyash1@gmail.com is the sole Main Admin.',
    },
  });
});
router.put('/admins/:userId/permissions', requireMainSuperAdmin, (_req, res) => {
  return res.status(403).json({
    success: false,
    error: {
      code: 'SOLE_MAIN_ADMIN_POLICY',
      message: 'Secondary admin permissions are permanently disabled.',
    },
  });
});
router.patch('/admins/:userId/status', requireMainSuperAdmin, (_req, res) => {
  return res.status(403).json({
    success: false,
    error: {
      code: 'SOLE_MAIN_ADMIN_POLICY',
      message: 'Secondary admin accounts are permanently disabled.',
    },
  });
});
router.delete('/admins/:userId', requireMainSuperAdmin, AdminControlController.deleteSecondaryAdmin);
router.post('/admins/revoke-all-sessions', requireMainSuperAdmin, AdminControlController.revokeAllSecondarySessions);

export default router;
