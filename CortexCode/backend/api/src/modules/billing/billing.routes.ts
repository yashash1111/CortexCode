import { Router } from 'express';
import { authenticate } from '../../middleware/auth.middleware';
import { BillingController } from './billing.controller';

const router = Router();

router.get('/plans', BillingController.getPlans);

router.use(authenticate);

router.get('/status', BillingController.getStatus);
router.post('/orders', BillingController.createOrder);
router.post('/verify', BillingController.verifyPayment);
router.post('/cancel', BillingController.cancelSubscription);
router.get('/invoices/:paymentId/pdf', BillingController.downloadInvoicePdf);

export default router;
