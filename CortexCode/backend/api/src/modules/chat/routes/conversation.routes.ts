import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ConversationController } from '../controllers/conversation.controller';
import { authenticate } from '../../../middleware/auth.middleware';

const router = Router();

const sharedReadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: { message: 'Too many shared link requests. Please try again shortly.' } },
});

// Public read-only access ONLY via cryptographically random, revocable share token
router.get('/shared/:token', sharedReadLimiter, ConversationController.getShared);

router.use(authenticate);

router.get('/', ConversationController.list);
router.post('/', ConversationController.create);
router.delete('/', ConversationController.clearAll);
router.get('/:id', ConversationController.get);
router.patch('/:id', ConversationController.update);
router.delete('/:id', ConversationController.delete);

router.post('/:id/share', ConversationController.createShare);
router.delete('/:id/share', ConversationController.revokeShare);

router.post('/:id/messages', ConversationController.sendMessage);
router.post('/:id/messages/stream', ConversationController.streamMessage);
router.patch('/:id/messages/:messageId/feedback', ConversationController.submitFeedback);

export default router;
