import { Request, Response } from 'express';
import { z } from 'zod';
import { EmailDispatcherService, getEmailProviderConfig } from '../services/emailDispatcher.service';
import { NotificationService } from '../services/notification.service';

const preferencesSchema = z.object({
  emailNotifications: z.boolean().optional(),
  pushNotifications: z.boolean().optional(),
  inAppNotifications: z.boolean().optional(),
  securityAlerts: z.boolean().optional(),
  billingAlerts: z.boolean().optional(),
  aiTaskAlerts: z.boolean().optional(),
});

const fcmTokenSchema = z.object({
  token: z.string().min(10).max(4096),
  platform: z.enum(['web', 'ios', 'android']).optional(),
  deviceLabel: z.string().max(120).optional(),
});

export class NotificationController {
  static async list(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const data = await NotificationService.listUserNotifications(userId, {
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
        unreadOnly: req.query.unreadOnly === 'true',
        category: req.query.category ? String(req.query.category) : 'all',
      });
      return res.json({ success: true, data });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load notifications.' } });
    }
  }

  static async markRead(req: Request, res: Response) {
    try {
      const ok = await NotificationService.markAsRead(req.user!.userId, req.params.id);
      if (!ok) {
        return res.status(404).json({ success: false, error: { message: 'Notification not found.' } });
      }
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to mark notification as read.' } });
    }
  }

  static async markAllRead(req: Request, res: Response) {
    try {
      const count = await NotificationService.markAllAsRead(req.user!.userId);
      return res.json({ success: true, data: { updatedCount: count } });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to mark all as read.' } });
    }
  }

  static async remove(req: Request, res: Response) {
    try {
      const ok = await NotificationService.deleteNotification(req.user!.userId, req.params.id);
      if (!ok) {
        return res.status(404).json({ success: false, error: { message: 'Notification not found.' } });
      }
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to delete notification.' } });
    }
  }

  static async getPreferences(req: Request, res: Response) {
    try {
      const prefs = await NotificationService.getPreferences(req.user!.userId);
      return res.json({ success: true, data: prefs });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load notification preferences.' } });
    }
  }

  static async updatePreferences(req: Request, res: Response) {
    try {
      const parsed = preferencesSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const prefs = await NotificationService.updatePreferences(req.user!.userId, parsed.data);
      return res.json({ success: true, data: prefs });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to update notification preferences.' } });
    }
  }

  static async registerFcmToken(req: Request, res: Response) {
    try {
      const parsed = fcmTokenSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }
      const record = await NotificationService.registerFcmToken(
        req.user!.userId,
        parsed.data.token,
        parsed.data.platform || 'web',
        parsed.data.deviceLabel
      );
      return res.status(201).json({ success: true, data: { id: record.id, platform: record.platform } });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to register push device token.' } });
    }
  }

  static async removeFcmToken(req: Request, res: Response) {
    try {
      const token = String(req.body?.token || '');
      if (!token) {
        return res.status(400).json({ success: false, error: { message: 'Token is required.' } });
      }
      await NotificationService.removeFcmToken(req.user!.userId, token);
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to unregister push device token.' } });
    }
  }

  static async handleResendWebhook(req: Request, res: Response) {
    try {
      const cfg = getEmailProviderConfig();
      if (!cfg.webhookSecret) {
        return res.status(503).json({ success: false, error: { message: 'Resend webhook secret not configured.' } });
      }

      const svixId = req.headers['svix-id'] ? String(req.headers['svix-id']) : undefined;
      const svixTimestamp = req.headers['svix-timestamp'] ? String(req.headers['svix-timestamp']) : undefined;
      const svixSignature = req.headers['svix-signature'] ? String(req.headers['svix-signature']) : undefined;

      const rawBody = Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body || {});
      const valid = EmailDispatcherService.verifyResendWebhookSignature(
        rawBody,
        { svixId, svixTimestamp, svixSignature },
        cfg.webhookSecret
      );

      if (!valid || !svixId) {
        return res.status(401).json({ success: false, error: { message: 'Invalid webhook signature.' } });
      }

      const payload = Buffer.isBuffer(req.body) ? JSON.parse(req.body.toString('utf8')) : req.body;
      const result = await EmailDispatcherService.processResendWebhookEvent(svixId, payload);
      return res.json({ success: true, data: result });
    } catch {
      return res.status(400).json({ success: false, error: { message: 'Invalid Resend webhook payload.' } });
    }
  }
}
