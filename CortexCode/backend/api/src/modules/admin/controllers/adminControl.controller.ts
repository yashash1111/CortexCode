import { Request, Response } from 'express';
import { z } from 'zod';
import { AdminDashboardService, type OverviewDateRange } from '../services/adminDashboard.service';
import { AdminManagementService } from '../services/adminManagement.service';
import { AdminOtpService } from '../services/adminOtp.service';
import { verifyPassword } from '../../../shared/utils/password';
import { GRANULAR_ADMIN_PERMISSIONS } from '../services/adminHierarchy';
import { NotificationService } from '../../notifications/services/notification.service';
import { EmailDispatcherService } from '../../notifications/services/emailDispatcher.service';
import { EmailOutboxService } from '../../notifications/services/emailOutbox.service';
import prisma from '../../../config/prisma';
import { checkRedisHealth, checkRedisHealthDetailed } from '../../../config/redis';
import { getRedisQueueMetrics } from '../../../jobs/workers/workerManager';
import { reportInfraHealthState, getDiagnosticsSnapshot } from '../services/infraHealthMonitor';
import { AIClient } from '../../ai/services/ai.client';
import { AIGateway } from '../../ai/services/aiGateway';

function sendAdminError(
  req: Request,
  res: Response,
  err: any,
  fallbackMessage: string,
  fallbackCode = 'ADMIN_API_ERROR'
) {
  const requestId = (req as any).requestId || undefined;
  const status = typeof err?.status === 'number' ? err.status : 500;
  const code =
    typeof err?.code === 'string'
      ? err.code
      : status === 400
        ? 'VALIDATION_ERROR'
        : status === 401
          ? 'UNAUTHORIZED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : fallbackCode;
  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? fallbackMessage
      : err?.message || fallbackMessage;

  console.error(
    JSON.stringify({
      level: status >= 500 ? 'error' : 'warn',
      event: 'admin_endpoint_error',
      requestId,
      path: req.originalUrl.split('?')[0],
      statusCode: status,
      code,
    })
  );

  return res.status(status).json({
    success: false,
    error: { code, message, ...(requestId ? { requestId } : {}) },
  });
}

const inviteSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(100),
  title: z.string().max(100).optional(),
  permissions: z.array(z.string()).min(1),
  currentPassword: z.string().min(1),
  otpCode: z.string().regex(/^\d{6}$/, '6-digit OTP is required.'),
});

const activateSchema = z.object({
  token: z.string().min(16),
  password: z.string().min(10, 'Password must be at least 10 characters.'),
});

const unlockSchema = z.object({
  password: z.string().min(1, 'Password is required.'),
  otpCode: z.string().regex(/^\d{6}$/, '6-digit OTP is required.'),
});

export class AdminControlController {
  static async getMe(req: Request, res: Response) {
    const ctx = req.adminContext!;
    return res.json({
      success: true,
      data: {
        userId: ctx.userId,
        email: ctx.email,
        name: ctx.name,
        level: ctx.level,
        isMainSuperAdmin: ctx.isMainSuperAdmin,
        isLocked: ctx.isLocked,
        lockedAt: ctx.lockedAt,
        permissions: Array.from(ctx.permissions),
        availablePermissions: GRANULAR_ADMIN_PERMISSIONS,
      },
    });
  }

  static async lockSession(req: Request, res: Response) {
    try {
      const result = await AdminManagementService.lockAdminSession(req.adminContext!, req.ip);
      return res.json({ success: true, data: result });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to lock admin session.' } });
    }
  }

  static async unlockSession(req: Request, res: Response) {
    try {
      const parsed = unlockSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const result = await AdminManagementService.unlockAdminSession(req.adminContext!, {
        password: parsed.data.password,
        otpCode: parsed.data.otpCode,
        ipAddress: req.ip,
      });
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Unlock failed.' } });
    }
  }

  static async requestOtp(req: Request, res: Response) {
    try {
      const ctx = req.adminContext!;
      const purpose = String(req.body?.purpose || 'create_secondary_admin');
      const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';

      if (!currentPassword) {
        return res.status(400).json({
          success: false,
          error: { message: 'Enter your current Super Admin password before requesting an OTP.' },
        });
      }

      const dbUser = await prisma.user.findUnique({
        where: { id: ctx.userId },
        select: { passwordHash: true },
      });
      const validPassword =
        Boolean(dbUser?.passwordHash) && (await verifyPassword(currentPassword, dbUser!.passwordHash!));
      if (!validPassword) {
        void prisma.adminAuditLog
          .create({
            data: {
              actorId: ctx.userId,
              actorEmail: ctx.email,
              actorLevel: ctx.level,
              action: 'ADMIN_OTP_PASSWORD_FAILED',
              targetType: 'admin_otp',
              outcome: 'failure',
              ipAddress: req.ip || null,
              metadata: { purpose },
            },
          })
          .catch(() => {});
        return res.status(401).json({
          success: false,
          error: { message: 'Current Super Admin password is incorrect. OTP was not generated.' },
        });
      }

      const result = await AdminOtpService.requestOtp({
        userId: ctx.userId,
        email: ctx.email,
        purpose,
      });
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'OTP request failed.' } });
    }
  }

  static async getOverview(req: Request, res: Response) {
    try {
      const range = (req.query.range ? String(req.query.range) : 'all') as OverviewDateRange;
      const from = req.query.from ? String(req.query.from) : undefined;
      const to = req.query.to ? String(req.query.to) : undefined;
      const data = await AdminDashboardService.getOverviewMetrics({ range, from, to });
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendAdminError(req, res, err, 'Failed to load admin overview.', 'OVERVIEW_LOAD_FAILED');
    }
  }

  static async listUsers(req: Request, res: Response) {
    try {
      const data = await AdminDashboardService.listUsers({
        search: req.query.search ? String(req.query.search) : undefined,
        tier: (req.query.tier as 'all' | 'free' | 'pro' | 'pro_monthly' | 'pro_yearly') || 'all',
        status: (req.query.status as 'all' | 'active' | 'suspended') || 'all',
        verified: (req.query.verified as 'all' | 'verified' | 'unverified') || 'all',
        sortBy: (req.query.sortBy as 'createdAt' | 'lastLoginAt' | 'name' | 'email') || 'createdAt',
        sortOrder: (req.query.sortOrder as 'asc' | 'desc') || 'desc',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
        includeMainSuperAdmin: Boolean(req.adminContext?.isMainSuperAdmin),
      });
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to list users.' } });
    }
  }

  static async getUserDetail(req: Request, res: Response) {
    try {
      const user = await AdminDashboardService.getUserDetail(
        req.params.userId,
        Boolean(req.adminContext?.isMainSuperAdmin)
      );
      if (!user) {
        return res.status(404).json({ success: false, error: { message: 'User not found.' } });
      }
      return res.json({ success: true, data: user });
    } catch (err: any) {
      if (err?.status === 403) {
        return res.status(403).json({ success: false, error: { message: err.message } });
      }
      return res.status(500).json({ success: false, error: { message: 'Failed to load user detail.' } });
    }
  }

  static async setUserStatus(req: Request, res: Response) {
    try {
      const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
      await AdminDashboardService.setUserStatus(
        req.adminContext!,
        req.params.userId,
        status,
        req.body?.reason,
        req.ip
      );
      return res.json({ success: true });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Failed to update user.' } });
    }
  }

  static async revokeUserSessions(req: Request, res: Response) {
    try {
      await AdminDashboardService.revokeTargetUserSessions(req.adminContext!, req.params.userId, req.ip);
      return res.json({ success: true });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Failed to revoke sessions.' } });
    }
  }

  static async getLiveSessions(req: Request, res: Response) {
    try {
      const data = await AdminDashboardService.getLivePresenceAndSessions(
        Boolean(req.adminContext?.isMainSuperAdmin)
      );
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load live sessions.' } });
    }
  }

  static async getSubscriptions(req: Request, res: Response) {
    try {
      const data = await AdminDashboardService.getSubscriptionsAndPayments({
        range: (req.query.range ? String(req.query.range) : 'all') as OverviewDateRange,
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
        status: req.query.status ? String(req.query.status) : 'all',
        mode: (req.query.mode as 'all' | 'live' | 'test') || 'all',
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load subscriptions.' } });
    }
  }

  static async downloadPaymentReceipt(req: Request, res: Response) {
    try {
      const receipt = await AdminDashboardService.getPaymentReceiptPdf(req.params.paymentId);
      if (!receipt) {
        return res.status(404).json({ success: false, error: { message: 'Verified captured payment receipt not found.' } });
      }
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${receipt.invoiceNumber}.pdf"`);
      return res.send(receipt.pdfBuffer);
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to generate receipt PDF.' } });
    }
  }

  static async getMonitoring(req: Request, res: Response) {
    try {
      const range = (req.query.range ? String(req.query.range) : 'all') as OverviewDateRange;
      const from = req.query.from ? String(req.query.from) : undefined;
      const to = req.query.to ? String(req.query.to) : undefined;
      const data = await AdminDashboardService.getPlatformMonitoring({ range, from, to });
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendAdminError(req, res, err, 'Failed to load monitoring data.', 'MONITORING_LOAD_FAILED');
    }
  }

  static async getDiagnostics(req: Request, res: Response) {
    const requestId = (req as any).requestId || undefined;
    try {
      const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
      const data = await getDiagnosticsSnapshot({ fresh });
      return res.json({
        success: true,
        data: {
          requestId,
          ...data,
        },
      });
    } catch (err: any) {
      return sendAdminError(req, res, err, 'Failed to run diagnostics.', 'DIAGNOSTICS_FAILED');
    }
  }

  static async getNotificationMetrics(req: Request, res: Response) {
    try {
      const data = await NotificationService.getAdminNotificationMetrics();
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendAdminError(req, res, err, 'Failed to load notification metrics.', 'NOTIFICATIONS_LOAD_FAILED');
    }
  }

  static async listAuditLogs(req: Request, res: Response) {
    try {
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 30;
      const action = req.query.action ? String(req.query.action) : undefined;
      const data = await AdminDashboardService.listAuditLogs(
        page,
        limit,
        action,
        Boolean(req.adminContext?.isMainSuperAdmin)
      );
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load audit logs.' } });
    }
  }

  static async listAdmins(_req: Request, res: Response) {
    try {
      const data = await AdminManagementService.listAdmins();
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to list administrators.' } });
    }
  }

  static async inviteSecondaryAdmin(req: Request, res: Response) {
    try {
      const parsed = inviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const result = await AdminManagementService.inviteSecondaryAdmin(req.adminContext!, {
        ...parsed.data,
        ipAddress: req.ip,
      });
      return res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Invitation failed.' } });
    }
  }

  static async createSecondaryAdminDirect(req: Request, res: Response) {
    try {
      const parsed = inviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const result = await AdminManagementService.createSecondaryAdminDirect(req.adminContext!, {
        ...parsed.data,
        ipAddress: req.ip,
      });
      return res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Admin creation failed.' } });
    }
  }

  static async deleteSecondaryAdmin(req: Request, res: Response) {
    try {
      await AdminManagementService.deleteSecondaryAdmin(req.adminContext!, req.params.userId, req.ip);
      return res.json({ success: true });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Failed to remove admin.' } });
    }
  }

  static async activateInvitation(req: Request, res: Response) {
    try {
      const parsed = activateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const user = await AdminManagementService.activateInvitation(parsed.data);
      return res.json({ success: true, data: { user } });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Activation failed.' } });
    }
  }

  static async updateAdminPermissions(req: Request, res: Response) {
    try {
      const permissions = Array.isArray(req.body?.permissions) ? req.body.permissions.map(String) : [];
      await AdminManagementService.updateAdminPermissions(
        req.adminContext!,
        req.params.userId,
        permissions,
        req.ip
      );
      return res.json({ success: true });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Update failed.' } });
    }
  }

  static async setAdminStatus(req: Request, res: Response) {
    try {
      const status = req.body?.status;
      if (status !== 'active' && status !== 'suspended' && status !== 'revoked' && status !== 'banned') {
        return res.status(400).json({ success: false, error: { message: 'Invalid admin status.' } });
      }
      await AdminManagementService.setAdminStatus(req.adminContext!, req.params.userId, status, req.ip);
      return res.json({ success: true });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Status update failed.' } });
    }
  }

  static async resetSecondaryAdminPassword(req: Request, res: Response) {
    try {
      const result = await AdminManagementService.resetSecondaryAdminPassword(
        req.adminContext!,
        req.params.userId,
        req.ip
      );
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Password reset failed.' } });
    }
  }

  static async lockSecondaryAdmin(req: Request, res: Response) {
    try {
      const result = await AdminManagementService.setSecondaryAdminSessionLock(
        req.adminContext!,
        req.params.userId,
        true,
        req.ip
      );
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Lock failed.' } });
    }
  }

  static async unlockSecondaryAdmin(req: Request, res: Response) {
    try {
      const result = await AdminManagementService.setSecondaryAdminSessionLock(
        req.adminContext!,
        req.params.userId,
        false,
        req.ip
      );
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({ success: false, error: { message: err?.message || 'Unlock failed.' } });
    }
  }

  static async revokeAllSecondarySessions(req: Request, res: Response) {
    try {
      await AdminManagementService.revokeAllSecondaryAdminSessions(req.adminContext!, req.ip);
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to revoke secondary sessions.' } });
    }
  }

  static async heartbeat(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const status =
        typeof req.body?.status === 'string' ? req.body.status.trim().toLowerCase() : 'online';
      const result = await AdminDashboardService.recordHeartbeat(
        userId,
        req.body?.currentPath ? String(req.body.currentPath) : undefined,
        req.headers['user-agent'],
        status
      );
      return res.json({ success: true, data: result });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to record presence heartbeat.' } });
    }
  }

  static async getChatFeedback(req: Request, res: Response) {
    try {
      const data = await AdminDashboardService.getChatFeedback({
        feedback: req.query.feedback ? String(req.query.feedback) : undefined,
        contentType: req.query.contentType ? String(req.query.contentType) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return res.json({ success: true, data });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: { message: err?.message || 'Failed to load chat feedback.' },
      });
    }
  }

  static async getEmailDiagnostics(_req: Request, res: Response) {
    try {
      const [diagnostics, queueHealth] = await Promise.all([
        EmailDispatcherService.diagnoseConnectivity(),
        EmailOutboxService.getQueueHealth(),
      ]);
      return res.json({ success: true, data: { ...diagnostics, queueHealth } });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { message: err?.message || 'Failed to run email connectivity diagnostics.' },
      });
    }
  }

  static async sendDiagnosticEmail(req: Request, res: Response) {
    try {
      const rawTo = typeof req.body?.to === 'string' ? req.body.to.trim().toLowerCase() : '';
      const targetEmail = rawTo || req.adminContext!.email;
      const adminUser = await prisma.user.findUnique({
        where: { email: targetEmail },
        select: { id: true, email: true, role: true },
      });
      if (!adminUser && targetEmail !== req.adminContext!.email) {
        return res.status(403).json({
          success: false,
          error: { message: 'Diagnostic test emails may only be sent to registered user/admin accounts.' },
        });
      }
      const result = await EmailDispatcherService.sendDiagnosticEmail(targetEmail, req.adminContext!.userId);
      return res.status(result.success ? 200 : 502).json({ success: result.success, data: result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { message: err?.message || 'Failed to send diagnostic email.' },
      });
    }
  }

  static async retryEmailOutboxJob(req: Request, res: Response) {
    try {
      const jobId = String(req.params.jobId || '').trim();
      if (!jobId) {
        return res.status(400).json({ success: false, error: { message: 'Outbox jobId is required.' } });
      }
      const result = await EmailOutboxService.retryFailedJob(jobId);
      return res.status(result.ok ? 200 : 400).json({ success: result.ok, data: result });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: { message: err?.message || 'Failed to retry email outbox job.' },
      });
    }
  }
}
