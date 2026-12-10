const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  MAIN_SUPER_ADMIN_EMAIL,
  isMainSuperAdminEmail,
  requireMainSuperAdmin,
  requireAdminPermission,
} = require(path.resolve(__dirname, '../dist/modules/admin/services/adminHierarchy.js'));

const { hashOtpCode } = require(
  path.resolve(__dirname, '../dist/modules/admin/services/adminOtp.service.js')
);

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

test('MAIN_SUPER_ADMIN_EMAIL is exclusively yashashyashash1@gmail.com', () => {
  assert.equal(MAIN_SUPER_ADMIN_EMAIL, 'yashashyashash1@gmail.com');
  assert.equal(isMainSuperAdminEmail('yashashyashash1@gmail.com'), true);
  assert.equal(isMainSuperAdminEmail('YASHASHYASHASH1@GMAIL.COM'), true);
  assert.equal(isMainSuperAdminEmail('secondary@cortexcode.ai'), false);
  assert.equal(isMainSuperAdminEmail(''), false);
});

test('requireMainSuperAdmin allows Main Super Admin and blocks Secondary Admin with 403', () => {
  let calledNext = false;
  const resSuper = createMockRes();
  requireMainSuperAdmin(
    {
      adminContext: {
        userId: 'u1',
        email: 'yashashyashash1@gmail.com',
        name: 'Yashash',
        level: 'MAIN_SUPER_ADMIN',
        isMainSuperAdmin: true,
        permissions: new Set(['*']),
      },
    },
    resSuper,
    () => {
      calledNext = true;
    }
  );
  assert.equal(calledNext, true);

  let secondaryNext = false;
  const resSecondary = createMockRes();
  requireMainSuperAdmin(
    {
      adminContext: {
        userId: 'u2',
        email: 'secondary@cortexcode.ai',
        name: 'Secondary',
        level: 'SECONDARY_ADMIN',
        isMainSuperAdmin: false,
        permissions: new Set(['overview.read', 'users.read']),
      },
    },
    resSecondary,
    () => {
      secondaryNext = true;
    }
  );
  assert.equal(secondaryNext, false);
  assert.equal(resSecondary.statusCode, 403);
  assert.equal(resSecondary.body.success, false);
});

test('requireAdminPermission enforces granular permissions for secondary admins', () => {
  const mw = requireAdminPermission('users.manage');

  let allowedNext = false;
  mw(
    {
      adminContext: {
        userId: 'u2',
        email: 'secondary@cortexcode.ai',
        name: 'Secondary',
        level: 'SECONDARY_ADMIN',
        isMainSuperAdmin: false,
        permissions: new Set(['overview.read', 'users.manage']),
      },
    },
    createMockRes(),
    () => {
      allowedNext = true;
    }
  );
  assert.equal(allowedNext, true);

  let deniedNext = false;
  const deniedRes = createMockRes();
  mw(
    {
      adminContext: {
        userId: 'u3',
        email: 'readonly@cortexcode.ai',
        name: 'ReadOnly',
        level: 'SECONDARY_ADMIN',
        isMainSuperAdmin: false,
        permissions: new Set(['overview.read']),
      },
    },
    deniedRes,
    () => {
      deniedNext = true;
    }
  );
  assert.equal(deniedNext, false);
  assert.equal(deniedRes.statusCode, 403);
});

test('hashOtpCode produces SHA-256 hash and never stores plaintext OTP', () => {
  const hash = hashOtpCode('482910');
  assert.equal(hash.length, 64);
  assert.notEqual(hash, '482910');
  assert.equal(hash, hashOtpCode('482910'));
});
