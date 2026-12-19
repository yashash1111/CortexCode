import crypto from 'crypto';
import Razorpay from 'razorpay';
import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma';
import { EntitlementService } from './entitlement.service';
import { NotificationService } from '../notifications/services/notification.service';
import { buildBillingEmail } from '../notifications/services/emailTemplates';
import { SUBSCRIPTION_PLANS } from './plans';
import { emitRealtimeEvent } from '../realtime/socket.service';

export function getRazorpayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
  const isConfigured = Boolean(keyId && keySecret);
  const mode = keyId.startsWith('rzp_live_') ? 'live' : 'test';
  return { keyId, keySecret, webhookSecret, isConfigured, mode };
}

function getRazorpayClient() {
  const cfg = getRazorpayConfig();
  if (!cfg.isConfigured) {
    const err = new Error(
      'Razorpay merchant keys (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured on the server.'
    );
    (err as any).status = 503;
    throw err;
  }
  return new Razorpay({ key_id: cfg.keyId, key_secret: cfg.keySecret });
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const expected = crypto
    .createHmac('sha256', params.keySecret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(params.signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string,
  webhookSecret: string
): boolean {
  if (!signature || !webhookSecret) return false;
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export class RazorpayBillingService {
  static async createOrder(userId: string, planCode: 'pro_monthly' | 'pro_yearly') {
    await EntitlementService.ensurePlansSeeded();
    const planDef = SUBSCRIPTION_PLANS[planCode];
    if (!planDef || planDef.priceInrPaise <= 0) {
      const err = new Error('Invalid paid subscription plan selected.');
      (err as any).status = 400;
      throw err;
    }

    const dbPlan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
    if (!dbPlan || !dbPlan.isActive) {
      const err = new Error('Selected subscription plan is unavailable.');
      (err as any).status = 404;
      throw err;
    }

    // Prevent duplicate or downgrading purchases while a higher/same active plan is running
    const existingActive = await prisma.subscription.findFirst({
      where: { userId, status: 'active', expiresAt: { gt: new Date() } },
      include: { plan: true },
      orderBy: { expiresAt: 'desc' },
    });
    if (existingActive) {
      if (existingActive.plan.code === planCode) {
        const err = new Error(`You already have an active ${existingActive.plan.name} subscription.`);
        (err as any).status = 409;
        throw err;
      }
      if (existingActive.plan.code === 'pro_yearly' && planCode === 'pro_monthly') {
        const err = new Error('You already have an active CortexCode Pro Plus subscription.');
        (err as any).status = 409;
        throw err;
      }
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, phone: true },
    });
    if (!user) {
      const err = new Error('Authenticated user not found.');
      (err as any).status = 404;
      throw err;
    }

    const rzp = getRazorpayClient();
    const cfg = getRazorpayConfig();

    // Server-controlled price & currency — never trust client amounts
    const order = await rzp.orders.create({
      amount: dbPlan.priceInrPaise,
      currency: dbPlan.currency,
      receipt: `cc_${userId.slice(0, 8)}_${Date.now()}`,
      notes: {
        userId,
        planCode: dbPlan.code,
        planId: dbPlan.id,
      },
    });

    const payment = await prisma.payment.create({
      data: {
        userId,
        planId: dbPlan.id,
        razorpayOrderId: order.id,
        amount: dbPlan.priceInrPaise,
        currency: dbPlan.currency,
        status: 'created',
        metadata: { receipt: order.receipt, mode: cfg.mode } as Prisma.InputJsonValue,
      },
    });

    return {
      orderId: order.id,
      amount: dbPlan.priceInrPaise,
      currency: dbPlan.currency,
      keyId: cfg.keyId,
      mode: cfg.mode,
      paymentRecordId: payment.id,
      plan: {
        code: dbPlan.code,
        name: dbPlan.name,
        billingPeriodDays: dbPlan.billingPeriodDays,
      },
      prefill: {
        name: user.name,
        email: user.email,
        contact: user.phone || undefined,
      },
    };
  }

  static async verifyPayment(
    userId: string,
    payload: {
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }
  ) {
    const cfg = getRazorpayConfig();
    if (!cfg.isConfigured) {
      const err = new Error('Razorpay server configuration is missing.');
      (err as any).status = 503;
      throw err;
    }

    const sigOk = verifyRazorpayPaymentSignature({
      orderId: payload.razorpay_order_id,
      paymentId: payload.razorpay_payment_id,
      signature: payload.razorpay_signature,
      keySecret: cfg.keySecret,
    });

    if (!sigOk) {
      const err = new Error('Invalid Razorpay payment signature. Pro access was not activated.');
      (err as any).status = 400;
      throw err;
    }

    const paymentRecord = await prisma.payment.findUnique({
      where: { razorpayOrderId: payload.razorpay_order_id },
      include: { plan: true },
    });

    if (!paymentRecord || paymentRecord.userId !== userId) {
      const err = new Error('Payment order not found for this account.');
      (err as any).status = 404;
      throw err;
    }

    if (paymentRecord.status === 'captured' || paymentRecord.status === 'refunded') {
      const ent = await EntitlementService.getUserEntitlement(userId);
      return { alreadyProcessed: true, entitlement: ent, payment: paymentRecord };
    }

    // Authoritative check against Razorpay Payments API
    const rzp = getRazorpayClient();
    const gatewayPayment = await rzp.payments.fetch(payload.razorpay_payment_id);

    if (gatewayPayment.order_id !== payload.razorpay_order_id) {
      const err = new Error('Payment order ID mismatch with Razorpay gateway.');
      (err as any).status = 400;
      throw err;
    }

    if (
      Number(gatewayPayment.amount) !== paymentRecord.amount ||
      gatewayPayment.currency !== paymentRecord.currency
    ) {
      const err = new Error('Payment amount or currency mismatch.');
      (err as any).status = 400;
      throw err;
    }

    if (gatewayPayment.status !== 'captured') {
      const isFailed = gatewayPayment.status === 'failed';
      await prisma.payment.updateMany({
        where: {
          id: paymentRecord.id,
          status: { in: ['created', 'pending'] },
        },
        data: {
          razorpayPaymentId: payload.razorpay_payment_id,
          status: isFailed ? 'failed' : 'pending',
          method: gatewayPayment.method || null,
          failureReason: gatewayPayment.error_description || null,
        },
      });
      if (isFailed) {
        emitRealtimeEvent({
          eventId: `payment_failed_${paymentRecord.id}`,
          type: 'payment',
          action: 'failed',
          entityType: 'payment',
          entityId: paymentRecord.id,
          userId,
          title: 'Payment Failed',
          summary: `${paymentRecord.plan.name} payment failed (${paymentRecord.currency} ${(paymentRecord.amount / 100).toFixed(2)})`,
          data: {
            paymentId: paymentRecord.id,
            orderId: paymentRecord.razorpayOrderId,
            amountPaise: paymentRecord.amount,
            currency: paymentRecord.currency,
            planCode: paymentRecord.plan.code,
            status: 'failed',
          },
        });
      }
      const err = new Error(
        isFailed
          ? gatewayPayment.error_description || 'Payment failed at Razorpay gateway. Your subscription was not changed.'
          : `Payment is currently "${gatewayPayment.status}" and awaiting capture confirmation.`
      );
      (err as any).status = 402;
      (err as any).pending = !isFailed;
      (err as any).gatewayStatus = gatewayPayment.status;
      throw err;
    }

    const result = await prisma.$transaction(async (tx) => {
      const claimed = await tx.payment.updateMany({
        where: {
          id: paymentRecord.id,
          userId,
          status: { in: ['created', 'pending', 'failed'] },
        },
        data: {
          razorpayPaymentId: payload.razorpay_payment_id,
          razorpaySignature: payload.razorpay_signature,
          status: 'captured',
          method: gatewayPayment.method || null,
          capturedAt: new Date(),
        },
      });

      const updatedPayment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentRecord.id },
      });

      if (claimed.count !== 1) {
        return {
          alreadyProcessed: true as const,
          updatedPayment,
          expiresAt: null as Date | null,
          changeType: 'renewed' as const,
          subscriptionId: '',
        };
      }

      const activation = await EntitlementService.activateProSubscription(tx, {
        userId,
        planId: paymentRecord.plan.id,
        planCode: paymentRecord.plan.code,
        billingPeriodDays: paymentRecord.plan.billingPeriodDays,
        paymentId: updatedPayment.id,
      });

      return { alreadyProcessed: activation.alreadyActivated, updatedPayment, ...activation };
    });

    if (result.alreadyProcessed) {
      const ent = await EntitlementService.getUserEntitlement(userId);
      return { alreadyProcessed: true, entitlement: ent, payment: result.updatedPayment };
    }

    const amountDisplay = `${paymentRecord.currency} ${(result.updatedPayment.amount / 100).toFixed(2)}`;
    emitRealtimeEvent({
      eventId: `payment_verified_${result.updatedPayment.id}`,
      type: 'payment',
      action: 'verified',
      entityType: 'payment',
      entityId: result.updatedPayment.id,
      userId,
      title: 'Payment Verified & Captured',
      summary: `${paymentRecord.plan.name} • ${amountDisplay}`,
      data: {
        paymentId: result.updatedPayment.id,
        orderId: result.updatedPayment.razorpayOrderId,
        amountPaise: result.updatedPayment.amount,
        currency: result.updatedPayment.currency,
        planCode: paymentRecord.plan.code,
        method: result.updatedPayment.method || 'razorpay',
        status: 'captured',
      },
    });
    emitRealtimeEvent({
      eventId: `sub_${result.changeType}_${result.updatedPayment.id}`,
      type: 'subscription_updated',
      action: result.changeType,
      entityType: 'subscription',
      entityId: result.subscriptionId,
      userId,
      title: `Subscription ${result.changeType.charAt(0).toUpperCase() + result.changeType.slice(1)}`,
      summary: `${paymentRecord.plan.name} active until ${result.expiresAt!.toISOString().slice(0, 10)}`,
      data: {
        subscriptionId: result.subscriptionId,
        planCode: paymentRecord.plan.code,
        changeType: result.changeType,
        status: 'active',
        expiresAt: result.expiresAt!.toISOString(),
      },
    });

    const [entitlement, subscription] = await Promise.all([
      EntitlementService.getUserEntitlement(userId),
      prisma.subscription.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        include: { plan: { select: { code: true, name: true, priceInrPaise: true, billingPeriodDays: true } } },
      }),
    ]);
    return {
      alreadyProcessed: false,
      entitlement,
      subscription,
      payment: result.updatedPayment,
      expiresAt: result.expiresAt,
    };
  }

  static async processWebhook(rawBody: Buffer, signature: string, eventIdHeader?: string) {
    const cfg = getRazorpayConfig();
    if (!cfg.webhookSecret) {
      const err = new Error('RAZORPAY_WEBHOOK_SECRET is not configured.');
      (err as any).status = 503;
      throw err;
    }

    if (!verifyRazorpayWebhookSignature(rawBody, signature, cfg.webhookSecret)) {
      const err = new Error('Invalid Razorpay webhook signature.');
      (err as any).status = 401;
      throw err;
    }

    const payload = JSON.parse(rawBody.toString('utf8')) as {
      event?: string;
      payload?: {
        payment?: { entity?: Record<string, unknown> };
        refund?: { entity?: Record<string, unknown> };
      };
    };

    const eventType = payload.event || 'unknown';
    const paymentEntity = payload.payload?.payment?.entity;
    const refundEntity = payload.payload?.refund?.entity;
    const bodyDigest = crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24);
    const fallbackId = `${eventType}:${String(paymentEntity?.id || refundEntity?.id || bodyDigest)}`;
    const eventId = eventIdHeader || fallbackId;

    let webhookSubOutcome: {
      changeType: 'created' | 'renewed' | 'upgraded' | 'downgraded';
      subscriptionId: string;
      expiresAt: Date;
    } | null = null;
    let refundedPaymentInfo: { id: string; userId: string; amount: number; currency: string; orderId: string } | null = null;

    try {
      await prisma.$transaction(async (tx) => {
        await tx.paymentWebhookEvent.create({
          data: {
            eventId,
            eventType,
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });

        if (eventType === 'payment.captured' && paymentEntity) {
          if (paymentEntity.status && String(paymentEntity.status) !== 'captured') {
            return;
          }
          const orderId = String(paymentEntity.order_id || '');
          const paymentId = String(paymentEntity.id || '');
          const paymentRecord = await tx.payment.findUnique({
            where: { razorpayOrderId: orderId },
            include: { plan: true },
          });
          if (
            paymentRecord &&
            Number(paymentEntity.amount) === paymentRecord.amount &&
            String(paymentEntity.currency || '') === paymentRecord.currency
          ) {
            const claimed = await tx.payment.updateMany({
              where: {
                id: paymentRecord.id,
                status: { in: ['created', 'pending', 'failed'] },
              },
              data: {
                razorpayPaymentId: paymentId,
                status: 'captured',
                method: paymentEntity.method ? String(paymentEntity.method) : null,
                capturedAt: new Date(),
              },
            });
            if (claimed.count === 1 && paymentRecord.userId) {
              const activation = await EntitlementService.activateProSubscription(tx, {
                userId: paymentRecord.userId,
                planId: paymentRecord.plan.id,
                planCode: paymentRecord.plan.code,
                billingPeriodDays: paymentRecord.plan.billingPeriodDays,
                paymentId: paymentRecord.id,
              });
              if (!activation.alreadyActivated) {
                webhookSubOutcome = {
                  changeType: activation.changeType,
                  subscriptionId: activation.subscriptionId,
                  expiresAt: activation.expiresAt,
                };
              }
            }
          }
        } else if (eventType === 'payment.failed' && paymentEntity) {
          const orderId = String(paymentEntity.order_id || '');
          await tx.payment.updateMany({
            where: { razorpayOrderId: orderId, status: { in: ['created', 'pending'] } },
            data: {
              razorpayPaymentId: paymentEntity.id ? String(paymentEntity.id) : undefined,
              status: 'failed',
              failureReason: paymentEntity.error_description
                ? String(paymentEntity.error_description)
                : 'Payment failed at gateway.',
            },
          });
        } else if (
          (eventType === 'refund.processed' ||
            eventType === 'payment.refunded' ||
            (eventType === 'refund.created' && String(refundEntity?.status || '') === 'processed')) &&
          (refundEntity || paymentEntity)
        ) {
          const paymentId = String(refundEntity?.payment_id || paymentEntity?.id || '');
          const paymentRecord = paymentId
            ? await tx.payment.findUnique({ where: { razorpayPaymentId: paymentId } })
            : null;
          if (paymentRecord && paymentRecord.status === 'captured') {
            const refundAmount = Number(
              refundEntity?.amount ?? paymentEntity?.amount_refunded ?? paymentRecord.amount
            );
            const isFullRefund = Number.isFinite(refundAmount) && refundAmount >= paymentRecord.amount;
            if (isFullRefund) {
              const claimedRefund = await tx.payment.updateMany({
                where: { id: paymentRecord.id, status: 'captured' },
                data: { status: 'refunded' },
              });
              if (claimedRefund.count === 1 && paymentRecord.userId) {
                await EntitlementService.revokeProEntitlement(
                  tx,
                  paymentRecord.userId,
                  'refunded',
                  paymentRecord.id
                );
                refundedPaymentInfo = {
                  id: paymentRecord.id,
                  userId: paymentRecord.userId,
                  amount: paymentRecord.amount,
                  currency: paymentRecord.currency,
                  orderId: paymentRecord.razorpayOrderId,
                };
              }
            } else {
              await tx.payment.update({
                where: { id: paymentRecord.id },
                data: {
                  failureReason: `Partial refund processed (${refundAmount} ${paymentRecord.currency})`,
                },
              });
            }
          }
        }
      });
    } catch (err: unknown) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { duplicate: true, eventId, eventType };
      }
      throw err;
    }

    if (eventType === 'payment.captured' && paymentEntity) {
      const orderId = String(paymentEntity.order_id || '');
      const paymentRow = await prisma.payment.findUnique({
        where: { razorpayOrderId: orderId },
        include: { user: { select: { name: true } }, plan: { select: { name: true, code: true } } },
      });
      if (paymentRow) {
        emitRealtimeEvent({
          eventId: `payment_captured_${paymentRow.id}`,
          type: 'payment',
          action: 'captured',
          entityType: 'payment',
          entityId: paymentRow.id,
          userId: paymentRow.userId || undefined,
          title: 'Payment Captured',
          summary: `${paymentRow.plan.name} • ${paymentRow.currency} ${(paymentRow.amount / 100).toFixed(2)}`,
          data: {
            paymentId: paymentRow.id,
            orderId: paymentRow.razorpayOrderId,
            amountPaise: paymentRow.amount,
            currency: paymentRow.currency,
            planCode: paymentRow.plan.code,
            status: 'captured',
          },
        });
        if (webhookSubOutcome) {
          const outcome = webhookSubOutcome as {
            changeType: 'created' | 'renewed' | 'upgraded' | 'downgraded';
            subscriptionId: string;
            expiresAt: Date;
          };
          emitRealtimeEvent({
            eventId: `sub_${outcome.changeType}_${paymentRow.id}`,
            type: 'subscription_updated',
            action: outcome.changeType,
            entityType: 'subscription',
            entityId: outcome.subscriptionId,
            userId: paymentRow.userId || undefined,
            title: `Subscription ${outcome.changeType.charAt(0).toUpperCase() + outcome.changeType.slice(1)}`,
            summary: `${paymentRow.plan.name} active until ${outcome.expiresAt.toISOString().slice(0, 10)}`,
            data: {
              subscriptionId: outcome.subscriptionId,
              planCode: paymentRow.plan.code,
              changeType: outcome.changeType,
              status: 'active',
              expiresAt: outcome.expiresAt.toISOString(),
            },
          });
        }
        if (paymentRow.userId) {
          const amountStr = `₹${(paymentRow.amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
          const invoiceNo = `CC-INV-${paymentRow.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
          void NotificationService.notify({
            userId: paymentRow.userId,
            eventId: `billing_captured_${paymentRow.id}`,
            type: 'billing',
            category: 'billing',
            title: `${paymentRow.plan.name} Activated`,
            content: `Payment of ${amountStr} confirmed (${invoiceNo}). Your Pro features are now active.`,
            link: '/billing',
            email: buildBillingEmail({
              name: paymentRow.user?.name || 'Developer',
              subject: `CortexCode Receipt & Activation — ${paymentRow.plan.name}`,
              title: 'Payment Confirmed & Plan Activated',
              message: `Thank you! Your payment of ${amountStr} for ${paymentRow.plan.name} has been captured and your subscription is now active.`,
              details: [
                { label: 'Plan', value: paymentRow.plan.name },
                { label: 'Amount Paid', value: amountStr },
                { label: 'Invoice No', value: invoiceNo },
                { label: 'Order ID', value: paymentRow.razorpayOrderId },
              ],
            }),
          }).catch(() => {});
        }
      }
    } else if (eventType === 'payment.failed' && paymentEntity) {
      const orderId = String(paymentEntity.order_id || '');
      const paymentRow = await prisma.payment.findUnique({
        where: { razorpayOrderId: orderId },
        include: { user: { select: { name: true } }, plan: { select: { name: true, code: true } } },
      });
      if (paymentRow) {
        emitRealtimeEvent({
          eventId: `payment_failed_${paymentRow.id}`,
          type: 'payment',
          action: 'failed',
          entityType: 'payment',
          entityId: paymentRow.id,
          userId: paymentRow.userId || undefined,
          title: 'Payment Failed',
          summary: `${paymentRow.plan.name} payment failed (${paymentRow.currency} ${(paymentRow.amount / 100).toFixed(2)})`,
          data: {
            paymentId: paymentRow.id,
            orderId: paymentRow.razorpayOrderId,
            amountPaise: paymentRow.amount,
            currency: paymentRow.currency,
            planCode: paymentRow.plan.code,
            status: 'failed',
          },
        });
        if (paymentRow.userId) {
          void NotificationService.notify({
            userId: paymentRow.userId,
            eventId: `billing_failed_${paymentRow.id}`,
            type: 'billing',
            category: 'billing',
            title: 'Payment Failed',
            content: `Your payment for ${paymentRow.plan.name} could not be completed. ${paymentRow.failureReason || 'Please retry from Billing.'}`,
            link: '/billing',
            email: buildBillingEmail({
              name: paymentRow.user?.name || 'Developer',
              subject: `CortexCode Payment Failed — ${paymentRow.plan.name}`,
              title: 'Payment Could Not Be Completed',
              message: `We could not process your payment for ${paymentRow.plan.name}. Reason: ${paymentRow.failureReason || 'Gateway failure'}.`,
              details: [
                { label: 'Plan', value: paymentRow.plan.name },
                { label: 'Order ID', value: paymentRow.razorpayOrderId },
              ],
              ctaLabel: 'Retry Payment',
            }),
          }).catch(() => {});
        }
      }
    } else if (refundedPaymentInfo) {
      const ref = refundedPaymentInfo as { id: string; userId: string; amount: number; currency: string; orderId: string };
      emitRealtimeEvent({
        eventId: `payment_refunded_${ref.id}`,
        type: 'payment',
        action: 'refunded',
        entityType: 'payment',
        entityId: ref.id,
        userId: ref.userId,
        title: 'Payment Refunded',
        summary: `Refund processed (${ref.currency} ${(ref.amount / 100).toFixed(2)})`,
        data: {
          paymentId: ref.id,
          orderId: ref.orderId,
          amountPaise: ref.amount,
          currency: ref.currency,
          status: 'refunded',
        },
      });
      emitRealtimeEvent({
        eventId: `sub_refunded_${ref.id}`,
        type: 'subscription_updated',
        action: 'refunded',
        entityType: 'subscription',
        userId: ref.userId,
        title: 'Subscription Revoked (Refunded)',
        summary: 'Pro entitlement revoked following payment refund',
        data: { paymentId: ref.id, status: 'refunded' },
      });
    }

    return { duplicate: false, eventId, eventType };
  }
}
