import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.middleware';
import { NotificationController } from '../controllers/notification.controller';

const router = Router();

router.use(authenticate);

router.get('/', NotificationController.list);
router.patch('/read-all', NotificationController.markAllRead);
router.patch('/:id/read', NotificationController.markRead);
router.delete('/:id', NotificationController.remove);

router.get('/preferences', NotificationController.getPreferences);
router.put('/preferences', NotificationController.updatePreferences);

router.post('/fcm-token', NotificationController.registerFcmToken);
router.delete('/fcm-token', NotificationController.removeFcmToken);

export default router;
