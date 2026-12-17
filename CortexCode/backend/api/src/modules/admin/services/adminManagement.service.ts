import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';
import { hashPassword, verifyPassword } from '../../../shared/utils/password';
import { revokeUserSessions } from '../../users/services/securityService';
import { AdminOtpService } from './adminOtp.service';
import {
  assertNotTargetingMainSuperAdmin,
  GRANULAR_ADMIN_PERMISSIONS,
  isMainSuperAdminEmail,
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

    const clientUrl = process.env.CLIENT_URL || 'http://localhost:3000';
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
      const targetUser = existing
        ? await tx.user.update({
            where: { id: existing.id },
            data: {
              name: invitation.name,
              passwordHash,
              emailVerified: true,
              role: 'ADMIN',
              accountStatus: 'active',
              mustChangePassword: false,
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
    status: 'active' | 'suspended' | 'revoked',
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    await prisma.$transaction([
      prisma.adminRole.update({
        where: { userId: targetUserId },
        data: { status },
      }),
      ...(status === 'revoked'
        ? [
            prisma.user.update({
              where: { id: targetUserId },
              data: { role: 'USER' },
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

    const generatedPassword = AdminManagementService.generateStrongPassword(18);
    const passwordHash = await hashPassword(generatedPassword);

    const user = await prisma.user.upsert({
      where: { email: targetEmail },
      update: {
        name: payload.name.trim(),
        passwordHash,
        role: 'ADMIN',
        accountStatus: 'active',
        emailVerified: true,
        mustChangePassword: true,
      },
      create: {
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

    return {
      admin: {
        id: role.id,
        userId: user.id,
        email: user.email,
        name: user.name,
        title: role.title,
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
    const user = await prisma.user.findUnique({ where: { id: actor.userId } });
    if (!user?.passwordHash) {
      const err = new Error('Password authentication is required to unlock.');
      (err as any).status = 400;
      throw err;
    }

    const pwValid = await verifyPassword(payload.password, user.passwordHash);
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
      const err = new Error('Incorrect Super Admin password.');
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
}
