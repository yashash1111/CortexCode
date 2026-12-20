import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { authRateLimiter, adminOtpRateLimiter } from '../../middleware/rateLimit.middleware';
import {
  requireAdminContext,
  requireAdminPermission,
  requireUnlockedAdminSession,
} from '../admin/services/adminHierarchy';
import { InterviewerController, requireInterviewerRole } from './interviewer.controller';

const router = Router();

// Public one-click interviewer login endpoints (strictly rate-limited)
router.post('/auth/request-link', adminOtpRateLimiter, InterviewerController.requestLink);
router.post('/auth/verify-link', authRateLimiter, InterviewerController.verifyLink);

// Authenticated interviewer dashboard endpoint (RBAC enforced server-side)
router.get('/dashboard', authenticate, requireInterviewerRole, InterviewerController.getDashboard);

// Admin interviewer lifecycle management (strictly guarded)
router.get(
  '/admin/list',
  authenticate,
  requireAdminContext,
  requireUnlockedAdminSession,
  requireAdminPermission('users.manage'),
  InterviewerController.listInterviewers,
);
router.post(
  '/admin/invite',
  authenticate,
  requireAdminContext,
  requireUnlockedAdminSession,
  requireAdminPermission('users.manage'),
  InterviewerController.inviteInterviewer,
);
router.patch(
  '/admin/:userId/revoke',
  authenticate,
  requireAdminContext,
  requireUnlockedAdminSession,
  requireAdminPermission('users.manage'),
  InterviewerController.revokeInterviewer,
);

export default router;
