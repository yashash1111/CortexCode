import { Request, Response } from 'express';
import { AuthService } from '../services/auth.service';
import prisma from '../../../config/prisma';
import { NotificationService } from '../../notifications/services/notification.service';
import { buildWelcomeEmail } from '../../notifications/services/emailTemplates';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import { EmailDispatcherService } from '../../notifications/services/emailDispatcher.service';
import { EmailOutboxService } from '../../notifications/services/emailOutbox.service';
import { setAuthCookies, clearAuthCookies } from '../../../shared/utils/cookies';
import { isMainSuperAdminEmail } from '../../admin/services/adminHierarchy';
import { AuthChallengeService, OTP_VALIDITY_SECONDS, PASSWORD_RESET_OTP_VALIDITY_SECONDS, validatePasswordStrength } from '../services/authChallenge.service';
import { getPublicAppUrl } from '../../../utils/appUrl';
import { verifyAccessToken, verifyRefreshToken } from '../../../shared/utils/jwt';
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema
} from '../validators/auth.validator';
import { hashPassword } from '../../../shared/utils/password';
import {
  recordLoginSecurityEvent,
  recordPasswordChangeSecurityEvent,
  getUserSecurityEvents,
  revokeUserSessions
} from '../../users/services/securityService';

export class AuthController {
  private static parseErrorMessage(error: any): string {
    if (error.issues && Array.isArray(error.issues)) {
      return error.issues.map((i: any) => i.message).join('. ');
    }
    if (typeof error.message === 'string') {
      if (error.message.startsWith('[')) {
        try {
          const parsed = JSON.parse(error.message);
          if (Array.isArray(parsed)) {
            return parsed.map((i: any) => i.message || i).join('. ');
          }
        } catch { /* ignore */ }
      }
      return error.message;
    }
    return 'An unexpected error occurred. Please try again.';
  }

  private static async dispatchInteractiveOtpEmail(
    jobId: string,
    contextLabel: string,
    timeoutMs = 6000
  ): Promise<
    | { ok: true; emailDelivery: 'provider_accepted' | 'queued' }
    | { ok: false; provider?: string; error?: string }
  > {
    const emailPromise = EmailOutboxService.processJobNow(jobId, { interactiveFast: true });
    void emailPromise.catch((err: any) => {
      console.error(`[${contextLabel}] Background OTP email dispatch error (job=${jobId}):`, err?.message || err);
    });

    const race = await Promise.race([
      emailPromise.then((res) => ({ settled: true as const, res })),
      new Promise<{ settled: false }>((resolve) => setTimeout(() => resolve({ settled: false }), timeoutMs)),
    ]);

    if (!race.settled) {
      return { ok: true, emailDelivery: 'queued' };
    }

    if (race.res === null) {
      // Background outbox worker already claimed this job; inspect its status instead of falsely returning 503.
      const current = await prisma.emailOutboxJob
        .findUnique({
          where: { id: jobId },
          select: { status: true, provider: true, lastError: true },
        })
        .catch(() => null);
      if (current && (current.status === 'failed' || current.status === 'dead_letter')) {
        return { ok: false, provider: current.provider || undefined, error: current.lastError || 'Email delivery failed' };
      }
      const accepted = current?.status === 'provider_accepted' || current?.status === 'delivered';
      return { ok: true, emailDelivery: accepted ? 'provider_accepted' : 'queued' };
    }

    if (race.res.success) {
      return { ok: true, emailDelivery: 'provider_accepted' };
    }

    return { ok: false, provider: race.res.provider, error: race.res.error };
  }

  static async register(req: Request, res: Response) {
    try {
      const data = registerSchema.parse(req.body);
      const { user, accessToken, refreshToken } = await AuthService.register({
        name: data.name,
        email: data.email,
        password: data.password
      });

      // Set secure HttpOnly cookies
      setAuthCookies(res, accessToken, refreshToken);

      emitRealtimeEvent({
        eventId: `user_registered_${user.id}`,
        type: 'user_registered',
        userId: user.id,
        title: 'New User Registered',
        summary: `${user.name} (${user.email}) created an account`,
        data: { email: user.email, name: user.name },
      });

      // Trigger Welcome & Verification Notification (atomic Notification + durable EmailOutboxJob)
      await NotificationService.notify({
        userId: user.id,
        eventId: `auth_welcome_${user.id}`,
        type: 'system',
        category: 'auth',
        title: 'Welcome to CortexCode',
        content: 'Your account is active. Verify your email and configure your notification preferences.',
        link: '/workspace',
        critical: true,
        channels: { inApp: true, email: true, push: true },
        email: buildWelcomeEmail(user.name),
      }).catch(console.error);

      return res.status(201).json({
        success: true,
        message: 'Account registered successfully.',
        data: { user, accessToken, refreshToken }
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(400).json({ success: false, error: { message } });
    }
  }

  static async login(req: Request, res: Response) {
    try {
      const data = loginSchema.parse(req.body);
      const loginResult = await AuthService.login({
        email: data.email,
        password: data.password
      });

      if (loginResult.requiresOtp) {
        const adminUser = loginResult.user;
        const challenge = await AuthChallengeService.issueChallenge({
          userId: adminUser.id,
          email: adminUser.email,
          purpose: 'ADMIN_LOGIN_OTP',
          ipAddress: req.ip,
        });

        const { job } = await EmailOutboxService.enqueue({
          eventId: `admin_login_otp_${challenge.challengeId}`,
          userId: adminUser.id,
          to: adminUser.email,
          subject: `CortexCode Admin 2FA Code: ${challenge.otpCode}`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:520px;margin:0 auto;">
              <h2 style="margin:0 0 12px;color:#fff;">Admin Two-Factor Verification</h2>
              <p style="color:#a1a1aa;font-size:14px;line-height:1.6;">Hi ${adminUser.name || 'Administrator'}, enter this 6-digit verification code to complete your Admin sign-in. This code expires in <strong>${OTP_VALIDITY_SECONDS} seconds</strong> and can only be used once.</p>
              <div style="margin:24px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#38bdf8;">${challenge.otpCode}</div>
              <p style="color:#71717a;font-size:12px;">If you did not attempt to sign in, ignore this email and review your admin security logs immediately.</p>
            </div>
          `,
          text: `Your CortexCode Admin 2FA verification code is ${challenge.otpCode}. It expires in ${OTP_VALIDITY_SECONDS} seconds.`,
          tags: [{ name: 'category', value: 'admin_login_otp' }],
          maxAttempts: 2,
        });
        const emailDispatch = await AuthController.dispatchInteractiveOtpEmail(job.id, 'AuthController.login');

        if (!emailDispatch.ok) {
          await prisma.authChallenge
            .updateMany({
              where: { id: challenge.challengeId, consumedAt: null, invalidatedAt: null },
              data: { invalidatedAt: new Date() },
            })
            .catch(() => {});
          return res.status(503).json({
            success: false,
            error: {
              message: 'Unable to send your 2FA verification email right now. Please try again shortly.',
            },
          });
        }

        return res.status(200).json({
          success: true,
          message: 'Password verified. Enter the 6-digit 2FA code sent to your email.',
          data: {
            requiresOtp: true,
            challengeToken: challenge.challengeToken,
            expiresAt: challenge.expiresAt.toISOString(),
            expiresInSeconds: challenge.expiresInSeconds,
            emailMasked: challenge.emailMasked,
            emailDelivery: emailDispatch.emailDelivery,
          },
        });
      }

      const { user, accessToken, refreshToken } = loginResult;

      // Set secure HttpOnly cookies (session-only for Main Admin)
      setAuthCookies(res, accessToken, refreshToken, {
        sessionOnly: isMainSuperAdminEmail(user.email),
      });

      // Trigger Login Alert Email and record security event
      recordLoginSecurityEvent(req, user).catch(console.error);

      emitRealtimeEvent({
        eventId: `user_login_${user.id}_${Date.now()}`,
        type: 'user_login',
        userId: user.id,
        title: 'User Signed In',
        summary: `${user.email} signed in`,
        data: { email: user.email, name: user.name },
      });

      return res.status(200).json({
        success: true,
        message: 'Login successful.',
        data: { user, accessToken, refreshToken }
      });
    } catch (error: any) {
      const status = typeof error?.status === 'number' ? error.status : 401;
      const message = AuthController.parseErrorMessage(error);
      return res.status(status).json({ success: false, error: { message } });
    }
  }

  static async verifyAdminLoginOtp(req: Request, res: Response) {
    try {
      const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '';
      const otp = typeof req.body?.otp === 'string' ? req.body.otp : '';

      const verification = await AuthChallengeService.verifyAdminLoginOtp({ challengeToken, otp });
      if (!verification.ok) {
        if (verification.userId && verification.email) {
          void prisma.adminAuditLog.create({
            data: {
              actorId: verification.userId,
              actorEmail: verification.email,
              actorLevel: isMainSuperAdminEmail(verification.email) ? 'MAIN_SUPER_ADMIN' : 'SECONDARY_ADMIN',
              action: 'ADMIN_LOGIN_OTP_FAILED',
              targetType: 'auth_challenge',
              outcome: 'failure',
              ipAddress: req.ip || null,
              metadata: { code: verification.code },
            },
          }).catch(() => {});
        }
        return res.status(verification.status).json({
          success: false,
          error: { code: verification.code, message: verification.message },
        });
      }

      const { user, accessToken, refreshToken } = await AuthService.completeAdminOtpSession(verification.userId);

      setAuthCookies(res, accessToken, refreshToken, {
        sessionOnly: isMainSuperAdminEmail(user.email),
      });

      void prisma.adminAuditLog.create({
        data: {
          actorId: user.id,
          actorEmail: user.email,
          actorLevel: isMainSuperAdminEmail(user.email) ? 'MAIN_SUPER_ADMIN' : 'SECONDARY_ADMIN',
          action: 'ADMIN_LOGIN_OTP_VERIFIED',
          targetType: 'auth_challenge',
          targetId: verification.challengeId,
          outcome: 'success',
          ipAddress: req.ip || null,
        },
      }).catch(() => {});

      recordLoginSecurityEvent(req, user).catch(console.error);
      emitRealtimeEvent({
        eventId: `user_login_${user.id}_${Date.now()}`,
        type: 'user_login',
        userId: user.id,
        title: 'Admin Signed In (2FA Verified)',
        summary: `${user.email} completed 2FA sign-in`,
        data: { email: user.email, name: user.name },
      });

      return res.status(200).json({
        success: true,
        message: 'Two-factor verification successful.',
        data: { user, accessToken, refreshToken },
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(401).json({ success: false, error: { message } });
    }
  }

  static async resendAdminLoginOtp(req: Request, res: Response) {
    try {
      const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '';
      const existing = await AuthChallengeService.findActiveAdminChallenge(challengeToken);
      if (!existing || existing.purpose !== 'ADMIN_LOGIN_OTP' || existing.consumedAt || existing.invalidatedAt || !existing.userId) {
        return res.status(401).json({
          success: false,
          error: { message: 'Admin login challenge is invalid or completed. Please sign in again.' },
        });
      }

      const adminUser = await prisma.user.findUnique({
        where: { id: existing.userId },
        select: { id: true, name: true, email: true, accountStatus: true },
      });
      if (!adminUser || adminUser.accountStatus === 'suspended') {
        return res.status(403).json({ success: false, error: { message: 'Administrator account is unavailable.' } });
      }

      const challenge = await AuthChallengeService.issueChallenge({
        userId: adminUser.id,
        email: adminUser.email,
        purpose: 'ADMIN_LOGIN_OTP',
        ipAddress: req.ip,
      });

      const { job } = await EmailOutboxService.enqueue({
        eventId: `admin_login_otp_${challenge.challengeId}`,
        userId: adminUser.id,
        to: adminUser.email,
        subject: `CortexCode Admin 2FA Code: ${challenge.otpCode}`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:520px;margin:0 auto;">
            <h2 style="margin:0 0 12px;color:#fff;">New Admin Two-Factor Code</h2>
            <p style="color:#a1a1aa;font-size:14px;line-height:1.6;">Hi ${adminUser.name || 'Administrator'}, use this new 6-digit verification code (valid for <strong>${OTP_VALIDITY_SECONDS} seconds</strong>). Any previous code has been invalidated.</p>
            <div style="margin:24px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#38bdf8;">${challenge.otpCode}</div>
          </div>
        `,
        text: `Your new CortexCode Admin 2FA verification code is ${challenge.otpCode}. It expires in ${OTP_VALIDITY_SECONDS} seconds.`,
        tags: [{ name: 'category', value: 'admin_login_otp' }],
        maxAttempts: 2,
      });
      const emailDispatch = await AuthController.dispatchInteractiveOtpEmail(job.id, 'AuthController.resendAdminLoginOtp');

      if (!emailDispatch.ok) {
        await prisma.authChallenge
          .updateMany({
            where: { id: challenge.challengeId, consumedAt: null, invalidatedAt: null },
            data: { invalidatedAt: new Date() },
          })
          .catch(() => {});
        return res.status(503).json({
          success: false,
          error: { message: 'Unable to send verification email right now. Please try again shortly.' },
        });
      }

      return res.status(200).json({
        success: true,
        message: 'A new 6-digit 2FA code has been sent.',
        data: {
          challengeToken: challenge.challengeToken,
          expiresAt: challenge.expiresAt.toISOString(),
          expiresInSeconds: challenge.expiresInSeconds,
          emailMasked: challenge.emailMasked,
          emailDelivery: emailDispatch.emailDelivery,
        },
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(400).json({ success: false, error: { message } });
    }
  }

  static async demoLogin(req: Request, res: Response) {
    try {
      const { user, accessToken, refreshToken } = await AuthService.demoLogin();
      setAuthCookies(res, accessToken, refreshToken);

      recordLoginSecurityEvent(req, user).catch(console.error);
      emitRealtimeEvent({
        eventId: `user_login_${user.id}_${Date.now()}`,
        type: 'user_login',
        userId: user.id,
        title: 'Demo User Signed In',
        summary: `${user.email} signed in via Quick Demo`,
        data: { email: user.email, name: user.name },
      });

      return res.status(200).json({
        success: true,
        message: 'Demo session initialized.',
        data: { user, accessToken, refreshToken },
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(403).json({ success: false, error: { message } });
    }
  }

  static async firebaseLogin(req: Request, res: Response) {
    try {
      const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken : '';
      const githubAccessToken =
        typeof req.body?.githubAccessToken === 'string' ? req.body.githubAccessToken : undefined;
      const googleAccessToken =
        typeof req.body?.googleAccessToken === 'string' ? req.body.googleAccessToken : undefined;
      const result = await AuthService.firebaseLogin(idToken, githubAccessToken, googleAccessToken);

      if (result.requiresOtp) {
        const oauthUser = result.user;
        const challenge = await AuthChallengeService.issueChallenge({
          userId: oauthUser.id,
          email: oauthUser.email,
          purpose: 'OAUTH_2FA_OTP',
          ipAddress: req.ip,
        });

        const { job } = await EmailOutboxService.enqueue({
          eventId: `oauth_2fa_otp_${challenge.challengeId}`,
          userId: oauthUser.id,
          to: oauthUser.email,
          subject: `CortexCode GitHub Login 2FA Code: ${challenge.otpCode}`,
          html: `
            <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:520px;margin:0 auto;">
              <h2 style="margin:0 0 12px;color:#fff;">GitHub Login Two-Factor Verification</h2>
              <p style="color:#a1a1aa;font-size:14px;line-height:1.6;">Hi ${oauthUser.name || 'Developer'}, enter this 6-digit verification code to complete your GitHub sign-in. This code expires in <strong>${challenge.expiresInSeconds} seconds</strong> and can only be used once.</p>
              <div style="margin:24px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#38bdf8;">${challenge.otpCode}</div>
              <p style="color:#71717a;font-size:12px;">If you did not initiate this GitHub login, ignore this email and review your account security.</p>
            </div>
          `,
          text: `Your CortexCode GitHub 2FA code is: ${challenge.otpCode} (valid for ${challenge.expiresInSeconds} seconds).`,
          tags: [{ name: 'category', value: 'oauth_2fa_otp' }],
          maxAttempts: 2,
        });
        const emailDispatch = await AuthController.dispatchInteractiveOtpEmail(job.id, 'AuthController.firebaseLogin');

        if (!emailDispatch.ok) {
          console.error('[AuthController.firebaseLogin] OAuth 2FA OTP email delivery failed:', {
            userId: oauthUser.id,
            provider: emailDispatch.provider,
            error: emailDispatch.error,
          });
          await prisma.authChallenge
            .updateMany({
              where: { id: challenge.challengeId, consumedAt: null, invalidatedAt: null },
              data: { invalidatedAt: new Date() },
            })
            .catch(() => {});
          return res.status(503).json({
            success: false,
            error: {
              message:
                'Unable to deliver two-factor verification code to your email. Please try again shortly.',
            },
          });
        }

        const [localPart, domainPart] = oauthUser.email.split('@');
        const masked =
          localPart && domainPart
            ? `${localPart.slice(0, 2)}${'*'.repeat(Math.max(2, localPart.length - 2))}@${domainPart}`
            : oauthUser.email;

        return res.status(200).json({
          success: true,
          requiresOtp: true,
          message: 'A 6-digit 2FA verification code has been sent to your email.',
          data: {
            requiresOtp: true,
            provider: 'github',
            challengeToken: challenge.challengeToken,
            expiresAt: challenge.expiresAt,
            expiresInSeconds: challenge.expiresInSeconds,
            emailMasked: masked,
          },
        });
      }

      const { user, accessToken, refreshToken } = result;
      setAuthCookies(res, accessToken!, refreshToken!);

      if (result.isNewUser) {
        void NotificationService.notify({
          userId: user.id,
          eventId: `auth_welcome_${user.id}`,
          type: 'system',
          category: 'auth',
          title: 'Welcome to CortexCode',
          content: 'Your account is active. Explore your workspace and configure your notification preferences.',
          link: '/workspace',
          critical: true,
          email: buildWelcomeEmail(user.name),
        }).catch(console.error);
      }

      recordLoginSecurityEvent(req, user).catch(console.error);
      emitRealtimeEvent({
        eventId: `user_login_${user.id}_${Date.now()}`,
        type: 'user_login',
        userId: user.id,
        title: 'User Signed In via OAuth',
        summary: `${user.email} signed in via Firebase OAuth`,
        data: { email: user.email, name: user.name },
      });

      return res.status(200).json({
        success: true,
        message: 'OAuth login successful.',
        data: { user, accessToken, refreshToken },
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 401;
      const message = AuthController.parseErrorMessage(error);
      return res.status(status).json({ success: false, error: { message } });
    }
  }

  static async verifyOAuthOtp(req: Request, res: Response) {
    try {
      const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '';
      const otp = typeof req.body?.otp === 'string' ? req.body.otp : '';

      const verification = await AuthChallengeService.verifyLoginOtp({
        challengeToken,
        otp,
        purpose: 'OAUTH_2FA_OTP',
      });
      if (!verification.ok) {
        return res.status(verification.status).json({
          success: false,
          error: { code: verification.code, message: verification.message },
        });
      }

      const { user, accessToken, refreshToken } = await AuthService.completeUserOtpSession(verification.userId);
      setAuthCookies(res, accessToken, refreshToken);

      recordLoginSecurityEvent(req, user).catch(console.error);
      emitRealtimeEvent({
        eventId: `user_login_${user.id}_${Date.now()}`,
        type: 'user_login',
        userId: user.id,
        title: 'User Signed In via GitHub (2FA Verified)',
        summary: `${user.email} completed GitHub 2FA sign-in`,
        data: { email: user.email, name: user.name },
      });

      return res.status(200).json({
        success: true,
        message: 'GitHub 2FA verification successful.',
        data: { user, accessToken, refreshToken },
      });
    } catch (error: any) {
      const status = typeof error?.status === 'number' ? error.status : 401;
      const message = AuthController.parseErrorMessage(error);
      return res.status(status).json({ success: false, error: { message } });
    }
  }

  static async resendOAuthOtp(req: Request, res: Response) {
    try {
      const challengeToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : '';
      const existing = await AuthChallengeService.findActiveAdminChallenge(challengeToken);
      if (!existing || existing.purpose !== 'OAUTH_2FA_OTP' || existing.consumedAt || existing.invalidatedAt || !existing.userId) {
        return res.status(401).json({
          success: false,
          error: { message: 'GitHub login challenge is invalid or completed. Please sign in again.' },
        });
      }

      const oauthUser = await prisma.user.findUnique({
        where: { id: existing.userId },
        select: { id: true, name: true, email: true, accountStatus: true },
      });
      if (!oauthUser || oauthUser.accountStatus === 'suspended') {
        return res.status(403).json({ success: false, error: { message: 'Account is unavailable.' } });
      }

      const challenge = await AuthChallengeService.issueChallenge({
        userId: oauthUser.id,
        email: oauthUser.email,
        purpose: 'OAUTH_2FA_OTP',
        ipAddress: req.ip,
      });

      const { job } = await EmailOutboxService.enqueue({
        eventId: `oauth_2fa_otp_${challenge.challengeId}`,
        userId: oauthUser.id,
        to: oauthUser.email,
        subject: `CortexCode GitHub Login 2FA Code: ${challenge.otpCode}`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:520px;margin:0 auto;">
            <h2 style="margin:0 0 12px;color:#fff;">New GitHub Login 2FA Code</h2>
            <p style="color:#a1a1aa;font-size:14px;line-height:1.6;">Hi ${oauthUser.name || 'Developer'}, use this new 6-digit verification code (valid for <strong>${challenge.expiresInSeconds} seconds</strong>). Any previous code has been invalidated.</p>
            <div style="margin:24px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#38bdf8;">${challenge.otpCode}</div>
          </div>
        `,
        text: `Your new CortexCode GitHub 2FA code is: ${challenge.otpCode} (valid for ${challenge.expiresInSeconds} seconds).`,
        tags: [{ name: 'category', value: 'oauth_2fa_otp' }],
        maxAttempts: 2,
      });
      const emailDispatch = await AuthController.dispatchInteractiveOtpEmail(job.id, 'AuthController.resendOAuthOtp');

      if (!emailDispatch.ok) {
        console.error('[AuthController.resendOAuthOtp] OAuth 2FA OTP resend failed:', {
          userId: oauthUser.id,
          provider: emailDispatch.provider,
          error: emailDispatch.error,
        });
        await prisma.authChallenge
          .updateMany({
            where: { id: challenge.challengeId, consumedAt: null, invalidatedAt: null },
            data: { invalidatedAt: new Date() },
          })
          .catch(() => {});
        return res.status(503).json({
          success: false,
          error: { message: 'Unable to resend two-factor verification email right now. Please try again shortly.' },
        });
      }

      return res.status(200).json({
        success: true,
        message: 'A new 6-digit 2FA verification code has been sent.',
        data: {
          challengeToken: challenge.challengeToken,
          expiresAt: challenge.expiresAt,
          expiresInSeconds: challenge.expiresInSeconds,
        },
      });
    } catch (error: any) {
      const status = typeof error?.status === 'number' ? error.status : 400;
      const message = AuthController.parseErrorMessage(error);
      return res.status(status).json({ success: false, error: { message } });
    }
  }

  static async me(req: Request, res: Response) {
    try {
      if (!req.user?.userId) {
        return res.status(401).json({ success: false, error: { message: 'Not authenticated' } });
      }

      const user = await AuthService.getUserById(req.user.userId);
      if (!user) {
        return res.status(404).json({ success: false, error: { message: 'User account not found' } });
      }

      return res.status(200).json({
        success: true,
        data: { user }
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: { message: 'Failed to retrieve user profile' } });
    }
  }

  static async refresh(req: Request, res: Response) {
    try {
      const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;
      if (!refreshToken) {
        clearAuthCookies(res);
        return res.status(401).json({ success: false, error: { message: 'Refresh token required' } });
      }

      const { user, accessToken, refreshToken: newRefreshToken } = await AuthService.refreshSession(refreshToken);
      setAuthCookies(res, accessToken, newRefreshToken, {
        sessionOnly: isMainSuperAdminEmail(user.email),
      });

      return res.status(200).json({
        success: true,
        message: 'Session refreshed successfully.',
        data: { user, accessToken, refreshToken: newRefreshToken }
      });
    } catch (error: any) {
      clearAuthCookies(res);
      return res.status(401).json({ success: false, error: { message: 'Session expired. Please log in again.' } });
    }
  }

  static async logout(req: Request, res: Response) {
    let userId: string | undefined = req.user?.userId;
    const refreshToken: string | undefined = req.cookies?.refreshToken || req.body?.refreshToken;
    const accessToken: string | undefined =
      req.cookies?.accessToken ||
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.split(' ')[1]
        : undefined);

    if (!userId && accessToken) {
      try {
        userId = verifyAccessToken(accessToken).userId;
      } catch {
        // Ignore expired access token
      }
    }
    if (!userId && refreshToken) {
      try {
        userId = verifyRefreshToken(refreshToken).userId;
      } catch {
        // Ignore invalid refresh token
      }
    }

    await AuthService.logoutSession(userId, refreshToken).catch((err) =>
      console.error('[AuthController.logout] Session revocation error:', err)
    );

    clearAuthCookies(res);
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.'
    });
  }

  static async forgotPassword(req: Request, res: Response) {
    try {
      const data = forgotPasswordSchema.parse(req.body);
      const normalizedEmail = data.email.trim().toLowerCase();
      const user = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, name: true, email: true, accountStatus: true },
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          error: {
            code: 'ACCOUNT_NOT_FOUND',
            message: 'No account found with this email address. Please check your email or create an account.',
          },
        });
      }

      if (user.accountStatus === 'suspended') {
        return res.status(403).json({
          success: false,
          error: {
            code: 'ACCOUNT_SUSPENDED',
            message: 'Your account has been suspended. Contact support for assistance.',
          },
        });
      }

      const challenge = await AuthChallengeService.issueChallenge({
        userId: user.id,
        email: user.email,
        purpose: 'PASSWORD_RESET',
        ipAddress: req.ip,
        includeResetToken: true,
      });
      const expiresAtIso = challenge.expiresAt.toISOString();

      const clientUrl = getPublicAppUrl();
      const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(challenge.resetToken || '')}`;

      const { job } = await EmailOutboxService.enqueue({
        eventId: `pwd_reset_${challenge.challengeId}`,
        userId: user.id,
        to: user.email,
        subject: `CortexCode Password Reset Code: ${challenge.otpCode}`,
        html: `
          <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:520px;margin:0 auto;">
            <h2 style="margin:0 0 12px;color:#fff;">Password Reset Request</h2>
            <p style="color:#a1a1aa;font-size:14px;line-height:1.6;">Hi ${user.name || 'Developer'}, enter the 6-digit verification code below on the Password Recovery page (OTP valid for <strong>5 minutes</strong>), or click the single-use reset link below (valid for <strong>15 minutes</strong>):</p>
            <div style="margin:24px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#38bdf8;">${challenge.otpCode}</div>
            <div style="text-align:center;margin-top:20px;">
              <a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background-color:#2563eb;color:#ffffff;text-decoration:none;border-radius:9999px;font-weight:600;font-size:13px;">Reset Password via Link</a>
            </div>
            <p style="margin-top:16px;font-size:11px;color:#71717a;word-break:break-all;">If the button doesn&rsquo;t open, copy and paste this link: <a href="${resetUrl}" style="color:#38bdf8;">${resetUrl}</a></p>
          </div>
        `,
        text: `Your CortexCode password reset OTP is ${challenge.otpCode} (valid for 5 minutes). Or reset via link: ${resetUrl}`,
        tags: [{ name: 'category', value: 'password_reset' }],
        maxAttempts: 3,
      });

      const emailPromise = EmailOutboxService.processJobNow(job.id, { interactiveFast: true });
      void emailPromise.catch((err: any) => {
        console.error(
          `[ForgotPassword] Background outbox dispatch error for ${user.email} (${challenge.challengeId}):`,
          err?.message || err
        );
      });

      const emailRace = await Promise.race([
        emailPromise.then((res) => ({ settled: true as const, res })),
        new Promise<{ settled: false }>((resolve) => setTimeout(() => resolve({ settled: false }), 2500)),
      ]);

      if (emailRace.settled && emailRace.res && !emailRace.res.success) {
        const isConfigBlock =
          emailRace.res.provider === 'unconfigured' ||
          String(emailRace.res.error || '').includes('onboarding@resend.dev');
        if (isConfigBlock) {
          await prisma.authChallenge
            .updateMany({
              where: { id: challenge.challengeId, consumedAt: null, invalidatedAt: null },
              data: { invalidatedAt: new Date() },
            })
            .catch(() => {});
          return res.status(503).json({
            success: false,
            error: { message: 'Email delivery service is temporarily unavailable. Please try again shortly.' },
          });
        }
      }

      const emailDelivery =
        emailRace.settled && emailRace.res?.success ? 'provider_accepted' : 'queued';
      return res.status(emailDelivery === 'provider_accepted' ? 200 : 202).json({
        success: true,
        message: `A 6-digit reset OTP and link have been sent to ${user.email}.`,
        data: {
          expiresAt: expiresAtIso,
          expiresInSeconds: PASSWORD_RESET_OTP_VALIDITY_SECONDS,
          emailDelivery,
          jobId: job.id,
        },
      });
    } catch (error: any) {
      const status = typeof error?.status === 'number' ? error.status : 400;
      const message = AuthController.parseErrorMessage(error);
      return res.status(status).json({ success: false, error: { message } });
    }
  }

  static async verifyResetOtp(req: Request, res: Response) {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const otp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
      const result = await AuthChallengeService.verifyPasswordResetOtp({ email, otp });
      if (!result.ok) {
        return res.status(result.status).json({
          success: false,
          error: { code: result.code, message: result.message },
        });
      }
      return res.status(200).json({ success: true, message: 'OTP verified.' });
    } catch (error: any) {
      return res.status(400).json({ success: false, error: { message: AuthController.parseErrorMessage(error) } });
    }
  }

  static async resetPassword(req: Request, res: Response) {
    try {
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const rawOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';
      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      const strength = validatePasswordStrength(rawPassword);
      if (!strength.valid) {
        return res.status(400).json({ success: false, error: { message: strength.message } });
      }

      const consumed = await AuthChallengeService.consumePasswordReset({
        token: rawToken || undefined,
        email: rawEmail || undefined,
        otp: rawOtp || undefined,
      });

      if (!consumed.ok) {
        return res.status(consumed.status).json({
          success: false,
          error: { message: consumed.message },
        });
      }

      const hashedPassword = await hashPassword(rawPassword);
      await AuthService.updatePasswordByEmail(consumed.email, hashedPassword);
      if (consumed.userId) {
        await revokeUserSessions(consumed.userId).catch(() => {});
      }

      clearAuthCookies(res);
      return res.status(200).json({
        success: true,
        message: 'Your password has been reset successfully. Please sign in with your new password.',
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(400).json({ success: false, error: { message } });
    }
  }

  static async changePassword(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const { currentPassword, newPassword } = req.body ?? {};
      if (typeof currentPassword !== 'string' || !currentPassword || typeof newPassword !== 'string') {
        return res.status(400).json({ success: false, error: { message: 'Current password and new password are required.' } });
      }
      const strength = validatePasswordStrength(newPassword);
      if (!strength.valid) {
        return res.status(400).json({ success: false, error: { message: strength.message } });
      }

      const user = await AuthService.changePassword(userId, currentPassword, newPassword);

      // Invalidate old sessions
      await revokeUserSessions(userId);

      // Record Security Event & Trigger Email Notification
      recordPasswordChangeSecurityEvent(req, user).catch(console.error);

      return res.status(200).json({
        success: true,
        message: '✓ Password changed successfully. A security notification has been sent to your registered email address.'
      });
    } catch (error: any) {
      const message = AuthController.parseErrorMessage(error);
      return res.status(400).json({ success: false, error: { message } });
    }
  }

  static async getSecurityEvents(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      const events = await getUserSecurityEvents(userId);
      return res.status(200).json({
        success: true,
        data: { events }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to retrieve security events.' } });
    }
  }

  static async revokeSessions(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }

      await revokeUserSessions(userId);
      return res.status(200).json({
        success: true,
        message: 'Signed out of all other sessions successfully.'
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to revoke sessions.' } });
    }
  }
}
