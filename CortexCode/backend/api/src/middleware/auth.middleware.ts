import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, JwtPayload } from '../shared/utils/jwt';
import prisma from '../config/prisma';
import { buildAdminContextFromUser, isMainSuperAdminEmail } from '../modules/admin/services/adminHierarchy';

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload & { email?: string; name?: string };
    }
  }
}

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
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

    req.user = {
      ...payload,
      email: user.email,
      name: user.name,
    };

    const adminCtx = buildAdminContextFromUser(user);
    if (adminCtx) {
      req.adminContext = adminCtx;
    }

    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Session expired or invalid. Please log in again.' }
    });
  }
};
