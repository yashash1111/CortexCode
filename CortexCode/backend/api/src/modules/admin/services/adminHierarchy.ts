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
  isLocked: boolean;
  lockedAt: string | null;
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

export function buildAdminContextFromUser(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  emailVerified: boolean;
  accountStatus: string;
  adminRole?: {
    level: string;
    status: string;
    sessionLockedAt: Date | null;
    permissions: Array<{ permission: string }>;
  } | null;
} | null): AdminAuthContext | null {
  if (!user || !user.emailVerified || user.accountStatus !== 'active') {
    return null;
  }

  if (
    isMainSuperAdminEmail(user.email) &&
    user.role === 'SUPER_ADMIN' &&
    (!user.adminRole || (user.adminRole.status === 'active' && user.adminRole.level === 'MAIN_SUPER_ADMIN'))
  ) {
    const lockedAt = user.adminRole?.sessionLockedAt || null;
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      level: 'MAIN_SUPER_ADMIN',
      isMainSuperAdmin: true,
      isLocked: Boolean(lockedAt),
      lockedAt: lockedAt ? lockedAt.toISOString() : null,
      permissions: new Set(['*', ...GRANULAR_ADMIN_PERMISSIONS]),
    };
  }

  if (
    user.role === 'ADMIN' &&
    user.adminRole &&
    user.adminRole.status === 'active' &&
    user.adminRole.level === 'SECONDARY_ADMIN'
  ) {
    const lockedAt = user.adminRole.sessionLockedAt || null;
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      level: 'SECONDARY_ADMIN',
      isMainSuperAdmin: false,
      isLocked: Boolean(lockedAt),
      lockedAt: lockedAt ? lockedAt.toISOString() : null,
      permissions: new Set(user.adminRole.permissions.map((p) => p.permission)),
    };
  }

  return null;
}

export async function resolveAdminContext(userId: string): Promise<AdminAuthContext | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      emailVerified: true,
      accountStatus: true,
      adminRole: {
        select: {
          level: true,
          status: true,
          sessionLockedAt: true,
          permissions: { select: { permission: true } },
        },
      },
    },
  });

  return buildAdminContextFromUser(user);
}

export const requireAdminContext = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
    }
    const ctx = req.adminContext ?? (await resolveAdminContext(userId));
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

export const requireUnlockedAdminSession = (req: Request, res: Response, next: NextFunction) => {
  if (req.adminContext?.isLocked) {
    return res.status(423).json({
      success: false,
      locked: true,
      error: {
        message: 'Admin session is locked. Unlock with your Super Admin password and a fresh 6-digit OTP.',
      },
    });
  }
  next();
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
