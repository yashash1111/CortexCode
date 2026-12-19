import { Prisma } from '@prisma/client';
import prisma from '../../config/prisma';
import { FREE_FEATURES, PRO_FEATURES, SUBSCRIPTION_PLANS, type PlanFeatures } from './plans';
import { emitRealtimeEvent } from '../realtime/socket.service';

export interface ResolvedEntitlement {
  tier: 'free' | 'pro';
  isPro: boolean;
  planCode: string;
  activeUntil: string | null;
  features: PlanFeatures;
}

export class EntitlementService {
  static async ensurePlansSeeded() {
    const entries = Object.values(SUBSCRIPTION_PLANS);
    for (const plan of entries) {
      await prisma.subscriptionPlan.upsert({
        where: { code: plan.code },
        update: {
          name: plan.name,
          description: plan.description,
          priceInrPaise: plan.priceInrPaise,
          currency: 'INR',
          billingPeriodDays: plan.billingPeriodDays,
          features: plan.features as unknown as Prisma.InputJsonValue,
          isActive: true,
        },
        create: {
          code: plan.code,
          name: plan.name,
          description: plan.description,
          priceInrPaise: plan.priceInrPaise,
          currency: 'INR',
          billingPeriodDays: plan.billingPeriodDays,
          features: plan.features as unknown as Prisma.InputJsonValue,
          isActive: true,
        },
      });
    }
  }

  static async getUserEntitlement(userId: string): Promise<ResolvedEntitlement> {
    const ent = await prisma.userEntitlement.findUnique({ where: { userId } });
    if (!ent || !ent.isPro) {
      return {
        tier: 'free',
        isPro: false,
        planCode: 'free',
        activeUntil: null,
        features: FREE_FEATURES,
      };
    }

    // Automatically revoke Pro if activeUntil has expired
    if (ent.activeUntil && ent.activeUntil.getTime() <= Date.now()) {
      await prisma.$transaction([
        prisma.userEntitlement.update({
          where: { userId },
          data: {
            tier: 'free',
            isPro: false,
            planCode: 'free',
            activeUntil: null,
            features: FREE_FEATURES as unknown as Prisma.InputJsonValue,
          },
        }),
        prisma.subscription.updateMany({
          where: { userId, status: 'active', expiresAt: { lte: new Date() } },
          data: { status: 'expired' },
        }),
      ]);
      emitRealtimeEvent({
        eventId: `sub_expired_${userId}_${ent.activeUntil.getTime()}`,
        type: 'subscription_updated',
        action: 'expired',
        entityType: 'subscription',
        userId,
        title: 'Subscription Expired',
        summary: `Plan ${ent.planCode} expired and reverted to Free tier`,
        data: { planCode: ent.planCode, status: 'expired' },
      });
      return {
        tier: 'free',
        isPro: false,
        planCode: 'free',
        activeUntil: null,
        features: FREE_FEATURES,
      };
    }

    return {
      tier: 'pro',
      isPro: true,
      planCode: ent.planCode,
      activeUntil: ent.activeUntil ? ent.activeUntil.toISOString() : null,
      features: { ...PRO_FEATURES, ...((ent.features as Partial<PlanFeatures>) || {}) },
    };
  }

  static async activateProSubscription(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      planId: string;
      planCode: string;
      billingPeriodDays: number;
      paymentId: string;
    }
  ) {
    // Serialize subscription mutations per user within PostgreSQL so concurrent
    // verification + webhook calls cannot read a stale snapshot and double-extend expiresAt.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${params.userId}))`;

    const alreadyActivated = await tx.subscription.findUnique({
      where: { lastPaymentId: params.paymentId },
    });
    if (alreadyActivated) {
      return {
        expiresAt: alreadyActivated.expiresAt,
        changeType: 'renewed' as const,
        subscriptionId: alreadyActivated.id,
        alreadyActivated: true,
      };
    }

    const existingActive = await tx.subscription.findFirst({
      where: { userId: params.userId, status: { in: ['active', 'cancelled'] }, expiresAt: { gt: new Date() } },
      orderBy: { expiresAt: 'desc' },
      include: { plan: { select: { code: true, billingPeriodDays: true } } },
    });

    const changeType: 'created' | 'renewed' | 'upgraded' | 'downgraded' = !existingActive
      ? 'created'
      : existingActive.plan?.code === params.planCode
        ? 'renewed'
        : params.billingPeriodDays > (existingActive.plan?.billingPeriodDays || 0)
          ? 'upgraded'
          : 'downgraded';

    const baseStart = existingActive ? existingActive.expiresAt : new Date();
    const expiresAt = new Date(baseStart.getTime() + params.billingPeriodDays * 24 * 60 * 60 * 1000);

    let subscriptionId: string;
    if (existingActive) {
      const updatedSub = await tx.subscription.update({
        where: { id: existingActive.id },
        data: {
          planId: params.planId,
          status: 'active',
          cancelledAt: null,
          expiresAt,
          lastPaymentId: params.paymentId,
        },
      });
      subscriptionId = updatedSub.id;
    } else {
      const createdSub = await tx.subscription.create({
        data: {
          userId: params.userId,
          planId: params.planId,
          status: 'active',
          startsAt: new Date(),
          expiresAt,
          autoRenew: false,
          lastPaymentId: params.paymentId,
        },
      });
      subscriptionId = createdSub.id;
    }

    await tx.userEntitlement.upsert({
      where: { userId: params.userId },
      update: {
        tier: 'pro',
        isPro: true,
        planCode: params.planCode,
        activeUntil: expiresAt,
        features: PRO_FEATURES as unknown as Prisma.InputJsonValue,
      },
      create: {
        userId: params.userId,
        tier: 'pro',
        isPro: true,
        planCode: params.planCode,
        activeUntil: expiresAt,
        features: PRO_FEATURES as unknown as Prisma.InputJsonValue,
      },
    });

    return { expiresAt, changeType, subscriptionId, alreadyActivated: false };
  }

  static async revokeProEntitlement(
    tx: Prisma.TransactionClient,
    userId: string,
    reasonStatus: 'refunded' | 'expired' | 'cancelled' = 'refunded',
    paymentId?: string
  ) {
    if (paymentId) {
      const matchingSub = await tx.subscription.findFirst({
        where: { userId, lastPaymentId: paymentId, status: { in: ['active', 'pending'] } },
      });
      if (!matchingSub) {
        return;
      }
      await tx.subscription.update({
        where: { id: matchingSub.id },
        data: { status: reasonStatus, cancelledAt: new Date() },
      });
    } else {
      await tx.subscription.updateMany({
        where: { userId, status: { in: ['active', 'pending'] } },
        data: { status: reasonStatus, cancelledAt: new Date() },
      });
    }

    await tx.userEntitlement.upsert({
      where: { userId },
      update: {
        tier: 'free',
        isPro: false,
        planCode: 'free',
        activeUntil: null,
        features: FREE_FEATURES as unknown as Prisma.InputJsonValue,
      },
      create: {
        userId,
        tier: 'free',
        isPro: false,
        planCode: 'free',
        activeUntil: null,
        features: FREE_FEATURES as unknown as Prisma.InputJsonValue,
      },
    });
  }

  static async checkFeatureQuota(
    userId: string,
    feature: 'resume_analysis' | 'mock_interview'
  ): Promise<{ allowed: boolean; used: number; limit: number; isPro: boolean }> {
    const ent = await EntitlementService.getUserEntitlement(userId);
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    if (feature === 'resume_analysis') {
      const used = await prisma.resumeAnalysis.count({
        where: { userId, createdAt: { gte: monthStart } },
      });
      const limit = ent.features.monthlyResumeAnalyses;
      return { allowed: used < limit, used, limit, isPro: ent.isPro };
    }

    const used = await prisma.mockInterviewSession.count({
      where: { userId, createdAt: { gte: monthStart } },
    });
    const limit = ent.features.monthlyMockInterviews;
    return { allowed: used < limit, used, limit, isPro: ent.isPro };
  }
}
