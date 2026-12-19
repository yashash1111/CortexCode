const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-phase914-32-chars-min';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-phase914-32-chars';

const prisma = require('../dist/config/prisma').default;
const { generateAccessToken } = require('../dist/shared/utils/jwt');
const { ProfileController } = require('../dist/modules/profile/controllers/profile.controller');
const { SupportController } = require('../dist/modules/support/support.controller');
const { SupportService } = require('../dist/modules/support/support.service');

function createMockRes() {
  const headers = {};
  const out = { statusCode: 200, body: null, headers };
  return {
    status(code) {
      out.statusCode = code;
      return this;
    },
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    json(payload) {
      out.body = payload;
      return this;
    },
    send(payload) {
      out.body = payload;
      return this;
    },
    sendFile() {
      throw new Error('sendFile should not be called when durable DB record exists');
    },
    out,
  };
}

test('ProfileController.serveAvatar serves durable PostgreSQL UserAvatar with cross-origin CORP header', async () => {
  const origFindUnique = prisma.userAvatar.findUnique;
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  try {
    prisma.userAvatar.findUnique = async ({ where }) => {
      if (where.fileName === 'user1-1234-abcd.png') {
        return { mimeType: 'image/png', data: fakePng };
      }
      return null;
    };

    const res = createMockRes();
    await ProfileController.serveAvatar({ params: { filename: 'user1-1234-abcd.png' } }, res);
    assert.equal(res.out.statusCode, 200, `Expected 200, got ${res.out.statusCode}: ${JSON.stringify(res.out.body)}`);
    assert.equal(res.out.headers['content-type'], 'image/png');
    assert.equal(res.out.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.equal(Buffer.compare(res.out.body, fakePng), 0);

    const missingRes = createMockRes();
    await ProfileController.serveAvatar({ params: { filename: 'missing-1234-abcd.png' } }, missingRes);
    assert.equal(missingRes.out.statusCode, 404);
  } finally {
    prisma.userAvatar.findUnique = origFindUnique;
  }
});

test('SupportController.serveAttachment serves durable PostgreSQL fileData with exact filename & MIME and returns FILE_MISSING only when unrecoverable', async () => {
  const origFindUnique = prisma.supportTicketAttachment.findUnique;
  const origUserFind = prisma.user.findUnique;
  const origAdminRoleFind = prisma.adminRole.findFirst;
  const originalPdf = Buffer.from('%PDF-1.4 durable-original-bytes-phase914');

  try {
    prisma.adminRole.findFirst = async () => null;
    prisma.user.findUnique = async ({ where }) => ({
      id: where.id || 'user-owner-1',
      email: 'user@example.com',
      role: 'USER',
      accountStatus: 'active',
    });
    // 1. Durable attachment present in DB even though storagePath is db:// (not on disk)
    prisma.supportTicketAttachment.findUnique = async () => ({
      id: 'att-durable-1',
      fileName: 'Architecture Report (v2).pdf',
      mimeType: 'application/pdf',
      sizeBytes: originalPdf.length,
      storagePath: 'db://support/t-1/uuid_Architecture_Report_v2.pdf',
      fileData: originalPdf,
      ticket: { userId: 'user-owner-1' },
    });

    const ownerToken = generateAccessToken('user-owner-1');
    const otherToken = generateAccessToken('other-user');

    const res = createMockRes();
    await SupportController.serveAttachment(
      {
        params: { attachmentId: 'att-durable-1' },
        query: { download: '1' },
        headers: { authorization: `Bearer ${ownerToken}` },
      },
      res
    );
    assert.equal(res.out.statusCode, 200, `Expected 200, got ${res.out.statusCode}: ${JSON.stringify(res.out.body)}`);
    assert.equal(res.out.headers['content-type'], 'application/pdf');
    assert.equal(res.out.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.ok(res.out.headers['content-disposition'].includes('attachment;'));
    assert.ok(res.out.headers['content-disposition'].includes('Architecture Report (v2).pdf'));
    assert.equal(Buffer.compare(res.out.body, originalPdf), 0);

    // 2. Unauthorized user is blocked with 403
    const unauthRes = createMockRes();
    await SupportController.serveAttachment(
      {
        params: { attachmentId: 'att-durable-1' },
        query: {},
        headers: { authorization: `Bearer ${otherToken}` },
      },
      unauthRes
    );
    assert.equal(unauthRes.out.statusCode, 403);

    // 3. Unrecoverable legacy attachment (no fileData, missing on disk) returns 404 FILE_MISSING
    prisma.supportTicketAttachment.findUnique = async () => ({
      id: 'att-legacy-lost',
      fileName: 'old.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
      storagePath: '/nonexistent/ephemeral/path/old.pdf',
      fileData: null,
      ticket: { userId: 'user-owner-1' },
    });
    const lostRes = createMockRes();
    await SupportController.serveAttachment(
      {
        params: { attachmentId: 'att-legacy-lost' },
        query: { download: '1' },
        headers: { authorization: `Bearer ${ownerToken}` },
      },
      lostRes
    );
    assert.equal(lostRes.out.statusCode, 404);
    assert.equal(lostRes.out.body?.error?.code, 'FILE_MISSING');
  } finally {
    prisma.supportTicketAttachment.findUnique = origFindUnique;
    prisma.user.findUnique = origUserFind;
    prisma.adminRole.findFirst = origAdminRoleFind;
  }
});

test('SupportService.getAdminUnreadCount returns PostgreSQL aggregate count', async () => {
  const origAgg = prisma.supportTicket.aggregate;
  try {
    prisma.supportTicket.aggregate = async () => ({ _sum: { adminUnreadCount: 7 } });
    const count = await SupportService.getAdminUnreadCount();
    assert.equal(count, 7);
  } finally {
    prisma.supportTicket.aggregate = origAgg;
  }
});
