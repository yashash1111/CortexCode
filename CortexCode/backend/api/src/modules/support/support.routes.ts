import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { authenticate } from '../../middleware/auth.middleware';
import {
  requireAdminContext,
  requireUnlockedAdminSession,
  requireAdminPermission,
} from '../admin/services/adminHierarchy';
import { SupportController } from './support.controller';
import {
  MAX_SUPPORT_ATTACHMENTS,
  MAX_SUPPORT_FILE_BYTES,
} from './supportAttachment.service';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_SUPPORT_FILE_BYTES,
    files: MAX_SUPPORT_ATTACHMENTS,
  },
});

function handleSupportUpload(req: Request, res: Response, next: NextFunction) {
  (upload.array('attachments', MAX_SUPPORT_ATTACHMENTS) as any)(req, res, (err: any) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        return res.status(400).json({
          success: false,
          error: {
            code: 'TOO_MANY_FILES',
            message: `A maximum of ${MAX_SUPPORT_ATTACHMENTS} attachments per message is allowed.`,
          },
        });
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          error: {
            code: 'FILE_TOO_LARGE',
            message: 'Each attachment must be 10 MB or smaller.',
          },
        });
      }
    }
    return res.status(400).json({
      success: false,
      error: { code: 'UPLOAD_ERROR', message: err?.message || 'Attachment upload failed.' },
    });
  });
}

// Signed or authenticated private attachment preview/download
router.get('/attachments/:attachmentId', SupportController.serveAttachment);

// Authenticated User Support Routes
router.get('/tickets', authenticate, SupportController.listUserTickets);
router.post('/tickets', authenticate, handleSupportUpload, SupportController.createTicket);
router.get('/tickets/:ticketId', authenticate, SupportController.getUserTicket);
router.post('/tickets/:ticketId/messages', authenticate, handleSupportUpload, SupportController.addUserMessage);
router.patch('/tickets/:ticketId/status', authenticate, SupportController.updateUserStatus);
router.post('/feedback', authenticate, SupportController.submitFeedback);

// Dedicated Admin Support Routes (strictly require AdminContext + Unlocked Session + Granular Permission)
router.get('/admin/unread-count', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.read'), SupportController.getAdminUnreadCount);
router.get('/admin/tickets', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.read'), SupportController.listAdminTickets);
router.get('/admin/tickets/:ticketId', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.read'), SupportController.getAdminTicket);
router.post('/admin/tickets/:ticketId/replies', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.manage'), handleSupportUpload, SupportController.addAdminReply);
router.patch('/admin/tickets/:ticketId', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.manage'), SupportController.updateAdminTicket);
router.get('/admin/feedback', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.read'), SupportController.listAdminFeedback);
router.patch('/admin/feedback/:feedbackId', authenticate, requireAdminContext, requireUnlockedAdminSession, requireAdminPermission('users.manage'), SupportController.updateAdminFeedback);

export default router;
