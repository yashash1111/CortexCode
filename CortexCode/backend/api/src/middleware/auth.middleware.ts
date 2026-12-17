import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, JwtPayload } from '../shared/utils/jwt';
import prisma from '../config/prisma';
import { isMainSuperAdminEmail } from '../modules/admin/services/adminHierarchy';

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
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        accountStatus: true,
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
      if (!payload.sid) {
        return res.status(401).json({
          success: false,
          error: { message: 'Session expired or invalid. Please log in again.' }
        });
      }

      const activeSession = await prisma.refreshToken.findFirst({
        where: {
          id: payload.sid,
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });

      if (!activeSession) {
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
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      error: { message: 'Session expired or invalid. Please log in again.' }
    });
  }
};
