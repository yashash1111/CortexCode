const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { PrismaClient } = require('@prisma/client');
const Redis = require('ioredis');

const prisma = new PrismaClient();
const { EntitlementService } = require('../dist/modules/billing/entitlement.service');
const { isMainSuperAdminEmail } = require('../dist/modules/admin/services/adminHierarchy');

test('PostgreSQL concurrent subscription activation is strictly idempotent for the same paymentId', async () => {
  const uid = crypto.randomUUID();
  const email = `concurrency-${uid}@cortexcode.test`;
  let userId = null;
  let planId = null;

  try {
    const user = await prisma.user.create({
      data: {
        email,
        name: 'Concurrency Test User',
        passwordHash: 'not-used-in-test',
        emailVerified: true,
      },
    });
    userId = user.id;

    const plan = await prisma.subscriptionPlan.create({
      data: {
        code: `test_plan_${uid.slice(0, 8)}`,
        name: 'Test Pro Monthly',
        description: 'Test Pro Monthly Plan',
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
        razorpayOrderId: `order_${uid.slice(0, 12)}`,
        razorpayPaymentId: `pay_${uid.slice(0, 12)}`,
        amount: 49900,
        currency: 'INR',
        status: 'captured',
      },
    });

    // Fire 5 simultaneous activation attempts for the exact same paymentId
    const results = await Promise.allSettled(
      Array.from({ length: 5 }).map(() =>
        prisma.$transaction((tx) =>
          EntitlementService.activateProSubscription(tx, {
            userId,
            planId,
            planCode: plan.code,
            billingPeriodDays: 30,
            paymentId: payment.id,
          })
        )
      )
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
    assert.ok(fulfilled.length >= 1, 'At least one transaction must succeed');

    const subs = await prisma.subscription.findMany({ where: { userId } });
    assert.equal(subs.length, 1, 'Must never create duplicate subscriptions for a user');
    assert.equal(subs[0].lastPaymentId, payment.id);

    // Ensure period was extended by ~30 days, NOT 150 days
    const daysRemaining = (subs[0].expiresAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24);
    assert.ok(daysRemaining > 28 && daysRemaining < 32, `Expected ~30 days remaining, got ${daysRemaining}`);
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

test('PostgreSQL webhook event claiming prevents duplicate processing under concurrent delivery', async () => {
  const eventId = `evt_${crypto.randomUUID()}`;
  try {
    const attempts = await Promise.allSettled(
      Array.from({ length: 5 }).map(() =>
        prisma.paymentWebhookEvent.create({
          data: {
            eventId,
            eventType: 'payment.captured',
            payload: { test: true },
          },
        })
      )
    );

    const wins = attempts.filter((a) => a.status === 'fulfilled');
    const conflicts = attempts.filter((a) => a.status === 'rejected' && a.reason?.code === 'P2002');
    assert.equal(wins.length, 1, 'Exactly one concurrent worker may claim the webhook event');
    assert.equal(conflicts.length, 4, 'All other 4 concurrent workers must hit P2002');
  } finally {
    await prisma.paymentWebhookEvent.deleteMany({ where: { eventId } }).catch(() => {});
  }
});

test('Redis cross-instance pub/sub and session key invalidation work across two independent clients', async () => {
  const redisUrl = (process.env.REDIS_URL || 'redis://127.0.0.1:6379').replace('localhost', '127.0.0.1');
  const instanceA = new Redis(redisUrl, { maxRetriesPerRequest: 2, family: 4 });
  const instanceB = new Redis(redisUrl, { maxRetriesPerRequest: 2, family: 4 });
  const subB = instanceB.duplicate();
  instanceA.on('error', () => {});
  instanceB.on('error', () => {});
  subB.on('error', () => {});
  const key = `test:session:${crypto.randomUUID()}`;
  const channel = `test:sync:${crypto.randomUUID()}`;

  try {
    await instanceA.set(key, 'active', 'EX', 60);
    assert.equal(await instanceB.get(key), 'active');
    await instanceA.del(key);
    assert.equal(await instanceB.get(key), null, 'Session deletion on instance A must immediately be visible on instance B');

    const received = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Redis pub/sub timeout')), 4000);
      subB.on('message', (ch, msg) => {
        if (ch === channel) {
          clearTimeout(t);
          resolve(msg);
        }
      });
    });

    await subB.subscribe(channel);
    await instanceA.publish(channel, 'session_revoked');
    assert.equal(await received, 'session_revoked');
  } finally {
    await subB.quit().catch(() => {});
    await instanceA.quit().catch(() => {});
    await instanceB.quit().catch(() => {});
  }
});

test('Main Super Admin exclusivity enforces yashashyashash1@gmail.com only', () => {
  assert.equal(isMainSuperAdminEmail('yashashyashash1@gmail.com'), true);
  assert.equal(isMainSuperAdminEmail('YASHASHYASHASH1@GMAIL.COM'), true);
  assert.equal(isMainSuperAdminEmail('secondary@cortexcode.ai'), false);
  assert.equal(isMainSuperAdminEmail('attacker@gmail.com'), false);
});

test.after(async () => {
  await prisma.$disconnect();
});
