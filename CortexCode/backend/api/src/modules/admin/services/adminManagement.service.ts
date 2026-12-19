import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';
import { hashPassword, verifyPassword } from '../../../shared/utils/password';
import { revokeUserSessions } from '../../users/services/securityService';
import { AdminOtpService } from './adminOtp.service';
import { EmailDispatcherService } from '../../notifications/services/emailDispatcher.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { emitRealtimeEvent, disconnectUserSockets } from '../../realtime/socket.service';
import { AdminDashboardService } from './adminDashboard.service';
import { invalidateAuthSessionCache } from '../../../middleware/auth.middleware';
import {
  assertNotTargetingMainSuperAdmin,
  GRANULAR_ADMIN_PERMISSIONS,
  isMainSuperAdminEmail,
  MAIN_SUPER_ADMIN_EMAIL,
  type AdminAuthContext,
} from './adminHierarchy';

export async function recordAdminAuditLog(params: {
  actorId: string;
  actorEmail: string;
  actorLevel: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome?: 'success' | 'failure';
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}) {
  await prisma.adminAuditLog.create({
    data: {
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorLevel: params.actorLevel,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId || null,
      outcome: params.outcome || 'success',
      ipAddress: params.ipAddress || null,
      metadata: (params.metadata || {}) as Prisma.InputJsonValue,
    },
  });
  AdminDashboardService.invalidateOverviewCache();
  invalidateAuthSessionCache(params.targetId || undefined);
  invalidateAuthSessionCache(params.actorId);
}

export class AdminManagementService {
  static async listAdmins() {
    const roles = await prisma.adminRole.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        permissions: { select: { permission: true } },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            accountStatus: true,
            lastLoginAt: true,
            createdAt: true,
            _count: { select: { refreshTokens: { where: { revokedAt: null, expiresAt: { gt: new Date() } } } } },
          },
        },
      },
    });

    const invitations = await prisma.adminInvitation.findMany({
      where: { usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        name: true,
        title: true,
        permissions: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return { admins: roles, pendingInvitations: invitations };
  }

  static async inviteSecondaryAdmin(
    actor: AdminAuthContext,
    payload: {
      email: string;
      name: string;
      title?: string;
      permissions: string[];
      currentPassword: string;
      otpCode: string;
      ipAddress?: string;
    }
  ) {
    const targetEmail = payload.email.trim().toLowerCase();
    if (isMainSuperAdminEmail(targetEmail)) {
      const err = new Error('Cannot invite the Main Super Admin email as a secondary admin.');
      (err as any).status = 400;
      throw err;
    }

    const superUser = await prisma.user.findUnique({ where: { id: actor.userId } });
    if (!superUser?.passwordHash) {
      const err = new Error('Super Admin password authentication is required.');
      (err as any).status = 400;
      throw err;
    }

    const pwValid = await verifyPassword(payload.currentPassword, superUser.passwordHash);
    if (!pwValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.invite.rejected_password',
        targetType: 'admin_invitation',
        targetId: targetEmail,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Current Super Admin password is incorrect.');
      (err as any).status = 401;
      throw err;
    }

    const otpValid = await AdminOtpService.verifyOtp({
      userId: actor.userId,
      purpose: 'create_secondary_admin',
      code: payload.otpCode,
    });
    if (!otpValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.invite.rejected_otp',
        targetType: 'admin_invitation',
        targetId: targetEmail,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Invalid or expired 6-digit email OTP.');
      (err as any).status = 401;
      throw err;
    }

    const allowedSet = new Set<string>(GRANULAR_ADMIN_PERMISSIONS);
    const validPermissions = Array.from(
      new Set((payload.permissions || []).filter((p) => allowedSet.has(p)))
    );

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const invitation = await prisma.adminInvitation.create({
      data: {
        email: targetEmail,
        name: payload.name.trim(),
        title: payload.title?.trim() || 'Secondary Admin',
        permissions: validPermissions as Prisma.InputJsonValue,
        tokenHash,
        expiresAt,
        invitedById: actor.userId,
      },
    });

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.invited',
      targetType: 'admin_invitation',
      targetId: invitation.id,
      ipAddress: payload.ipAddress,
      metadata: { targetEmail, permissions: validPermissions },
    });

    const clientUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/+$/, '');
    return {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        name: invitation.name,
        title: invitation.title,
        permissions: validPermissions,
        expiresAt: invitation.expiresAt,
      },
      activationPath: `/admin/activate?token=${rawToken}`,
      activationUrl: `${clientUrl}/admin/activate?token=${rawToken}`,
    };
  }

  static async activateInvitation(params: { token: string; password: string }) {
    const tokenHash = crypto.createHash('sha256').update(params.token.trim()).digest('hex');
    const invitation = await prisma.adminInvitation.findUnique({ where: { tokenHash } });

    if (!invitation || invitation.usedAt || invitation.expiresAt.getTime() <= Date.now()) {
      const err = new Error('Activation link is invalid or has expired.');
      (err as any).status = 400;
      throw err;
    }

    if (isMainSuperAdminEmail(invitation.email)) {
      const err = new Error('Forbidden invitation target.');
      (err as any).status = 403;
      throw err;
    }

    const passwordHash = await hashPassword(params.password);
    const permissions = Array.isArray(invitation.permissions)
      ? invitation.permissions.map(String)
      : [];

    const user = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({ where: { email: invitation.email } });
      if (existing) {
        if (isMainSuperAdminEmail(existing.email)) {
          const err: any = new Error('Main Super Admin cannot be modified via invitation.');
          err.status = 403;
          throw err;
        }
        if (existing.accountStatus !== 'active') {
          const err: any = new Error('Cannot promote a suspended or inactive account.');
          err.status = 409;
          throw err;
        }
      }

      // Preserve existing user's passwordHash and profile data; only promote role
      const targetUser = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              emailVerified: true,
              role: 'ADMIN',
            },
          })
        : await tx.user.create({
            data: {
              name: invitation.name,
              email: invitation.email,
              passwordHash,
              emailVerified: true,
              role: 'ADMIN',
              accountStatus: 'active',
            },
          });

      if (existing) {
        await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      const adminRole = await tx.adminRole.upsert({
        where: { userId: targetUser.id },
        update: {
          level: 'SECONDARY_ADMIN',
          title: invitation.title,
          status: 'active',
          createdById: invitation.invitedById,
        },
        create: {
          userId: targetUser.id,
          level: 'SECONDARY_ADMIN',
          title: invitation.title,
          status: 'active',
          createdById: invitation.invitedById,
        },
      });

      await tx.adminPermission.deleteMany({ where: { adminRoleId: adminRole.id } });
      if (permissions.length > 0) {
        await tx.adminPermission.createMany({
          data: permissions.map((permission) => ({
            adminRoleId: adminRole.id,
            permission,
            grantedById: invitation.invitedById,
          })),
        });
      }

      await tx.adminInvitation.update({
        where: { id: invitation.id },
        data: { usedAt: new Date() },
      });

      return targetUser;
    });

    await recordAdminAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorLevel: 'SECONDARY_ADMIN',
      action: 'admin.activated',
      targetType: 'user',
      targetId: user.id,
      metadata: { permissions },
    });

    return { id: user.id, email: user.email, name: user.name, role: user.role };
  }

  static async updateAdminPermissions(
    actor: AdminAuthContext,
    targetUserId: string,
    permissions: string[],
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    const role = await prisma.adminRole.findUnique({ where: { userId: targetUserId } });
    if (!role) {
      const err = new Error('Secondary administrator not found.');
      (err as any).status = 404;
      throw err;
    }

    const allowedSet = new Set<string>(GRANULAR_ADMIN_PERMISSIONS);
    const valid = Array.from(new Set(permissions.filter((p) => allowedSet.has(p))));

    await prisma.$transaction([
      prisma.adminPermission.deleteMany({ where: { adminRoleId: role.id } }),
      ...(valid.length > 0
        ? [
            prisma.adminPermission.createMany({
              data: valid.map((permission) => ({
                adminRoleId: role.id,
                permission,
                grantedById: actor.userId,
              })),
            }),
          ]
        : []),
    ]);

    invalidateAuthSessionCache(targetUserId);
    disconnectUserSockets(targetUserId, 'admin_permissions_updated');

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.permissions_updated',
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
      metadata: { permissions: valid },
    });
  }

  static async setAdminStatus(
    actor: AdminAuthContext,
    targetUserId: string,
    status: 'active' | 'suspended' | 'revoked' | 'banned',
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    const roleStatus = status === 'banned' ? 'revoked' : status;

    await prisma.$transaction([
      prisma.adminRole.update({
        where: { userId: targetUserId },
        data: { status: roleStatus },
      }),
      ...(status === 'revoked' || status === 'banned'
        ? [
            prisma.user.update({
              where: { id: targetUserId },
              data: {
                role: 'USER',
                ...(status === 'banned' ? { accountStatus: 'banned', suspendedReason: 'Banned by Main Admin' } : {}),
              },
            }),
          ]
        : status === 'active'
          ? [
              prisma.user.update({
                where: { id: targetUserId },
                data: { role: 'ADMIN', accountStatus: 'active', suspendedReason: null },
              }),
            ]
          : []),
      prisma.adminSession.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    if (status !== 'active') {
      await revokeUserSessions(targetUserId);
      disconnectUserSockets(targetUserId, 'admin_access_revoked');
    }

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: `admin.status_${status}`,
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
    });
  }

  static async revokeAllSecondaryAdminSessions(actor: AdminAuthContext, ipAddress?: string) {
    const secondaryRoles = await prisma.adminRole.findMany({
      where: { level: 'SECONDARY_ADMIN' },
      select: { userId: true },
    });
    const ids = secondaryRoles.map((r) => r.userId);
    if (ids.length > 0) {
      await prisma.$transaction([
        prisma.refreshToken.updateMany({
          where: { userId: { in: ids }, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
        prisma.adminSession.updateMany({
          where: { userId: { in: ids }, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
      ]);
      for (const id of ids) {
        invalidateAuthSessionCache(id);
        disconnectUserSockets(id, 'admin_session_revoked');
      }
    }

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.revoke_all_secondary_sessions',
      targetType: 'system',
      ipAddress,
      metadata: { count: ids.length },
    });
  }

  static generateStrongPassword(length = 18): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%^&*-_=+';
    const all = upper + lower + digits + symbols;

    const chars = [
      upper[crypto.randomInt(upper.length)],
      lower[crypto.randomInt(lower.length)],
      digits[crypto.randomInt(digits.length)],
      symbols[crypto.randomInt(symbols.length)],
    ];
    for (let i = chars.length; i < length; i++) {
      chars.push(all[crypto.randomInt(all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
  }

  static async createSecondaryAdminDirect(
    actor: AdminAuthContext,
    payload: {
      email: string;
      name: string;
      title?: string;
      permissions: string[];
      currentPassword: string;
      otpCode: string;
      ipAddress?: string;
    }
  ) {
    const targetEmail = payload.email.trim().toLowerCase();
    if (isMainSuperAdminEmail(targetEmail)) {
      const err = new Error('Cannot modify or recreate the Main Super Admin account.');
      (err as any).status = 400;
      throw err;
    }

    const superUser = await prisma.user.findUnique({ where: { id: actor.userId } });
    if (!superUser?.passwordHash) {
      const err = new Error('Super Admin password authentication is required.');
      (err as any).status = 400;
      throw err;
    }

    const pwValid = await verifyPassword(payload.currentPassword, superUser.passwordHash);
    if (!pwValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.create.rejected_password',
        targetType: 'admin_role',
        targetId: targetEmail,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Current Super Admin password is incorrect.');
      (err as any).status = 401;
      throw err;
    }

    const otpValid = await AdminOtpService.verifyOtp({
      userId: actor.userId,
      purpose: 'create_secondary_admin',
      code: payload.otpCode,
    });
    if (!otpValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.create.rejected_otp',
        targetType: 'admin_role',
        targetId: targetEmail,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Invalid or expired 6-digit email OTP.');
      (err as any).status = 401;
      throw err;
    }

    const allowedSet = new Set<string>(GRANULAR_ADMIN_PERMISSIONS);
    const validPermissions = Array.from(
      new Set((payload.permissions || []).filter((p) => allowedSet.has(p)))
    );

    const existingUser = await prisma.user.findUnique({
      where: { email: targetEmail },
      select: { id: true },
    });
    if (existingUser) {
      const err: any = new Error(
        'An account with this email already exists. Use explicit admin promotion instead of direct creation.'
      );
      err.status = 409;
      throw err;
    }

    const generatedPassword = AdminManagementService.generateStrongPassword(18);
    const passwordHash = await hashPassword(generatedPassword);

    const user = await prisma.user.create({
      data: {
        name: payload.name.trim(),
        email: targetEmail,
        passwordHash,
        role: 'ADMIN',
        accountStatus: 'active',
        emailVerified: true,
        mustChangePassword: true,
      },
    });

    const role = await prisma.adminRole.upsert({
      where: { userId: user.id },
      update: {
        level: 'SECONDARY_ADMIN',
        title: payload.title?.trim() || 'Secondary Admin',
        status: 'active',
        sessionLockedAt: null,
      },
      create: {
        userId: user.id,
        level: 'SECONDARY_ADMIN',
        title: payload.title?.trim() || 'Secondary Admin',
        status: 'active',
        createdById: actor.userId,
      },
    });

    await prisma.$transaction([
      prisma.adminPermission.deleteMany({ where: { adminRoleId: role.id } }),
      ...validPermissions.map((permission) =>
        prisma.adminPermission.create({
          data: { adminRoleId: role.id, permission },
        })
      ),
    ]);

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.created_direct',
      targetType: 'user',
      targetId: user.id,
      ipAddress: payload.ipAddress,
      metadata: { targetEmail, title: role.title, permissions: validPermissions },
    });

    const clientUrl = (process.env.CLIENT_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/$/, '');
    const adminUrl = `${clientUrl}/admin`;
    const settingsUrl = `${clientUrl}/settings`;
    const safeName = (user.name || 'Admin').replace(/[<>]/g, '');
    const permsSummary = validPermissions.length > 0 ? validPermissions.join(', ') : 'Standard Admin Access';
    const eventId = `admin_created_${user.id}_${Date.now()}`;

    const emailResult = await EmailDispatcherService.sendEmail({
      eventId,
      userId: user.id,
      to: user.email,
      subject: 'Your CortexCode Admin Access & Temporary Password',
      html: `
        <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#09090b;color:#fafafa;padding:32px;border-radius:16px;max-width:560px;margin:0 auto;border:1px solid #27272a;">
          <h2 style="margin:0 0 12px;color:#fff;font-size:20px;">CortexCode Admin Access Granted</h2>
          <p style="color:#d4d4d8;font-size:14px;line-height:1.6;">
            Hi ${safeName}, you have been added as a <strong>${role.title}</strong> on CortexCode by <strong>${actor.email}</strong>.
          </p>
          <div style="margin:20px 0;padding:18px;background:#18181b;border:1px solid #27272a;border-radius:12px;">
            <p style="margin:0 0 8px;font-size:12px;color:#a1a1aa;">Login Email</p>
            <p style="margin:0 0 14px;font-size:14px;font-weight:600;color:#fff;">${user.email}</p>
            <p style="margin:0 0 8px;font-size:12px;color:#a1a1aa;">Temporary Password</p>
            <p style="margin:0;font-family:monospace;font-size:16px;font-weight:700;color:#38bdf8;letter-spacing:1px;">${generatedPassword}</p>
          </div>
          <p style="color:#fbbf24;font-size:13px;line-height:1.5;margin:0 0 16px;">
            <strong>Security Action Required:</strong> Please sign in and change this temporary password immediately from your Account Settings.
          </p>
          <p style="color:#a1a1aa;font-size:12px;margin:0 0 20px;">
            Assigned permissions: ${permsSummary}
          </p>
          <div style="display:flex;gap:12px;flex-wrap:wrap;">
            <a href="${adminUrl}" style="display:inline-block;padding:11px 22px;background:#2563eb;color:#fff;text-decoration:none;border-radius:10px;font-weight:600;font-size:13px;">Open Admin Dashboard</a>
            <a href="${settingsUrl}" style="display:inline-block;padding:11px 22px;background:#27272a;color:#fafafa;text-decoration:none;border-radius:10px;font-weight:600;font-size:13px;">Change Password</a>
          </div>
        </div>
      `,
      text: `Hi ${safeName},\n\nYou have been granted CortexCode Admin Access (${role.title}) by ${actor.email}.\n\nLogin Email: ${user.email}\nTemporary Password: ${generatedPassword}\nAssigned Permissions: ${permsSummary}\n\nIMPORTANT: Please sign in at ${adminUrl} and change your temporary password immediately at ${settingsUrl}.`,
      tags: [{ name: 'category', value: 'admin_access' }],
    }).catch((err: any) => ({
      success: false,
      provider: 'resend_api' as const,
      error: err?.message || 'Email dispatch failed',
    }));

    void NotificationService.notify({
      userId: user.id,
      eventId: `${eventId}_inapp`,
      type: 'security',
      category: 'admin',
      title: 'Admin Access Granted',
      content: `You were added as ${role.title}. Please change your temporary password after signing in.`,
      link: '/settings',
      critical: true,
      channels: { inApp: true, email: false, push: true },
    }).catch(console.error);

    emitRealtimeEvent({
      eventId: `${eventId}_rt`,
      type: 'admin_audit',
      userId: user.id,
      title: 'Secondary Admin Created',
      summary: `${user.email} was granted ${role.title} access`,
      data: { targetEmail: user.email, title: role.title, emailSent: emailResult.success },
    });

    return {
      admin: {
        id: role.id,
        userId: user.id,
        email: user.email,
        name: user.name,
        title: role.title,
        emailNotification: {
          sent: emailResult.success,
          provider: emailResult.provider,
          error: emailResult.error,
        },
        level: role.level,
        status: role.status,
        permissions: validPermissions,
      },
      generatedPassword,
    };
  }

  static async deleteSecondaryAdmin(actor: AdminAuthContext, targetUserId: string, ipAddress?: string) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    const existing = await prisma.adminRole.findUnique({
      where: { userId: targetUserId },
      include: { user: { select: { email: true } } },
    });

    if (!existing) {
      const err = new Error('Secondary administrator record not found.');
      (err as any).status = 404;
      throw err;
    }

    await revokeUserSessions(targetUserId);
    disconnectUserSockets(targetUserId, 'admin_access_revoked');

    await prisma.$transaction([
      prisma.adminPermission.deleteMany({ where: { adminRoleId: existing.id } }),
      prisma.adminSession.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.adminRole.delete({ where: { id: existing.id } }),
      prisma.user.update({
        where: { id: targetUserId },
        data: { role: 'USER', accountStatus: 'suspended', suspendedReason: 'Admin access permanently removed' },
      }),
    ]);

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.permanently_removed',
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
      metadata: { targetEmail: existing.user.email },
    });
  }

  static async lockAdminSession(actor: AdminAuthContext, ipAddress?: string) {
    const lockedAt = new Date();
    await prisma.adminRole.upsert({
      where: { userId: actor.userId },
      update: { sessionLockedAt: lockedAt },
      create: {
        userId: actor.userId,
        level: actor.isMainSuperAdmin ? 'MAIN_SUPER_ADMIN' : 'SECONDARY_ADMIN',
        title: actor.isMainSuperAdmin ? 'Main Super Admin' : 'Secondary Admin',
        status: 'active',
        sessionLockedAt: lockedAt,
      },
    });

    invalidateAuthSessionCache(actor.userId);
    disconnectUserSockets(actor.userId, 'admin_session_locked');

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.session_locked',
      targetType: 'admin_session',
      targetId: actor.userId,
      ipAddress,
    });

    return { lockedAt: lockedAt.toISOString() };
  }

  static async unlockAdminSession(
    actor: AdminAuthContext,
    payload: { password: string; otpCode: string; ipAddress?: string }
  ) {
    // Locked sessions always require the Main Admin password + a fresh 6-digit OTP
    const mainAdmin = await prisma.user.findUnique({
      where: { email: MAIN_SUPER_ADMIN_EMAIL },
      select: { id: true, email: true, passwordHash: true },
    });
    if (!mainAdmin?.passwordHash) {
      const err = new Error('Main Admin password authentication is required to unlock.');
      (err as any).status = 400;
      throw err;
    }

    const pwValid = await verifyPassword(payload.password, mainAdmin.passwordHash);
    if (!pwValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.session_unlock_rejected_password',
        targetType: 'admin_session',
        targetId: actor.userId,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Incorrect Main Admin password.');
      (err as any).status = 401;
      throw err;
    }

    const otpValid = await AdminOtpService.verifyOtp({
      userId: actor.userId,
      purpose: 'unlock_admin_session',
      code: payload.otpCode,
    });
    if (!otpValid) {
      await recordAdminAuditLog({
        actorId: actor.userId,
        actorEmail: actor.email,
        actorLevel: actor.level,
        action: 'admin.session_unlock_rejected_otp',
        targetType: 'admin_session',
        targetId: actor.userId,
        outcome: 'failure',
        ipAddress: payload.ipAddress,
      });
      const err = new Error('Invalid or expired 6-digit unlock OTP.');
      (err as any).status = 401;
      throw err;
    }

    await AdminOtpService.invalidateOtps(actor.userId, 'unlock_admin_session');

    await prisma.adminRole.updateMany({
      where: { userId: actor.userId },
      data: { sessionLockedAt: null },
    });

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.session_unlocked',
      targetType: 'admin_session',
      targetId: actor.userId,
      ipAddress: payload.ipAddress,
    });

    return { unlocked: true };
  }

  static async resetSecondaryAdminPassword(
    actor: AdminAuthContext,
    targetUserId: string,
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    const existing = await prisma.adminRole.findUnique({
      where: { userId: targetUserId },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
    if (!existing) {
      const err = new Error('Secondary administrator record not found.');
      (err as any).status = 404;
      throw err;
    }

    const generatedPassword = AdminManagementService.generateStrongPassword(18);
    const passwordHash = await hashPassword(generatedPassword);

    await prisma.user.update({
      where: { id: targetUserId },
      data: { passwordHash, mustChangePassword: true },
    });

    await revokeUserSessions(targetUserId);
    disconnectUserSockets(targetUserId, 'admin_password_reset');

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'admin.password_reset',
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
      metadata: { targetEmail: existing.user.email },
    });

    await EmailDispatcherService.sendEmail({
      eventId: `admin_pw_reset_${targetUserId}_${Date.now()}`,
      userId: targetUserId,
      to: existing.user.email,
      subject: 'CortexCode Secondary Admin Password Reset',
      html: `<p>Hello ${existing.user.name},</p><p>The Main Admin has reset your Secondary Admin password. Please sign in with your new temporary password and update it immediately.</p>`,
      text: `Hello ${existing.user.name},\n\nThe Main Admin has reset your Secondary Admin password. Please sign in with your new temporary password and update it immediately.`,
    }).catch(console.error);

    return { generatedPassword };
  }

  static async setSecondaryAdminSessionLock(
    actor: AdminAuthContext,
    targetUserId: string,
    locked: boolean,
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    const existing = await prisma.adminRole.findUnique({
      where: { userId: targetUserId },
      include: { user: { select: { email: true } } },
    });
    if (!existing) {
      const err = new Error('Secondary administrator record not found.');
      (err as any).status = 404;
      throw err;
    }

    const lockedAt = locked ? new Date() : null;
    await prisma.adminRole.update({
      where: { userId: targetUserId },
      data: { sessionLockedAt: lockedAt },
    });

    if (locked) {
      await revokeUserSessions(targetUserId);
      disconnectUserSockets(targetUserId, 'admin_session_locked');
    }

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: locked ? 'admin.secondary_session_locked' : 'admin.secondary_session_unlocked',
      targetType: 'admin_session',
      targetId: targetUserId,
      ipAddress,
      metadata: { targetEmail: existing.user.email },
    });

    return { locked, lockedAt: lockedAt ? lockedAt.toISOString() : null };
  }
}
