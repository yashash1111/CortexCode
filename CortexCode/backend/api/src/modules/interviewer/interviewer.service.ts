import crypto from 'crypto';
import prisma from '../../config/prisma';
import { AuthService } from '../auth/services/auth.service';
import { AuthChallengeService } from '../auth/services/authChallenge.service';
import { EmailDispatcherService } from '../notifications/services/emailDispatcher.service';
import { isMainSuperAdminEmail } from '../admin/services/adminHierarchy';
import { disconnectUserSockets } from '../realtime/socket.service';
import { invalidateAuthSessionCache } from '../../middleware/auth.middleware';
import { hashPassword } from '../../shared/utils/password';
import { getPublicAppUrl } from '../../utils/appUrl';

export interface InterviewerInviteInput {
  email: string;
  name?: string;
  actorId: string;
  actorEmail: string;
  actorLevel: string;
  ipAddress?: string | null;
}

function buildOneClickLoginUrl(rawToken: string): string {
  const baseUrl = getPublicAppUrl().replace(/\/+$/, '');
  return `${baseUrl}/interviewer/login?token=${encodeURIComponent(rawToken)}`;
}

async function sendInterviewerLoginEmail(params: {
  userId: string;
  challengeId: string;
  email: string;
  name: string;
  loginUrl: string;
  expiresAt: Date;
  invitedByEmail?: string;
}) {
  const expiresMinutes = Math.max(1, Math.round((params.expiresAt.getTime() - Date.now()) / 60000));
  const intro = params.invitedByEmail
    ? `An administrator (${params.invitedByEmail}) has granted you interviewer access on CortexCode.`
    : 'You requested a one-click sign-in link for your CortexCode Interviewer Dashboard.';

  return EmailDispatcherService.sendEmail({
    eventId: `interviewer_login_link_${params.challengeId}`,
    userId: params.userId,
    to: params.email,
    subject: 'Your CortexCode One-Click Interviewer Login Link',
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #111827;">
        <h2 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">CortexCode Interviewer Sign-In</h2>
        <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #374151;">
          Hi ${params.name || 'Interviewer'},
        </p>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #374151;">
          ${intro} Click the button below to sign in directly to your Interviewer Dashboard.
        </p>
        <div style="margin: 24px 0;">
          <a href="${params.loginUrl}" style="display: inline-block; background-color: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 24px; border-radius: 8px;">
            Sign In to Interviewer Dashboard
          </a>
        </div>
        <p style="margin: 0 0 8px; font-size: 12px; color: #6b7280;">
          This link is valid for <strong>${expiresMinutes} minutes</strong> and can only be used <strong>once</strong>.
        </p>
        <p style="margin: 0; font-size: 12px; color: #6b7280;">
          If you did not request this link, you can safely ignore this email.
        </p>
      </div>
    `,
    text: `${intro}\n\nSign in with this single-use link (expires in ${expiresMinutes} minutes):\n${params.loginUrl}\n\nIf you did not request this link, please ignore this email.`,
  });
}

export class InterviewerService {
  static async requestOneClickLink(params: {
    email: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    const normalizedEmail = String(params.email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      throw new Error('A valid email address is required.');
    }

    const genericResponse = {
      message: 'If an authorized interviewer account exists for this email, a single-use login link has been sent.',
    };

    if (isMainSuperAdminEmail(normalizedEmail)) {
      return genericResponse;
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        accountStatus: true,
        emailVerified: true,
      },
    });

    if (!user || user.role !== 'INTERVIEWER' || user.accountStatus !== 'active' || !user.emailVerified) {
      return genericResponse;
    }

    const challenge = await AuthChallengeService.issueOneClickInterviewerChallenge({
      userId: user.id,
      email: user.email,
      ipAddress: params.ipAddress,
    });

    const loginUrl = buildOneClickLoginUrl(challenge.token);
    await sendInterviewerLoginEmail({
      userId: user.id,
      challengeId: challenge.challengeId,
      email: user.email,
      name: user.name,
      loginUrl,
      expiresAt: challenge.expiresAt,
    }).catch((err) => {
      console.error('[InterviewerService] Failed to dispatch one-click login email:', err);
    });

    await prisma.adminAuditLog
      .create({
        data: {
          actorId: user.id,
          actorEmail: user.email,
          actorLevel: 'INTERVIEWER',
          action: 'INTERVIEWER_LINK_REQUESTED',
          targetType: 'User',
          targetId: user.id,
          outcome: 'success',
          ipAddress: params.ipAddress ?? null,
          metadata: { challengeId: challenge.challengeId },
        },
      })
      .catch(() => {});

    return genericResponse;
  }

  static async verifyOneClickLink(params: {
    token: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    const verification = await AuthChallengeService.verifyAndConsumeOneClickInterviewerChallenge(params.token);
    if (!verification.ok) {
      return verification;
    }

    const user = await prisma.user.findFirst({
      where: verification.userId
        ? { id: verification.userId }
        : { email: verification.email },
    });

    if (
      !user ||
      isMainSuperAdminEmail(user.email) ||
      user.role !== 'INTERVIEWER' ||
      user.accountStatus !== 'active' ||
      !user.emailVerified
    ) {
      await prisma.adminAuditLog
        .create({
          data: {
            actorId: user?.id ?? 'unknown',
            actorEmail: verification.email,
            actorLevel: user?.role ?? 'UNKNOWN',
            action: 'INTERVIEWER_ONE_CLICK_LOGIN',
            targetType: 'User',
            targetId: user?.id ?? null,
            outcome: 'failure',
            ipAddress: params.ipAddress ?? null,
            metadata: {
              challengeId: verification.challengeId,
              reason: 'ROLE_OR_STATUS_INVALID',
            },
          },
        })
        .catch(() => {});

      return {
        ok: false as const,
        status: 403,
        code: 'INTERVIEWER_UNAUTHORIZED',
        message: 'This account is not authorized to access the Interviewer Dashboard.',
      };
    }

    const session = await AuthService.issueInterviewerSession(user);

    await prisma.adminAuditLog
      .create({
        data: {
          actorId: user.id,
          actorEmail: user.email,
          actorLevel: 'INTERVIEWER',
          action: 'INTERVIEWER_ONE_CLICK_LOGIN',
          targetType: 'User',
          targetId: user.id,
          outcome: 'success',
          ipAddress: params.ipAddress ?? null,
          metadata: {
            challengeId: verification.challengeId,
            userAgent: params.userAgent ?? null,
          },
        },
      })
      .catch(() => {});

    return {
      ok: true as const,
      ...session,
    };
  }

  static async getDashboardData(interviewerId: string) {
    const [
      interviewer,
      totalSessions,
      activeSessions,
      completedSessions,
      recentSessions,
      totalAssessments,
    ] = await Promise.all([
      prisma.user.findUnique({
        where: { id: interviewerId },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          avatarUrl: true,
          createdAt: true,
        },
      }),
      prisma.mockInterviewSession.count(),
      prisma.mockInterviewSession.count({
        where: { status: { in: ['created', 'in_progress', 'paused'] } },
      }),
      prisma.mockInterviewSession.count({
        where: { status: 'completed' },
      }),
      prisma.mockInterviewSession.findMany({
        take: 15,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          role: true,
          experienceLevel: true,
          difficulty: true,
          interviewType: true,
          status: true,
          questionsAsked: true,
          questionLimit: true,
          durationMinutes: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
      prisma.assessmentSession.count(),
    ]);

    return {
      interviewer,
      metrics: {
        totalSessions,
        activeSessions,
        completedSessions,
        totalAssessments,
      },
      recentSessions,
    };
  }

  static async listInterviewers() {
    return prisma.user.findMany({
      where: { role: 'INTERVIEWER' },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        accountStatus: true,
        emailVerified: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  static async inviteInterviewer(input: InterviewerInviteInput) {
    const normalizedEmail = String(input.email || '').trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      throw new Error('A valid interviewer email address is required.');
    }

    if (isMainSuperAdminEmail(normalizedEmail)) {
      const err = new Error('The Main Super Admin identity cannot be assigned or modified via interviewer invite.');
      (err as any).statusCode = 403;
      throw err;
    }

    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (user && (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN')) {
      const err = new Error('Administrative accounts cannot be converted to interviewer accounts.');
      (err as any).statusCode = 403;
      throw err;
    }

    if (!user) {
      const randomPassword = crypto.randomBytes(32).toString('hex');
      const passwordHash = await hashPassword(randomPassword);
      user = await prisma.user.create({
        data: {
          email: normalizedEmail,
          name: (input.name || normalizedEmail.split('@')[0] || 'Interviewer').trim(),
          passwordHash,
          role: 'INTERVIEWER',
          accountStatus: 'active',
          emailVerified: true,
        },
      });
    } else {
      if (user.accountStatus !== 'active') {
        const err = new Error('Cannot grant interviewer access to a suspended or inactive account.');
        (err as any).statusCode = 400;
        throw err;
      }
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          role: 'INTERVIEWER',
          emailVerified: true,
          ...(input.name ? { name: input.name.trim() } : {}),
        },
      });
    }

    const challenge = await AuthChallengeService.issueOneClickInterviewerChallenge({
      userId: user.id,
      email: user.email,
      ipAddress: input.ipAddress,
    });

    const loginUrl = buildOneClickLoginUrl(challenge.token);
    const emailResult = await sendInterviewerLoginEmail({
      userId: user.id,
      challengeId: challenge.challengeId,
      email: user.email,
      name: user.name,
      loginUrl,
      expiresAt: challenge.expiresAt,
      invitedByEmail: input.actorEmail,
    });

    await prisma.adminAuditLog.create({
      data: {
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        actorLevel: input.actorLevel,
        action: 'INTERVIEWER_INVITED',
        targetType: 'User',
        targetId: user.id,
        outcome: 'success',
        ipAddress: input.ipAddress ?? null,
        metadata: {
          interviewerEmail: user.email,
          challengeId: challenge.challengeId,
          emailSent: emailResult.success,
        },
      },
    });

    return {
      interviewer: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        accountStatus: user.accountStatus,
      },
      expiresAt: challenge.expiresAt.toISOString(),
      emailSent: emailResult.success,
    };
  }

  static async revokeInterviewer(params: {
    targetUserId: string;
    actorId: string;
    actorEmail: string;
    actorLevel: string;
    ipAddress?: string | null;
  }) {
    const target = await prisma.user.findUnique({
      where: { id: params.targetUserId },
    });

    if (!target) {
      const err = new Error('Interviewer account not found.');
      (err as any).statusCode = 404;
      throw err;
    }

    if (isMainSuperAdminEmail(target.email) || target.role === 'ADMIN' || target.role === 'SUPER_ADMIN') {
      const err = new Error('Administrative accounts cannot be modified through interviewer revocation.');
      (err as any).statusCode = 403;
      throw err;
    }

    const now = new Date();

    await prisma.$transaction([
      prisma.user.update({
        where: { id: target.id },
        data: { role: 'USER' },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      }),
      prisma.authChallenge.updateMany({
        where: {
          email: target.email.toLowerCase(),
          purpose: 'INTERVIEWER_ONE_CLICK_LOGIN',
          invalidatedAt: null,
        },
        data: { invalidatedAt: now },
      }),
    ]);

    disconnectUserSockets(target.id, 'interviewer_access_revoked');
    invalidateAuthSessionCache(target.id);

    await prisma.adminAuditLog.create({
      data: {
        actorId: params.actorId,
        actorEmail: params.actorEmail,
        actorLevel: params.actorLevel,
        action: 'INTERVIEWER_REVOKED',
        targetType: 'User',
        targetId: target.id,
        outcome: 'success',
        ipAddress: params.ipAddress ?? null,
        metadata: { interviewerEmail: target.email },
      },
    });

    return { revoked: true, userId: target.id };
  }
}
