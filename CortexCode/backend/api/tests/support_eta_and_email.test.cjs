const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-support-eta-32-chars';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-support-eta-32';

const prisma = require('../dist/config/prisma').default;
const {
  SupportService,
  computeDefaultResolutionEta,
  normalizeTimezone,
  formatDateTimeInTimezone,
} = require('../dist/modules/support/support.service');
const { NotificationService } = require('../dist/modules/notifications/services/notification.service');
const { buildSupportTicketEmail } = require('../dist/modules/notifications/services/emailTemplates');

test('3-day ETA calculation and timezone formatting work accurately', () => {
  const base = new Date('2026-12-19T10:00:00.000Z');
  const eta = computeDefaultResolutionEta(base);
  assert.equal(eta.toISOString(), '2026-12-22T10:00:00.000Z');

  assert.equal(normalizeTimezone('Asia/Kolkata'), 'Asia/Kolkata');
  assert.equal(normalizeTimezone('Invalid/Zone'), 'UTC');
  assert.equal(normalizeTimezone(''), 'UTC');

  const formattedIst = formatDateTimeInTimezone(eta, 'Asia/Kolkata');
  assert.match(formattedIst, /Dec 22, 2026/);
  assert.match(formattedIst, /IST|GMT\+5:30/);
});

test('buildSupportTicketEmail includes ticket ID, custom reason, description, ETA, and non-guarantee disclaimer', () => {
  const email = buildSupportTicketEmail({
    recipientName: 'Alex',
    subject: '[CC-SUP-123456] Support Request Received',
    title: 'Support Request Received',
    message: 'We received your request.',
    ticketCode: 'CC-SUP-123456',
    ticketSubject: 'SSO login loop',
    categoryLabel: 'Other',
    customReason: 'Enterprise SAML redirect',
    issueDescription: 'Redirect loops after callback.',
    status: 'open',
    priority: 'high',
    submittedAtText: 'Dec 19, 2026, 10:00 AM UTC',
    expectedResolutionText: 'Dec 22, 2026, 10:00 AM UTC',
    etaDisclaimer: 'Estimated resolution target: 3 calendar days from submission (not a guaranteed deadline).',
    ctaLabel: 'View Ticket',
    ctaPath: '/support?ticket=t-1',
  });

  assert.match(email.html, /CC-SUP-123456/);
  assert.match(email.html, /Enterprise SAML redirect/);
  assert.match(email.html, /Redirect loops after callback/);
  assert.match(email.html, /Dec 22, 2026/);
  assert.match(email.html, /not a guaranteed deadline/i);
  assert.match(email.text, /CC-SUP-123456/);
});

test('SupportService.createTicket requires customReason for "other", sets 3-day ETA, and handles email failure without duplicating tickets', async () => {
  const origFindUser = prisma.user.findUnique;
  const origFindTicket = prisma.supportTicket.findUnique;
  const origFindFirst = prisma.supportTicket.findFirst;
  const origUpdateTicket = prisma.supportTicket.update;
  const origTx = prisma.$transaction;
  const origNotify = NotificationService.notify;

  let createdTickets = 0;
  let capturedEmailPayload = null;
  let deliveryStatusUpdates = [];

  try {
    prisma.user.findUnique = async () => ({ id: 'u-1', name: 'Alex', email: 'alex@example.com' });
    prisma.supportTicket.findUnique = async () => null;

    // 1. Rejects category="other" without customReason
    await assert.rejects(
      () =>
        SupportService.createTicket('u-1', {
          subject: 'Need custom help',
          category: 'other',
          message: 'Detailed issue description here.',
        }),
      /custom support reason/i
    );

    // 2. Succeeds with customReason and survives email failure without duplicate ticket
    prisma.$transaction = async (fn) => {
      if (Array.isArray(fn)) return Promise.all(fn);
      return fn({
        supportTicket: {
          create: async ({ data }) => {
            createdTickets += 1;
            return { id: 't-1', ...data, updatedAt: new Date() };
          },
        },
        supportTicketMessage: {
          create: async ({ data }) => ({ id: 'm-1', ...data, createdAt: new Date() }),
        },
        supportTicketStatusHistory: {
          create: async ({ data }) => ({ id: 'h-1', ...data, createdAt: new Date() }),
        },
      });
    };

    prisma.supportTicket.findFirst = async () => ({
      id: 't-1',
      ticketCode: 'CC-SUP-999111',
      userId: 'u-1',
      subject: 'Custom billing inquiry',
      category: 'other',
      customReason: 'GST invoice update',
      timezone: 'Asia/Kolkata',
      expectedResolutionAt: new Date(Date.now() + 3 * 86400 * 1000),
      internalNotes: 'SECRET ADMIN NOTE',
      priority: 'medium',
      status: 'open',
      userUnreadCount: 0,
      adminUnreadCount: 1,
      lastMessageAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      user: { id: 'u-1', name: 'Alex', email: 'alex@example.com', avatarUrl: null },
      assignedAdmin: null,
      messages: [],
      statusHistory: [],
    });

    prisma.supportTicket.update = async ({ data }) => {
      deliveryStatusUpdates.push(data);
      return { id: 't-1', ...data };
    };

    NotificationService.notify = async (payload) => {
      if (payload.userId === 'u-1') {
        capturedEmailPayload = payload;
        return { notification: { emailStatus: 'failed' }, deduplicated: false };
      }
      return { notification: { emailStatus: 'sent' }, deduplicated: false };
    };

    const detail = await SupportService.createTicket('u-1', {
      subject: 'Custom billing inquiry',
      category: 'other',
      customReason: 'GST invoice update',
      timezone: 'Asia/Kolkata',
      message: 'Please update our company GSTIN on invoice.',
    });

    await new Promise((r) => setTimeout(r, 25));

    assert.equal(createdTickets, 1);
    assert.equal(detail.customReason, 'GST invoice update');
    assert.equal(detail.internalNotes, undefined); // stripped from user response
    assert.ok(capturedEmailPayload);
    assert.equal(capturedEmailPayload.eventId, 'support_user_created_t-1');
    assert.ok(deliveryStatusUpdates.some((d) => d.emailDeliveryStatus === 'failed'));
  } finally {
    prisma.user.findUnique = origFindUser;
    prisma.supportTicket.findUnique = origFindTicket;
    prisma.supportTicket.findFirst = origFindFirst;
    prisma.supportTicket.update = origUpdateTicket;
    prisma.$transaction = origTx;
    NotificationService.notify = origNotify;
  }
});

test('SupportService.updateAdminTicket revises ETA, logs audit/history, and emails user', async () => {
  const origFindTicket = prisma.supportTicket.findUnique;
  const origTx = prisma.$transaction;
  const origNotify = NotificationService.notify;

  let notifiedPayloads = [];
  let auditMetadata = null;

  try {
    const initialEta = new Date('2026-12-22T10:00:00.000Z');
    const revisedEta = new Date('2026-12-24T15:30:00.000Z');

    prisma.supportTicket.findUnique = async () => ({
      id: 't-2',
      ticketCode: 'CC-SUP-222333',
      userId: 'u-2',
      assignedAdminId: null,
      subject: 'Assessment timeout',
      category: 'coding_assessment',
      customReason: null,
      timezone: 'UTC',
      expectedResolutionAt: initialEta,
      priority: 'high',
      status: 'open',
      user: { id: 'u-2', name: 'Sam', email: 'sam@example.com' },
    });

    prisma.$transaction = async (fn) => {
      return fn({
        supportTicket: { update: async () => ({ id: 't-2' }) },
        supportTicketStatusHistory: { create: async () => ({ id: 'h-2' }) },
        adminAuditLog: {
          create: async ({ data }) => {
            auditMetadata = data.metadata;
            return { id: 'a-2' };
          },
        },
      });
    };

    NotificationService.notify = async (payload) => {
      notifiedPayloads.push(payload);
      return { notification: null, emailSent: true, pushSent: false };
    };

    const origGetAdminDetail = SupportService.getAdminTicketDetail;
    SupportService.getAdminTicketDetail = async () => ({
      id: 't-2',
      expectedResolutionAt: revisedEta,
      internalNotes: 'Escalated to sandbox team',
    });

    try {
      const updated = await SupportService.updateAdminTicket(
        {
          userId: 'admin-1',
          email: 'yashashyashash1@gmail.com',
          level: 'MAIN_SUPER_ADMIN',
          permissions: [],
        },
        't-2',
        {
          expectedResolutionAt: revisedEta.toISOString(),
          internalNotes: 'Escalated to sandbox team',
        }
      );

      assert.equal(updated.internalNotes, 'Escalated to sandbox team');
      assert.equal(auditMetadata.etaChanged, true);
      assert.equal(notifiedPayloads.length, 1);
      assert.match(notifiedPayloads[0].email.subject, /Estimated Resolution Updated/);
      assert.match(notifiedPayloads[0].email.html, /Dec 24, 2026/);
    } finally {
      SupportService.getAdminTicketDetail = origGetAdminDetail;
    }
  } finally {
    prisma.supportTicket.findUnique = origFindTicket;
    prisma.$transaction = origTx;
    NotificationService.notify = origNotify;
  }
});
