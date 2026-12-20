const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const { verifyRazorpayWebhookSignature } = require('../dist/modules/billing/razorpay.service');
const { EntitlementService } = require('../dist/modules/billing/entitlement.service');

test('Razorpay webhook signature verification rejects invalid signatures and accepts valid HMAC-SHA256', () => {
  const secret = 'test_webhook_secret_for_sandbox_only';
  const rawBody = Buffer.from(JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_test_1' } } } }));
  const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawBody, validSig, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, 'invalid_hex_sig', secret), false);
});

test('Partial or failed refunds do not revoke an active Pro subscription, while full refund revokes matching paymentId', async () => {
  const uid = crypto.randomUUID();
  let userId = null;
  let planId = null;

  try {
    const user = await prisma.user.create({
      data: {
        email: `refund-test-${uid}@cortexcode.test`,
        name: 'Refund Sandbox User',
        passwordHash: 'not-used-in-test',
        emailVerified: true,
      },
    });
    userId = user.id;

    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `refund_plan_${uid.slice(0, 8)}`,
        name: 'Sandbox Pro',
        description: 'Sandbox Pro Plan',
        priceInrPaise: 49900,
        currency: 'INR',
        billingPeriodDays: 30,
        features: {},
      },
    });
    planId = plan.id;

    const payment = await prisma.payment.create({
      data: {
        userId,
        planId,
        razorpayOrderId: `order_ref_${uid.slice(0, 10)}`,
        razorpayPaymentId: `pay_ref_${uid.slice(0, 10)}`,
        amount: 49900,
        currency: 'INR',
        status: 'captured',
      },
    });

    await prisma.$transaction((tx) =>
      EntitlementService.activateProSubscription(tx, {
        userId,
        planId,
        planCode: plan.code,
        billingPeriodDays: 30,
        paymentId: payment.id,
      })
    );

    // Revoking with an unrelated paymentId must NOT revoke the active subscription
    await prisma.$transaction((tx) =>
      EntitlementService.revokeProEntitlement(tx, userId, 'refunded', 'non_matching_payment_id')
    );
    const stillActive = await prisma.userEntitlement.findUnique({ where: { userId } });
    assert.equal(stillActive.isPro, true, 'Unrelated paymentId must not revoke Pro entitlement');

    // Full refund matching the active paymentId MUST revoke the subscription and Pro entitlement
    await prisma.$transaction((tx) =>
      EntitlementService.revokeProEntitlement(tx, userId, 'refunded', payment.id)
    );
    const revoked = await prisma.userEntitlement.findUnique({ where: { userId } });
    assert.equal(revoked.isPro, false, 'Full refund matching paymentId must revoke Pro entitlement');
  } finally {
    if (userId) {
      await prisma.userEntitlement.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.subscription.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
    }
    if (planId) {
      await prisma.subscriptionPlan.deleteMany({ where: { id: planId } }).catch(() => {});
    }
  }
});

test.after(async () => {
  await prisma.$disconnect();
});
