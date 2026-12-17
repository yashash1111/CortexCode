import { Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../../config/prisma';
import { EntitlementService } from './entitlement.service';
import { SUBSCRIPTION_PLANS } from './plans';
import { getRazorpayConfig, RazorpayBillingService } from './razorpay.service';
import { buildPaymentReceiptPdf } from './receiptPdf';
import { emitRealtimeEvent } from '../realtime/socket.service';

const createOrderSchema = z.object({
  planCode: z.enum(['pro_monthly', 'pro_yearly']),
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
});

export class BillingController {
  static async getPlans(_req: Request, res: Response) {
    await EntitlementService.ensurePlansSeeded().catch(() => {});
    const cfg = getRazorpayConfig();
    return res.json({
      success: true,
      data: {
        plans: Object.values(SUBSCRIPTION_PLANS),
        gateway: {
          provider: 'razorpay',
          configured: cfg.isConfigured,
          mode: cfg.mode,
          supportedMethods: ['card', 'upi', 'netbanking', 'wallet'],
        },
      },
    });
  }

  static async getStatus(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const [entitlement, subscription, payments] = await Promise.all([
        EntitlementService.getUserEntitlement(userId),
        prisma.subscription.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          include: { plan: { select: { code: true, name: true, priceInrPaise: true, billingPeriodDays: true } } },
        }),
        prisma.payment.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            razorpayOrderId: true,
            razorpayPaymentId: true,
            amount: true,
            currency: true,
            method: true,
            status: true,
            failureReason: true,
            capturedAt: true,
            createdAt: true,
            plan: { select: { code: true, name: true } },
          },
        }),
      ]);

      return res.json({
        success: true,
        data: {
          entitlement,
          subscription,
          payments,
        },
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load billing status.' } });
    }
  }

  static async createOrder(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const parsed = createOrderSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
      }

      const orderData = await RazorpayBillingService.createOrder(userId, parsed.data.planCode);
      return res.status(201).json({ success: true, data: orderData });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        error: { message: err?.message || 'Failed to create Razorpay payment order.' },
      });
    }
  }

  static async verifyPayment(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const parsed = verifyPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: { message: 'Missing required Razorpay verification fields.' },
        });
      }

      const result = await RazorpayBillingService.verifyPayment(userId, parsed.data);
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        error: {
          message: err?.message || 'Payment verification failed.',
          pending: Boolean(err?.pending),
          gatewayStatus: err?.gatewayStatus || undefined,
        },
      });
    }
  }

  static async cancelSubscription(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const activeSub = await prisma.subscription.findFirst({
        where: { userId, status: 'active' },
        orderBy: { expiresAt: 'desc' },
      });

      if (!activeSub) {
        return res.status(404).json({
          success: false,
          error: { message: 'No active Pro subscription found.' },
        });
      }

      const updated = await prisma.subscription.update({
        where: { id: activeSub.id },
        data: { autoRenew: false, cancelledAt: new Date(), status: 'cancelled' },
      });

      emitRealtimeEvent({
        eventId: `sub_cancelled_${updated.id}`,
        type: 'subscription_updated',
        action: 'cancelled',
        entityType: 'subscription',
        entityId: updated.id,
        userId,
        title: 'Subscription Cancelled',
        summary: `Subscription cancelled (access remains until ${updated.expiresAt.toISOString().slice(0, 10)})`,
        data: {
          subscriptionId: updated.id,
          status: 'cancelled',
          expiresAt: updated.expiresAt.toISOString(),
        },
      });

      return res.json({
        success: true,
        message: 'Subscription renewal cancelled. Access remains active until the current expiry date.',
        data: { subscription: updated },
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to cancel subscription.' } });
    }
  }

  static async downloadInvoicePdf(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const paymentId = String(req.params.paymentId || '').trim();
      const payment = await prisma.payment.findFirst({
        where: { id: paymentId, userId },
        include: {
          user: { select: { name: true, email: true } },
          plan: { select: { code: true, name: true, billingPeriodDays: true } },
        },
      });

      if (!payment) {
        return res.status(404).json({ success: false, error: { message: 'Receipt not found.' } });
      }

      const invoiceNumber = `CC-INV-${payment.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
      const billingPeriod =
        payment.plan?.code === 'pro_yearly' || (payment.plan?.billingPeriodDays || 0) >= 365
          ? 'Yearly (365 days)'
          : 'Monthly (30 days)';
      const amountInrFormatted = `INR ${(payment.amount / 100).toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

      const pdfBuffer = buildPaymentReceiptPdf({
        invoiceNumber,
        customerName: payment.user?.name || 'CortexCode Customer',
        customerEmail: payment.user?.email || '',
        planName: payment.plan?.name || 'CortexCode Pro',
        billingPeriod,
        amountInrFormatted,
        currency: payment.currency || 'INR',
        paymentDate: new Date(payment.capturedAt || payment.createdAt).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
        status: payment.status,
        razorpayOrderId: payment.razorpayOrderId,
        razorpayPaymentId: payment.razorpayPaymentId || 'Pending',
        method: (payment.method || 'Razorpay').toUpperCase(),
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${invoiceNumber}.pdf"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(pdfBuffer);
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to generate receipt PDF.' } });
    }
  }

  static async handleWebhook(req: Request, res: Response) {
    try {
      const signature = String(req.headers['x-razorpay-signature'] || '');
      const eventId = req.headers['x-razorpay-event-id']
        ? String(req.headers['x-razorpay-event-id'])
        : undefined;
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));

      const result = await RazorpayBillingService.processWebhook(rawBody, signature, eventId);
      return res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 400;
      return res.status(status).json({
        success: false,
        error: { message: err?.message || 'Webhook processing failed.' },
      });
    }
  }
}
