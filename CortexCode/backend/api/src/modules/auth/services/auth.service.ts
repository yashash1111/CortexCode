import crypto from 'crypto';
import prisma from '../../../config/prisma';
import { hashPassword, verifyPassword } from '../../../shared/utils/password';
import { generateAccessToken, generateRefreshToken, verifyRefreshToken } from '../../../shared/utils/jwt';
import { isMainSuperAdminEmail } from '../../admin/services/adminHierarchy';
import { disconnectUserSockets } from '../../realtime/socket.service';
import { invalidateAuthSessionCache, primeAuthSessionCache } from '../../../middleware/auth.middleware';
import { FirebaseAdminService } from '../../notifications/services/firebaseAdmin.service';

function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export class AuthService {
  static async isAdminAccount(user: { email: string; role?: string | null }): Promise<boolean> {
    return (
      isMainSuperAdminEmail(user.email) ||
      user.role === 'SUPER_ADMIN' ||
      user.role === 'ADMIN'
    );
  }

  private static async issueSession(user: any) {
    const isMainAdmin = isMainSuperAdminEmail(user.email);

    if (isMainAdmin) {
      // Strictly invalidate all previous Main Admin sessions across other devices/browsers
      await prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await prisma.adminSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      disconnectUserSockets(user.id, 'new_admin_login');
      invalidateAuthSessionCache(user.id);
    }

    const refreshToken = generateRefreshToken(user.id);

    const expiresAt = new Date();
    if (isMainAdmin) {
      // Server-side 12h cap for Main Admin; browser cookie is session-only
      expiresAt.setHours(expiresAt.getHours() + 12);
    } else {
      expiresAt.setDate(expiresAt.getDate() + 7);
    }

    const createdSession = await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt,
      },
    });

    const accessToken = generateAccessToken(user.id, createdSession.id);
    if (isMainAdmin || user.role === 'USER') {
      primeAuthSessionCache(user.id, createdSession.id, user);
    }

    const { passwordHash, ...safeUser } = user;
    return { user: safeUser, accessToken, refreshToken };
  }

  static async register(data: { name: string; email: string; password: string }) {
    const normalizedEmail = data.email.trim().toLowerCase();

    if (isMainSuperAdminEmail(normalizedEmail)) {
      throw new Error('This email is reserved for system administration and must be bootstrapped on the server.');
    }

    const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existingUser) {
      throw new Error('An account with this email address already exists.');
    }

    const hashedPassword = await hashPassword(data.password);
    const user = await prisma.user.create({
      data: {
        name: data.name.trim(),
        email: normalizedEmail,
        passwordHash: hashedPassword,
      },
    });

    return this.issueSession(user);
  }

  static async login(data: { email: string; password: string }) {
    const normalizedEmail = (data.email || '').trim().toLowerCase();
    if (!normalizedEmail || typeof data.password !== 'string' || data.password.length === 0) {
      throw new Error('Invalid email or password.');
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user || !user.passwordHash || !user.passwordHash.startsWith('$2')) {
      throw new Error('Invalid email or password.');
    }

    if (user.accountStatus === 'suspended') {
      throw new Error('Your account has been suspended. Contact support for assistance.');
    }

    const isValidPassword = await verifyPassword(data.password, user.passwordHash);
    if (!isValidPassword) {
      if (await this.isAdminAccount(user)) {
        await prisma.adminAuditLog
          .create({
            data: {
              actorId: user.id,
              actorEmail: user.email,
              actorLevel: isMainSuperAdminEmail(user.email) ? 'MAIN_SUPER_ADMIN' : 'SECONDARY_ADMIN',
              action: 'ADMIN_LOGIN_PASSWORD_FAILED',
              targetType: 'auth_login',
              targetId: user.id,
              outcome: 'failure',
            },
          })
          .catch(() => {});
      }
      throw new Error('Invalid email or password.');
    }

    const requiresAdminOtp = await this.isAdminAccount(user);
    if (requiresAdminOtp) {
      const { passwordHash, ...safeUser } = user;
      return {
        requiresOtp: true as const,
        user: safeUser,
      };
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }).catch(() => {});

    const session = await this.issueSession(user);
    return {
      requiresOtp: false as const,
      ...session,
    };
  }

  static async completeAdminOtpSession(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { adminRole: { select: { id: true, status: true, level: true } } },
    });
    if (!user || user.accountStatus === 'suspended') {
      throw new Error('Administrator account is unavailable or suspended.');
    }
    if (!(await this.isAdminAccount(user))) {
      throw new Error('Account does not have administrator privileges.');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }).catch(() => {});

    if (user.adminRole?.id) {
      await prisma.adminRole.update({
        where: { id: user.adminRole.id },
        data: { sessionLockedAt: null },
      }).catch(() => {});
    }

    const { adminRole: _adminRole, ...cleanUser } = user;
    return this.issueSession(cleanUser);
  }

  static async demoLogin() {
    const demoEmail = 'demo@cortexcode.ai';
    let user = await prisma.user.findUnique({ where: { email: demoEmail } });

    if (!user) {
      const randomSecret = crypto.randomBytes(32).toString('hex');
      const passwordHash = await hashPassword(randomSecret);
      user = await prisma.user.create({
        data: {
          name: 'Demo Developer',
          email: demoEmail,
          passwordHash,
          emailVerified: true,
          role: 'USER',
          accountStatus: 'active',
        },
      });
    } else {
      if (user.role !== 'USER' || isMainSuperAdminEmail(user.email)) {
        throw new Error('Demo account configuration is invalid.');
      }
      if (user.accountStatus === 'suspended') {
        throw new Error('Demo account is currently unavailable.');
      }
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      }).catch(() => {});
    }

    return this.issueSession(user);
  }

  static async firebaseLogin(idToken: string) {
    if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
      throw new Error('Firebase ID token is required.');
    }

    let decoded;
    try {
      decoded = await FirebaseAdminService.verifyIdToken(idToken.trim());
    } catch {
      throw new Error('Invalid or expired OAuth token.');
    }

    if (!decoded) {
      const err: any = new Error('OAuth verification service is not configured on the server.');
      err.statusCode = 503;
      throw err;
    }

    const rawEmail = decoded.email?.trim().toLowerCase();
    if (!rawEmail) {
      throw new Error('OAuth provider did not return an email address.');
    }
    if (decoded.email_verified !== true) {
      throw new Error('OAuth email address must be verified before signing in.');
    }

    if (isMainSuperAdminEmail(rawEmail)) {
      const err: any = new Error('Administrative accounts must sign in with password and OTP verification.');
      err.statusCode = 403;
      throw err;
    }

    let user = await prisma.user.findUnique({ where: { email: rawEmail } });
    if (user) {
      if (user.role !== 'USER') {
        const err: any = new Error('Administrative accounts must sign in with password and OTP verification.');
        err.statusCode = 403;
        throw err;
      }
      if (user.accountStatus === 'suspended') {
        const err: any = new Error('Your account has been suspended. Contact support for assistance.');
        err.statusCode = 403;
        throw err;
      }
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: new Date(),
          emailVerified: true,
          ...(!user.avatarUrl && decoded.picture ? { avatarUrl: decoded.picture } : {}),
        },
      });
    } else {
      const displayName =
        (typeof decoded.name === 'string' && decoded.name.trim()) || rawEmail.split('@')[0] || 'Developer';
      user = await prisma.user.create({
        data: {
          name: displayName,
          email: rawEmail,
          passwordHash: null,
          emailVerified: true,
          avatarUrl: typeof decoded.picture === 'string' ? decoded.picture : null,
          role: 'USER',
          accountStatus: 'active',
          lastLoginAt: new Date(),
        },
      });
    }

    return {
      ...(await this.issueSession(user)),
      isNewUser: !user.createdAt || Date.now() - new Date(user.createdAt).getTime() < 5000,
    };
  }

  static async getUserById(id: string) {
    const user = await prisma.user.findUnique({ where: { id } });
    if (!user) return null;
    const { passwordHash, ...safeUser } = user;
    return safeUser;
  }

  static async refreshSession(token: string) {
    const payload = verifyRefreshToken(token);
    const user = await this.getUserById(payload.userId);
    if (!user) throw new Error('User not found');

    const tokenHash = hashRefreshToken(token);
    const matched = await prisma.refreshToken.findFirst({
      where: {
        userId: user.id,
        tokenHash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });

    if (!matched) {
      throw new Error('Invalid or revoked refresh token.');
    }

    // Rotate refresh token
    await prisma.refreshToken.update({
      where: { id: matched.id },
      data: { revokedAt: new Date() },
    });

    const isMainAdmin = isMainSuperAdminEmail(user.email);
    const newRefreshToken = generateRefreshToken(user.id);

    const expiresAt = new Date();
    if (isMainAdmin) {
      expiresAt.setHours(expiresAt.getHours() + 12);
    } else {
      expiresAt.setDate(expiresAt.getDate() + 7);
    }

    const createdSession = await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashRefreshToken(newRefreshToken),
        expiresAt,
      },
    });

    const newAccessToken = generateAccessToken(user.id, createdSession.id);

    return { user, accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  static async logoutSession(userId?: string, refreshToken?: string) {
    const now = new Date();
    if (refreshToken) {
      const tokenHash = hashRefreshToken(refreshToken);
      await prisma.refreshToken.updateMany({
        where: { tokenHash, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    if (userId) {
      await prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await prisma.adminSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      disconnectUserSockets(userId, 'logout');
      invalidateAuthSessionCache(userId);
    }
  }

  static async updatePasswordByEmail(email: string, hashedPassword: string) {
    const normalizedEmail = email.trim().toLowerCase();
    await prisma.user.update({
      where: { email: normalizedEmail },
      data: { passwordHash: hashedPassword },
    });
  }

  static async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.passwordHash) {
      throw new Error('User account not found.');
    }

    const isValidCurrent = await verifyPassword(currentPassword, user.passwordHash);
    if (!isValidCurrent) {
      throw new Error('Current password is incorrect.');
    }

    const newHashedPassword = await hashPassword(newPassword);
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHashedPassword },
    });

    const { passwordHash, ...safeUser } = updated;
    return safeUser;
  }
}
