import { Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { authenticate } from '../../../middleware/auth.middleware';
import { authRateLimiter, passwordResetRateLimiter, adminOtpRateLimiter } from '../../../middleware/rateLimit.middleware';

const router = Router();

router.post('/register', authRateLimiter, AuthController.register);
router.post('/login', authRateLimiter, AuthController.login);
router.post('/admin-login/verify-otp', adminOtpRateLimiter, AuthController.verifyAdminLoginOtp);
router.post('/admin-login/resend-otp', adminOtpRateLimiter, AuthController.resendAdminLoginOtp);
router.post('/demo-login', authRateLimiter, AuthController.demoLogin);
router.post('/firebase', authRateLimiter, AuthController.firebaseLogin);
router.post('/oauth/verify-otp', adminOtpRateLimiter, AuthController.verifyOAuthOtp);
router.post('/oauth/resend-otp', adminOtpRateLimiter, AuthController.resendOAuthOtp);
router.post('/logout', AuthController.logout);
router.get('/me', authenticate, AuthController.me);
router.post('/refresh', authRateLimiter, AuthController.refresh);
router.post('/forgot-password', passwordResetRateLimiter, AuthController.forgotPassword);
router.post('/verify-reset-otp', passwordResetRateLimiter, AuthController.verifyResetOtp);
router.post('/reset-password', passwordResetRateLimiter, AuthController.resetPassword);
router.post('/change-password', authenticate, passwordResetRateLimiter, AuthController.changePassword);
router.get('/security-events', authenticate, AuthController.getSecurityEvents);
router.post('/revoke-sessions', authenticate, AuthController.revokeSessions);

export default router;
