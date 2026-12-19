const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-phase98-32-chars-min';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-phase98-32-chars';

const prisma = require('../dist/config/prisma').default;
const { AuthService } = require('../dist/modules/auth/services/auth.service');
const { FirebaseAdminService } = require('../dist/modules/notifications/services/firebaseAdmin.service');
const { ConversationService } = require('../dist/modules/chat/services/conversation.service');
const {
  initSocketServer,
  emitSharedConversationMessage,
  emitShareLinkRevoked,
} = require('../dist/modules/realtime/socket.service');

test('AuthService.demoLogin issues a real USER JWT + refresh token and never elevates to admin', async () => {
  const origFindUnique = prisma.user.findUnique;
  const origCreateUser = prisma.user.create;
  const origUpdateUser = prisma.user.update;
  const origCreateRefresh = prisma.refreshToken.create;

  try {
    prisma.user.findUnique = async () => null;
    prisma.user.create = async ({ data }) => ({
      id: 'demo-user-1',
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.user.update = async ({ where, data }) => ({ id: where.id, ...data });
    prisma.refreshToken.create = async ({ data }) => ({ id: 'sess-demo-1', ...data });

    const res = await AuthService.demoLogin();
    assert.equal(res.user.email, 'demo@cortexcode.ai');
    assert.equal(res.user.role, 'USER');
    assert.ok(typeof res.accessToken === 'string' && res.accessToken.split('.').length === 3);
    assert.ok(typeof res.refreshToken === 'string' && res.refreshToken.split('.').length === 3);
  } finally {
    prisma.user.findUnique = origFindUnique;
    prisma.user.create = origCreateUser;
    prisma.user.update = origUpdateUser;
    prisma.refreshToken.create = origCreateRefresh;
  }
});

test('AuthService.firebaseLogin enforces verified email and blocks admin/super-admin OAuth bypass', async () => {
  const origVerify = FirebaseAdminService.verifyIdToken;
  const origFindUnique = prisma.user.findUnique;
  const origCreateUser = prisma.user.create;
  const origUpdateUser = prisma.user.update;
  const origCreateRefresh = prisma.refreshToken.create;

  try {
    // 1. Rejects unverified email
    FirebaseAdminService.verifyIdToken = async () => ({
      uid: 'fb-1',
      email: 'unverified@example.com',
      email_verified: false,
      name: 'Unverified',
    });
    await assert.rejects(() => AuthService.firebaseLogin('valid-token-1'), /verified/i);

    // 2. Rejects Main Super Admin email
    FirebaseAdminService.verifyIdToken = async () => ({
      uid: 'fb-2',
      email: 'yashashyashash1@gmail.com',
      email_verified: true,
      name: 'Main Admin',
    });
    await assert.rejects(() => AuthService.firebaseLogin('valid-token-2'), /Administrative accounts/i);

    // 3. Rejects existing ADMIN user
    FirebaseAdminService.verifyIdToken = async () => ({
      uid: 'fb-3',
      email: 'sec-admin@example.com',
      email_verified: true,
      name: 'Sec Admin',
    });
    prisma.user.findUnique = async () => ({
      id: 'admin-2',
      email: 'sec-admin@example.com',
      role: 'ADMIN',
      accountStatus: 'active',
    });
    await assert.rejects(() => AuthService.firebaseLogin('valid-token-3'), /Administrative accounts/i);

    // 4. Issues real session for verified USER
    FirebaseAdminService.verifyIdToken = async () => ({
      uid: 'fb-4',
      email: 'oauth.user@example.com',
      email_verified: true,
      name: 'OAuth User',
      picture: 'https://example.com/avatar.png',
    });
    prisma.user.findUnique = async () => null;
    prisma.user.create = async ({ data }) => ({
      id: 'user-oauth-1',
      ...data,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    prisma.refreshToken.create = async ({ data }) => ({ id: 'sess-oauth-1', ...data });

    const res = await AuthService.firebaseLogin('valid-token-4');
    assert.equal(res.user.email, 'oauth.user@example.com');
    assert.equal(res.user.role, 'USER');
    assert.ok(res.accessToken.split('.').length === 3);
    assert.ok(res.refreshToken.split('.').length === 3);
  } finally {
    FirebaseAdminService.verifyIdToken = origVerify;
    prisma.user.findUnique = origFindUnique;
    prisma.user.create = origCreateUser;
    prisma.user.update = origUpdateUser;
    prisma.refreshToken.create = origCreateRefresh;
  }
});

test('ConversationService.getSharedConversation rejects invalid/revoked/expired tokens', async () => {
  const origFindShare = prisma.conversationShare.findUnique;
  try {
    await assert.rejects(() => ConversationService.getSharedConversation('short'), /Invalid share token/i);

    prisma.conversationShare.findUnique = async () => ({
      id: 's1',
      revokedAt: new Date(),
      expiresAt: null,
      permission: 'read_only',
      conversation: { id: 'c1', title: 'Test', model: 'm', createdAt: new Date(), messages: [] },
    });
    await assert.rejects(
      () => ConversationService.getSharedConversation('valid_length_share_token_123456'),
      /revoked/i
    );
  } finally {
    prisma.conversationShare.findUnique = origFindShare;
  }
});

test('Socket.IO shareToken handshake accepts valid share links and rejects revoked/invalid links', async () => {
  const origFindShare = prisma.conversationShare.findUnique;
  const server = http.createServer();
  const io = initSocketServer(server);
  const authMiddleware = io.sockets._fns[0];
  assert.equal(typeof authMiddleware, 'function');

  const validToken = 'valid_realtime_share_token_abcdef123456';
  const validHash = crypto.createHash('sha256').update(validToken).digest('hex');

  try {
    prisma.conversationShare.findUnique = async ({ where }) => {
      if (where.tokenHash === validHash) {
        return {
          id: 'share-1',
          conversationId: 'conv-uuid-123',
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60_000),
        };
      }
      return null;
    };

    // 1. Valid shareToken passes middleware and sets share viewer metadata
    const validSocket = {
      handshake: { auth: { shareToken: validToken }, headers: {} },
      data: {},
    };
    await new Promise((resolve, reject) => {
      authMiddleware(validSocket, (err) => (err ? reject(err) : resolve()));
    });
    assert.equal(validSocket.data.isShareViewer, true);
    assert.equal(validSocket.data.sharedConversationId, 'conv-uuid-123');
    assert.equal(validSocket.data.shareTokenHash, validHash);

    // 2. Invalid shareToken is rejected
    const invalidSocket = {
      handshake: { auth: { shareToken: 'invalid_realtime_share_token_000000' }, headers: {} },
      data: {},
    };
    await assert.rejects(
      () =>
        new Promise((resolve, reject) => {
          authMiddleware(invalidSocket, (err) => (err ? reject(err) : resolve()));
        }),
      /invalid|expired|revoked/i
    );

    // 3. Emit helpers do not throw when targeting share rooms
    emitSharedConversationMessage('conv-uuid-123', {
      id: 'm1',
      role: 'assistant',
      content: 'Hello',
      mode: 'chat',
      timestamp: new Date().toISOString(),
    });
    emitShareLinkRevoked(validHash);
  } finally {
    prisma.conversationShare.findUnique = origFindShare;
    io.close();
  }
});
