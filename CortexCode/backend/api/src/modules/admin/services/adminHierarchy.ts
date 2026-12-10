import { Request, Response, NextFunction } from 'express';
import prisma from '../../../config/prisma';

export const MAIN_SUPER_ADMIN_EMAIL = 'yashashyashash1@gmail.com';

export const GRANULAR_ADMIN_PERMISSIONS = [
  'overview.read',
  'users.read',
  'users.manage',
  'sessions.manage',
  'subscriptions.read',
  'subscriptions.manage',
  'analytics.read',
  'monitoring.read',
  'audit.read',
  'settings.manage',
] as const;

export type GranularAdminPermission = (typeof GRANULAR_ADMIN_PERMISSIONS)[number];

export interface AdminAuthContext {
  userId: string;
  email: string;
  name: string;
  level: 'MAIN_SUPER_ADMIN' | 'SECONDARY_ADMIN';
  isMainSuperAdmin: boolean;
  permissions: Set<string>;
}

declare global {
  namespace Express {
    interface Request {
      adminContext?: AdminAuthContext;
    }
  }
}

export function isMainSuperAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === MAIN_SUPER_ADMIN_EMAIL;
}

export async function resolveAdminContext(userId: string): Promise<AdminAuthContext | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      accountStatus: true,
      adminRole: {
        select: {
          level: true,
          status: true,
          permissions: { select: { permission: true } },
        },
      },
    },
  });

  if (!user || user.accountStatus === 'suspended') {
    return null;
  }

  // Exclusive Main Super Admin identity check
  if (isMainSuperAdminEmail(user.email) && (user.role === 'SUPER_ADMIN' || user.adminRole?.level === 'MAIN_SUPER_ADMIN')) {
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      level: 'MAIN_SUPER_ADMIN',
      isMainSuperAdmin: true,
      permissions: new Set(['*', ...GRANULAR_ADMIN_PERMISSIONS]),
    };
  }

  // Secondary Admin must have active AdminRole and must NEVER escalate to MAIN_SUPER_ADMIN
  if (
    user.role === 'ADMIN' &&
    user.adminRole &&
    user.adminRole.status === 'active' &&
    user.adminRole.level === 'SECONDARY_ADMIN'
  ) {
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      level: 'SECONDARY_ADMIN',
      isMainSuperAdmin: false,
      permissions: new Set(user.adminRole.permissions.map((p) => p.permission)),
    };
  }

  return null;
}

export const requireAdminContext = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
    }
    const ctx = await resolveAdminContext(userId);
    if (!ctx) {
      return res.status(403).json({
        success: false,
        error: { message: 'Administrator privileges required.' },
      });
    }
    req.adminContext = ctx;
    next();
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Admin authorization failed.' } });
  }
};

export const requireMainSuperAdmin = (req: Request, res: Response, next: NextFunction) => {
  const ctx = req.adminContext;
  if (!ctx || !ctx.isMainSuperAdmin || !isMainSuperAdminEmail(ctx.email)) {
    return res.status(403).json({
      success: false,
      error: {
        message: 'Exclusive Main Super Admin authority required. Secondary admins cannot perform this action.',
      },
    });
  }
  next();
};

export const requireAdminPermission = (permission: GranularAdminPermission) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const ctx = req.adminContext;
    if (!ctx) {
      return res.status(403).json({ success: false, error: { message: 'Administrator context missing.' } });
    }
    if (ctx.isMainSuperAdmin || ctx.permissions.has('*') || ctx.permissions.has(permission)) {
      return next();
    }
    return res.status(403).json({
      success: false,
      error: { message: `Missing required permission: ${permission}` },
    });
  };
};

export async function assertNotTargetingMainSuperAdmin(targetUserId: string) {
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { email: true, role: true },
  });
  if (target && (isMainSuperAdminEmail(target.email) || target.role === 'SUPER_ADMIN')) {
    const err = new Error('Action forbidden: Main Super Admin account is immutable and protected.');
    (err as any).status = 403;
    throw err;
  }
}
