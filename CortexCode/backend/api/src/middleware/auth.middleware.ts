import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, JwtPayload } from '../shared/utils/jwt';
import prisma from '../config/prisma';
import { buildAdminContextFromUser, isMainSuperAdminEmail, type AdminAuthContext } from '../modules/admin/services/adminHierarchy';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload & { email?: string; name?: string };
      authDurationMs?: number;
    }
  }
}

interface CachedAuthEntry {
  email: string;
  name: string;
  adminContext: AdminAuthContext | null;
  expiresAt: number;
}

const authSessionCache = new Map<string, CachedAuthEntry>();
const AUTH_CACHE_TTL_MS = 5_000;
const MAX_AUTH_CACHE_ENTRIES = 500;

export function invalidateAuthSessionCache(userId?: string): void {
  if (!userId) return;
  for (const key of authSessionCache.keys()) {
    if (key === userId || key.startsWith(`${userId}:`)) {
      authSessionCache.delete(key);
    }
  }
}

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  const authStart = Date.now();
  // Extract token from HttpOnly cookie or Authorization Bearer header
  let token: string | undefined = req.cookies?.accessToken;

  if (!token) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    }
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      error: { message: 'Authentication required. Please log in.' }
    });
  }

  try {
    const payload = verifyAccessToken(token);
    const cacheKey = `${payload.userId}:${payload.sid || 'nosid'}`;
    const nowMs = Date.now();
    const cached = authSessionCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      req.user = {
        ...payload,
        email: cached.email,
        name: cached.name,
      };
      if (cached.adminContext) {
        req.adminContext = cached.adminContext;
      }
      req.authDurationMs = Date.now() - authStart;
      return next();
    }

    const now = new Date();
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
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
        ...(payload.sid
          ? {
              refreshTokens: {
                where: {
                  id: payload.sid,
                  revokedAt: null,
                  expiresAt: { gt: now },
                },
                select: { id: true },
                take: 1,
              },
            }
          : {}),
      },
    });

    if (!user || (user.accountStatus || '').toLowerCase() !== 'active') {
      return res.status(401).json({
        success: false,
        error: { message: 'Account is unavailable or suspended. Please log in again.' }
      });
    }

    const requiresActiveSessionRecord =
      isMainSuperAdminEmail(user.email) || user.role === 'SUPER_ADMIN' || Boolean(payload.sid);

    if (requiresActiveSessionRecord) {
      const matchedTokens = (user as { refreshTokens?: Array<{ id: string }> }).refreshTokens;
      if (!payload.sid || !matchedTokens || matchedTokens.length === 0) {
        return res.status(401).json({
          success: false,
          error: { message: 'Session has been revoked or expired. Please log in again.' }
        });
      }
    }

    const adminCtx = buildAdminContextFromUser(user);
    if (authSessionCache.size >= MAX_AUTH_CACHE_ENTRIES) {
      const oldest = authSessionCache.keys().next().value;
      if (oldest) authSessionCache.delete(oldest);
    }
    authSessionCache.set(cacheKey, {
      email: user.email,
      name: user.name,
      adminContext: adminCtx,
      expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
    });

    req.user = {
      ...payload,
      email: user.email,
      name: user.name,
    };

    if (adminCtx) {
      req.adminContext = adminCtx;
    }

    req.authDurationMs = Date.now() - authStart;
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Session expired or invalid. Please log in again.' }
    });
  }
};
