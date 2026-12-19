const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-super-admin-32-chars';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-super-admin-32';
process.env.OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || 'test-otp-hmac-secret-super-admin-32-chars';

const prisma = require('../dist/config/prisma').default;
const { AuthService } = require('../dist/modules/auth/services/auth.service');
const { AuthChallengeService } = require('../dist/modules/auth/services/authChallenge.service');
const { loginSchema } = require('../dist/modules/auth/validators/auth.validator');
const { hashPassword } = require('../dist/shared/utils/password');

test('Super Admin password authentication strictly rejects wrong, random, empty passwords and wrong emails without issuing OTP', async () => {
  const origFindUser = prisma.user.findUnique;
  const origAuditCreate = prisma.adminAuditLog.create;
  const origIssue = AuthChallengeService.issueChallenge;

  let otpIssuedCount = 0;
  let failedAuditCount = 0;

  try {
    const validHash = await hashPassword('CorrectSuperAdminPass123!');

    prisma.user.findUnique = async ({ where }) => {
      if (where.email === 'yashashyashash1@gmail.com') {
        return {
          id: 'super-admin-1',
          name: 'Main Super Admin',
          email: 'yashashyashash1@gmail.com',
          passwordHash: validHash,
          role: 'SUPER_ADMIN',
          accountStatus: 'active',
        };
      }
      return null;
    };

    prisma.adminAuditLog.create = async () => {
      failedAuditCount += 1;
      return { id: 'audit-1' };
    };

    AuthChallengeService.issueChallenge = async () => {
      otpIssuedCount += 1;
      return { challengeId: 'c1', challengeToken: 't1', otpCode: '123456', expiresAt: new Date() };
    };

    // 1. Correct email + incorrect password -> rejected, 0 OTPs
    await assert.rejects(
      () => AuthService.login({ email: 'yashashyashash1@gmail.com', password: 'WrongPassword123!' }),
      /Invalid email or password/
    );
    assert.equal(otpIssuedCount, 0);
    assert.equal(failedAuditCount, 1);

    // 2. Correct email + random password -> rejected, 0 OTPs
    await assert.rejects(
      () => AuthService.login({ email: 'yashashyashash1@gmail.com', password: 'random-xyz-98765' }),
      /Invalid email or password/
    );
    assert.equal(otpIssuedCount, 0);
    assert.equal(failedAuditCount, 2);

    // 3. Correct email + empty password -> rejected by both validator & service, 0 OTPs
    assert.throws(() => loginSchema.parse({ email: 'yashashyashash1@gmail.com', password: '' }));
    await assert.rejects(
      () => AuthService.login({ email: 'yashashyashash1@gmail.com', password: '' }),
      /Invalid email or password/
    );
    assert.equal(otpIssuedCount, 0);

    // 4. Incorrect email + random password -> rejected, 0 OTPs
    await assert.rejects(
      () => AuthService.login({ email: 'not-admin@example.com', password: 'RandomPassword1!' }),
      /Invalid email or password/
    );
    assert.equal(otpIssuedCount, 0);

    // 5. Correct email + correct password -> requiresOtp: true, no tokens yet
    const okRes = await AuthService.login({
      email: 'yashashyashash1@gmail.com',
      password: 'CorrectSuperAdminPass123!',
    });
    assert.equal(okRes.requiresOtp, true);
    assert.equal(okRes.accessToken, undefined);
    assert.equal(okRes.refreshToken, undefined);
  } finally {
    prisma.user.findUnique = origFindUser;
    prisma.adminAuditLog.create = origAuditCreate;
    AuthChallengeService.issueChallenge = origIssue;
  }
});
