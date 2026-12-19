const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-phase99-32-chars-min';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-phase99-32-chars';

const prisma = require('../dist/config/prisma').default;
const { AuthService } = require('../dist/modules/auth/services/auth.service');
const {
  AuthChallengeService,
  OTP_VALIDITY_SECONDS,
  hmacSha256Hex,
  validatePasswordStrength,
} = require('../dist/modules/auth/services/authChallenge.service');
const { hashPassword } = require('../dist/shared/utils/password');

test('AuthService.login requires 2FA OTP for Main Super Admin and Secondary Admin without issuing tokens', async () => {
  const origFindUser = prisma.user.findUnique;
  try {
    const pwHash = await hashPassword('AdminPass123!');
    prisma.user.findUnique = async ({ where }) => ({
      id: 'admin-1',
      name: 'Main Admin',
      email: where.email,
      passwordHash: pwHash,
      role: 'SUPER_ADMIN',
      accountStatus: 'active',
    });

    const res = await AuthService.login({
      email: 'yashashyashash1@gmail.com',
      password: 'AdminPass123!',
    });

    assert.equal(res.requiresOtp, true);
    assert.equal(res.accessToken, undefined);
    assert.equal(res.refreshToken, undefined);
  } finally {
    prisma.user.findUnique = origFindUser;
  }
});

test('AuthChallengeService enforces 30s expiry, hash-only storage, single-use consumption, max attempts, and resend invalidation', async () => {
  assert.equal(OTP_VALIDITY_SECONDS, 30);

  const origUpdateMany = prisma.authChallenge.updateMany;
  const origCreate = prisma.authChallenge.create;
  const origFindUnique = prisma.authChallenge.findUnique;
  const origUpdate = prisma.authChallenge.update;

  const store = new Map();

  try {
    prisma.authChallenge.updateMany = async ({ where, data }) => {
      let count = 0;
      for (const row of store.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.email && row.email !== where.email) continue;
        if (where.purpose && row.purpose !== where.purpose) continue;
        if (where.consumedAt === null && row.consumedAt !== null) continue;
        if (where.invalidatedAt === null && row.invalidatedAt !== null) continue;
        if (where.expiresAt?.gt && !(row.expiresAt > where.expiresAt.gt)) continue;
        Object.assign(row, data);
        count += 1;
      }
      return { count };
    };

    prisma.authChallenge.create = async ({ data }) => {
      const row = {
        id: `chal-${store.size + 1}`,
        ...data,
        verifiedAt: null,
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      };
      store.set(row.id, row);
      return row;
    };

    prisma.authChallenge.findUnique = async ({ where }) => {
      for (const row of store.values()) {
        if (where.challengeTokenHash && row.challengeTokenHash === where.challengeTokenHash) return row;
        if (where.resetTokenHash && row.resetTokenHash === where.resetTokenHash) return row;
      }
      return null;
    };

    prisma.authChallenge.update = async ({ where, data }) => {
      const row = store.get(where.id);
      if (data.attempts?.increment) {
        row.attempts += data.attempts.increment;
      } else {
        Object.assign(row, data);
      }
      return row;
    };

    // 1. Issue challenge -> stores hashes, not plaintext OTP
    const c1 = await AuthChallengeService.issueChallenge({
      userId: 'admin-1',
      email: 'yashashyashash1@gmail.com',
      purpose: 'ADMIN_LOGIN_OTP',
    });
    const stored1 = [...store.values()][0];
    assert.notEqual(stored1.otpHash, c1.otpCode);
    assert.equal(stored1.otpHash, hmacSha256Hex('otp:ADMIN_LOGIN_OTP:yashashyashash1@gmail.com', c1.otpCode));
    assert.notEqual(stored1.otpHash, hmacSha256Hex('otp:PASSWORD_RESET:yashashyashash1@gmail.com', c1.otpCode));
    assert.equal(Math.round((c1.expiresAt.getTime() - Date.now()) / 1000) <= 30, true);

    // 2. Resend invalidates previous challenge
    const c2 = await AuthChallengeService.issueChallenge({
      userId: 'admin-1',
      email: 'yashashyashash1@gmail.com',
      purpose: 'ADMIN_LOGIN_OTP',
    });
    assert.ok(stored1.invalidatedAt instanceof Date);
    const replayOld = await AuthChallengeService.verifyAdminLoginOtp({
      challengeToken: c1.challengeToken,
      otp: c1.otpCode,
    });
    assert.equal(replayOld.ok, false);
    assert.equal(replayOld.code, 'CHALLENGE_USED');

    // 3. Wrong OTP increments attempts; 5th failure invalidates
    for (let i = 0; i < 5; i++) {
      const bad = await AuthChallengeService.verifyAdminLoginOtp({
        challengeToken: c2.challengeToken,
        otp: '000000',
      });
      assert.equal(bad.ok, false);
    }
    const afterLock = await AuthChallengeService.verifyAdminLoginOtp({
      challengeToken: c2.challengeToken,
      otp: c2.otpCode,
    });
    assert.equal(afterLock.ok, false);

    // 4. Expired OTP is rejected
    const c3 = await AuthChallengeService.issueChallenge({
      userId: 'admin-1',
      email: 'yashashyashash1@gmail.com',
      purpose: 'ADMIN_LOGIN_OTP',
    });
    store.get(c3.challengeId).expiresAt = new Date(Date.now() - 1000);
    const expiredRes = await AuthChallengeService.verifyAdminLoginOtp({
      challengeToken: c3.challengeToken,
      otp: c3.otpCode,
    });
    assert.equal(expiredRes.ok, false);
    assert.equal(expiredRes.code, 'OTP_EXPIRED');

    // 5. Concurrent verification race: only one succeeds, replay is blocked
    const c4 = await AuthChallengeService.issueChallenge({
      userId: 'admin-1',
      email: 'yashashyashash1@gmail.com',
      purpose: 'ADMIN_LOGIN_OTP',
    });
    const [raceA, raceB] = await Promise.all([
      AuthChallengeService.verifyAdminLoginOtp({ challengeToken: c4.challengeToken, otp: c4.otpCode }),
      AuthChallengeService.verifyAdminLoginOtp({ challengeToken: c4.challengeToken, otp: c4.otpCode }),
    ]);
    const okCount = [raceA, raceB].filter((r) => r.ok).length;
    assert.equal(okCount, 1);
    const replayRes = await AuthChallengeService.verifyAdminLoginOtp({
      challengeToken: c4.challengeToken,
      otp: c4.otpCode,
    });
    assert.equal(replayRes.ok, false);
  } finally {
    prisma.authChallenge.updateMany = origUpdateMany;
    prisma.authChallenge.create = origCreate;
    prisma.authChallenge.findUnique = origFindUnique;
    prisma.authChallenge.update = origUpdate;
  }
});

test('validatePasswordStrength enforces 8+ chars, upper, lower, and number', () => {
  assert.equal(validatePasswordStrength('short').valid, false);
  assert.equal(validatePasswordStrength('alllowercase1').valid, false);
  assert.equal(validatePasswordStrength('ALLUPPERCASE1').valid, false);
  assert.equal(validatePasswordStrength('NoNumbersHere').valid, false);
  assert.equal(validatePasswordStrength('StrongPass1').valid, true);
});

test('AuthChallengeService password reset OTP and single-use reset token work end to end', async () => {
  const origUpdateMany = prisma.authChallenge.updateMany;
  const origCreate = prisma.authChallenge.create;
  const origFindFirst = prisma.authChallenge.findFirst;
  const origFindUnique = prisma.authChallenge.findUnique;
  const origUpdate = prisma.authChallenge.update;

  const store = new Map();

  try {
    prisma.authChallenge.updateMany = async ({ where, data }) => {
      let count = 0;
      for (const row of store.values()) {
        if (where.id && row.id !== where.id) continue;
        if (where.email && row.email !== where.email) continue;
        if (where.purpose && row.purpose !== where.purpose) continue;
        if (where.consumedAt === null && row.consumedAt !== null) continue;
        if (where.invalidatedAt === null && row.invalidatedAt !== null) continue;
        Object.assign(row, data);
        count += 1;
      }
      return { count };
    };
    prisma.authChallenge.create = async ({ data }) => {
      const row = {
        id: `rst-${store.size + 1}`,
        ...data,
        verifiedAt: null,
        consumedAt: null,
        invalidatedAt: null,
        createdAt: new Date(),
      };
      store.set(row.id, row);
      return row;
    };
    prisma.authChallenge.findFirst = async ({ where }) => {
      const matches = [...store.values()].filter(
        (r) =>
          r.email === where.email &&
          r.purpose === where.purpose &&
          r.consumedAt === null &&
          r.invalidatedAt === null
      );
      return matches[matches.length - 1] || null;
    };
    prisma.authChallenge.findUnique = async ({ where }) => {
      for (const row of store.values()) {
        if (where.resetTokenHash && row.resetTokenHash === where.resetTokenHash) return row;
      }
      return null;
    };
    prisma.authChallenge.update = async ({ where, data }) => {
      const row = store.get(where.id);
      Object.assign(row, data);
      return row;
    };

    const issued = await AuthChallengeService.issueChallenge({
      userId: 'u-reset-1',
      email: 'user@example.com',
      purpose: 'PASSWORD_RESET',
      includeResetToken: true,
    });

    const verified = await AuthChallengeService.verifyPasswordResetOtp({
      email: 'user@example.com',
      otp: issued.otpCode,
    });
    assert.equal(verified.ok, true);

    const consumed = await AuthChallengeService.consumePasswordReset({
      token: issued.resetToken,
    });
    assert.equal(consumed.ok, true);
    assert.equal(consumed.email, 'user@example.com');

    // Replay of consumed reset token fails
    const replay = await AuthChallengeService.consumePasswordReset({
      token: issued.resetToken,
    });
    assert.equal(replay.ok, false);
  } finally {
    prisma.authChallenge.updateMany = origUpdateMany;
    prisma.authChallenge.create = origCreate;
    prisma.authChallenge.findFirst = origFindFirst;
    prisma.authChallenge.findUnique = origFindUnique;
    prisma.authChallenge.update = origUpdate;
  }
});

test('Production mode rejects missing or short OTP_HMAC_SECRET without falling back to JWT_SECRET', async () => {
  const origNodeEnv = process.env.NODE_ENV;
  const origOtpSecret = process.env.OTP_HMAC_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.OTP_HMAC_SECRET;
    await assert.rejects(
      () =>
        AuthChallengeService.issueChallenge({
          userId: 'u-1',
          email: 'a@b.com',
          purpose: 'ADMIN_LOGIN_OTP',
        }),
      /OTP_HMAC_SECRET/i
    );

    process.env.OTP_HMAC_SECRET = 'too-short';
    await assert.rejects(
      () =>
        AuthChallengeService.issueChallenge({
          userId: 'u-1',
          email: 'a@b.com',
          purpose: 'ADMIN_LOGIN_OTP',
        }),
      /at least 32 characters/i
    );
  } finally {
    process.env.NODE_ENV = origNodeEnv;
    if (origOtpSecret === undefined) delete process.env.OTP_HMAC_SECRET;
    else process.env.OTP_HMAC_SECRET = origOtpSecret;
  }
});
