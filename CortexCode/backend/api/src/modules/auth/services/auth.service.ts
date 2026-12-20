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

const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;
const FAILED_LOGIN_MAX_ATTEMPTS = 8;
const failedLoginByEmail = new Map<string, { count: number; windowStart: number }>();

function assertLoginNotThrottled(email: string) {
  const entry = failedLoginByEmail.get(email);
  if (!entry) return;
  if (Date.now() - entry.windowStart > FAILED_LOGIN_WINDOW_MS) {
    failedLoginByEmail.delete(email);
    return;
  }
  if (entry.count >= FAILED_LOGIN_MAX_ATTEMPTS) {
    const err: any = new Error('Too many failed login attempts for this account. Please try again later.');
    err.statusCode = 429;
    throw err;
  }
}

function recordFailedLoginAttempt(email: string) {
  const now = Date.now();
  const entry = failedLoginByEmail.get(email);
  if (!entry || now - entry.windowStart > FAILED_LOGIN_WINDOW_MS) {
    failedLoginByEmail.set(email, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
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
      // Strictly invalidate all previous Main Admin sessions across other devices/browsers in parallel
      await Promise.all([
        prisma.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
        prisma.adminSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: new Date() },
        }),
      ]);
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
    if (isMainAdmin || user.role === 'USER' || user.role === 'INTERVIEWER') {
      primeAuthSessionCache(user.id, createdSession.id, user);
    }

    const { passwordHash, ...safeUser } = user;
    return { user: safeUser, accessToken, refreshToken };
  }

  /**
   * Issue a standard authenticated session for a verified INTERVIEWER account.
   */
  static async issueInterviewerSession(user: {
    id: string;
    email: string;
    role: string;
    accountStatus: string;
    emailVerified: boolean;
    [key: string]: unknown;
  }) {
    if (isMainSuperAdminEmail(user.email) || user.role !== 'INTERVIEWER') {
      throw new Error('Account is not authorized for interviewer login.');
    }
    if (user.accountStatus !== 'active') {
      throw new Error('Account is suspended or inactive.');
    }
    if (!user.emailVerified) {
      throw new Error('Email address must be verified before signing in.');
    }
    return this.issueSession(user);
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

    assertLoginNotThrottled(normalizedEmail);

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user || !user.passwordHash || !user.passwordHash.startsWith('$2')) {
      recordFailedLoginAttempt(normalizedEmail);
      throw new Error('Invalid email or password.');
    }

    if (user.accountStatus === 'suspended') {
      throw new Error('Your account has been suspended. Contact support for assistance.');
    }

    const isValidPassword = await verifyPassword(data.password, user.passwordHash);
    if (!isValidPassword) {
      recordFailedLoginAttempt(normalizedEmail);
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

    failedLoginByEmail.delete(normalizedEmail);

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

    void prisma.user
      .update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      })
      .catch(() => {});

    if (user.adminRole?.id) {
      void prisma.adminRole
        .update({
          where: { id: user.adminRole.id },
          data: { sessionLockedAt: null },
        })
        .catch(() => {});
    }

    const { adminRole: _adminRole, ...cleanUser } = user;
    return this.issueSession(cleanUser);
  }

  static async demoLogin() {
    if (process.env.ALLOW_DEMO_LOGIN === 'false') {
      const err: any = new Error('Demo login is disabled.');
      err.statusCode = 403;
      throw err;
    }

    // Create an isolated ephemeral demo user per session so concurrent demo users never share data
    const suffix = crypto.randomUUID();
    const demoEmail = `demo_${suffix}@demo.cortexcode.local`;
    const randomSecret = crypto.randomBytes(32).toString('hex');
    const passwordHash = await hashPassword(randomSecret);
    const user = await prisma.user.create({
      data: {
        name: 'Demo Developer',
        email: demoEmail,
        passwordHash,
        emailVerified: true,
        role: 'USER',
        accountStatus: 'active',
        lastLoginAt: new Date(),
      },
    });

    return this.issueSession(user);
  }

  private static async resolveVerifiedGitHubEmail(
    githubAccessToken: string,
    expectedGithubUid?: string
  ): Promise<{ email: string; verified: boolean } | null> {
    try {
      const headers = {
        Authorization: `Bearer ${githubAccessToken.trim()}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'CortexCode-Auth',
      };
      const [userRes, emailsRes] = await Promise.all([
        fetch('https://api.github.com/user', { headers, signal: AbortSignal.timeout(4000) }),
        fetch('https://api.github.com/user/emails', { headers, signal: AbortSignal.timeout(4000) }),
      ]);
      if (!userRes.ok || !emailsRes.ok) return null;
      const ghUser = (await userRes.json()) as { id?: number | string };
      if (expectedGithubUid && String(ghUser?.id || '') !== String(expectedGithubUid)) {
        return null;
      }
      const emails = (await emailsRes.json()) as Array<{
        email?: string;
        primary?: boolean;
        verified?: boolean;
      }>;
      if (!Array.isArray(emails)) return null;
      const verifiedEmails = emails.filter((e) => e.verified === true && typeof e.email === 'string' && e.email.trim());
      const nonAdminVerified = verifiedEmails.filter((e) => !isMainSuperAdminEmail(e.email));
      const pool = nonAdminVerified.length > 0 ? nonAdminVerified : verifiedEmails;
      const nonNoreply = pool.filter((e) => !e.email!.toLowerCase().endsWith('@users.noreply.github.com'));
      const chosen =
        nonNoreply.find((e) => e.primary) ||
        nonNoreply[0] ||
        pool.find((e) => e.primary) ||
        pool[0];
      if (!chosen?.email) return null;
      return { email: chosen.email.trim().toLowerCase(), verified: true };
    } catch {
      return null;
    }
  }

  private static async resolveVerifiedGoogleEmail(
    googleAccessToken: string,
    expectedGoogleSub?: string
  ): Promise<{ email: string; verified: boolean } | null> {
    try {
      const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${googleAccessToken.trim()}` },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as { sub?: string; email?: string; email_verified?: boolean };
      if (!data?.email || typeof data.email !== 'string') return null;
      // Strictly bind the Google OAuth access token to the same Google identity inside the verified Firebase ID token
      if (expectedGoogleSub && String(data.sub || '') !== String(expectedGoogleSub)) {
        return null;
      }
      return {
        email: data.email.trim().toLowerCase(),
        verified: data.email_verified === true,
      };
    } catch {
      return null;
    }
  }

  static async firebaseLogin(idToken: string, githubAccessToken?: string, googleAccessToken?: string) {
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

    let rawEmail = decoded.email?.trim().toLowerCase();
    let emailVerified = decoded.email_verified === true;

    const signInProvider = decoded.firebase?.sign_in_provider;
    if ((!rawEmail || !emailVerified) && signInProvider === 'github.com' && githubAccessToken?.trim()) {
      const expectedGhUid = decoded.firebase?.identities?.['github.com']?.[0];
      const ghResolved = await AuthService.resolveVerifiedGitHubEmail(githubAccessToken, expectedGhUid);
      if (ghResolved) {
        if (!rawEmail) rawEmail = ghResolved.email;
        if (ghResolved.email === rawEmail) emailVerified = ghResolved.verified;
      }
    }

    if ((!rawEmail || !emailVerified) && signInProvider === 'google.com' && googleAccessToken?.trim()) {
      const expectedGoogleSub = decoded.firebase?.identities?.['google.com']?.[0];
      const googleResolved = await AuthService.resolveVerifiedGoogleEmail(googleAccessToken, expectedGoogleSub);
      if (googleResolved) {
        if (!rawEmail) rawEmail = googleResolved.email;
        if (googleResolved.email === rawEmail) emailVerified = googleResolved.verified;
      }
    }

    // Fallback to verified identity email claim when Google returns email inside firebase.identities
    if (!rawEmail && signInProvider === 'google.com') {
      const identityEmail = decoded.firebase?.identities?.email?.[0];
      if (typeof identityEmail === 'string' && identityEmail.includes('@')) {
        rawEmail = identityEmail.trim().toLowerCase();
      }
    }

    if (!rawEmail) {
      throw new Error('OAuth provider did not return an email address.');
    }
    if (!emailVerified) {
      throw new Error('OAuth email address must be verified before signing in.');
    }

    if (isMainSuperAdminEmail(rawEmail)) {
      const err: any = new Error('Administrative accounts must sign in with password and OTP verification.');
      err.statusCode = 403;
      throw err;
    }

    let user = await prisma.user.findUnique({ where: { email: rawEmail } });
    let isNewUser = false;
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
      isNewUser = true;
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

    if (signInProvider === 'github.com' && process.env.REQUIRE_GITHUB_OAUTH_2FA === 'true') {
      return {
        requiresOtp: true as const,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          avatarUrl: user.avatarUrl,
        },
        accessToken: null,
        refreshToken: null,
        isNewUser,
      };
    }

    return {
      requiresOtp: false as const,
      ...(await this.issueSession(user)),
      isNewUser,
    };
  }

  static async completeUserOtpSession(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.accountStatus !== 'active') {
      const err: any = new Error('User account is not active.');
      err.status = 403;
      throw err;
    }
    void prisma.user
      .update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      })
      .catch(() => {});
    return this.issueSession(user);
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

    if (user.accountStatus !== 'active') {
      const err: any = new Error('Your account is suspended or inactive.');
      err.statusCode = 403;
      throw err;
    }

    const tokenHash = hashRefreshToken(token);
    const now = new Date();
    const matched = await prisma.refreshToken.findFirst({
      where: {
        userId: user.id,
        tokenHash,
      },
    });

    if (!matched) {
      throw new Error('Invalid or revoked refresh token.');
    }

    // Detect replay of an already-rotated/revoked refresh token and revoke all active sessions for safety
    if (matched.revokedAt !== null) {
      await prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await prisma.adminSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      disconnectUserSockets(user.id, 'refresh_token_reuse_detected');
      invalidateAuthSessionCache(user.id);
      const err: any = new Error('Session token reuse detected. Please log in again.');
      err.statusCode = 401;
      throw err;
    }

    if (matched.expiresAt <= now) {
      throw new Error('Refresh token expired.');
    }

    const isMainAdmin = isMainSuperAdminEmail(user.email);
    const newRefreshToken = generateRefreshToken(user.id);

    const expiresAt = new Date();
    if (isMainAdmin) {
      expiresAt.setHours(expiresAt.getHours() + 12);
    } else {
      expiresAt.setDate(expiresAt.getDate() + 7);
    }

    // Atomically claim the current refresh token and issue its replacement
    const createdSession = await prisma.$transaction(async (tx) => {
      const claim = await tx.refreshToken.updateMany({
        where: {
          id: matched.id,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { revokedAt: now },
      });

      if (claim.count !== 1) {
        const err: any = new Error('Refresh token already used.');
        err.statusCode = 401;
        throw err;
      }

      if (isMainAdmin) {
        await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null, id: { not: matched.id } },
          data: { revokedAt: now },
        });
        await tx.adminSession.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
      }

      return tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: hashRefreshToken(newRefreshToken),
          expiresAt,
        },
      });
    });

    const newAccessToken = generateAccessToken(user.id, createdSession.id);

    return { user, accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  static async logoutSession(userId?: string, refreshToken?: string) {
    const now = new Date();
    if (refreshToken) {
      const tokenHash = hashRefreshToken(refreshToken);
      await prisma.refreshToken.updateMany({
        where: {
          tokenHash,
          revokedAt: null,
          ...(userId ? { userId } : {}),
        },
        data: { revokedAt: now },
      });
      if (userId) {
        const remaining = await prisma.refreshToken.count({
          where: { userId, revokedAt: null, expiresAt: { gt: now } },
        });
        if (remaining === 0) {
          await prisma.adminSession.updateMany({
            where: { userId, revokedAt: null },
            data: { revokedAt: now },
          });
          disconnectUserSockets(userId, 'logout');
        }
        invalidateAuthSessionCache(userId);
      }
      return;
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
