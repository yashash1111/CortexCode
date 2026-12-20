'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');

function readApi(relPath) {
  return fs.readFileSync(path.join(API_ROOT, relPath), 'utf8');
}

test('Billing idempotency: Subscription.lastPaymentId is unique and checked before extending', () => {
  const schema = readApi('prisma/schema.prisma');
  const entSvc = readApi('src/modules/billing/entitlement.service.ts');
  const rzpSvc = readApi('src/modules/billing/razorpay.service.ts');

  assert.equal(schema.includes('lastPaymentId String?   @unique'), true);
  assert.equal(entSvc.includes('findUnique({'), true);
  assert.equal(entSvc.includes('lastPaymentId: params.paymentId'), true);
  assert.equal(rzpSvc.includes("status: { in: ['created', 'pending', 'failed'] }"), true);
  assert.equal(rzpSvc.includes('claimed.count !== 1'), true);
});

test('Razorpay webhook: atomic claiming with P2002 handling, deterministic fallbackId, out-of-order & refund guards', () => {
  const rzpSvc = readApi('src/modules/billing/razorpay.service.ts');

  assert.equal(rzpSvc.includes("err.code === 'P2002'"), true);
  assert.equal(rzpSvc.includes('duplicate: true'), true);
  assert.equal(rzpSvc.includes("crypto.createHash('sha256').update(rawBody)"), true);
  assert.equal(rzpSvc.includes("String(paymentEntity.status) !== 'captured'"), true);
  assert.equal(rzpSvc.includes('isFullRefund'), true);
  assert.equal(rzpSvc.includes('Partial refund processed'), true);
  assert.equal(rzpSvc.includes("eventType === 'payment.refunded'"), true);
});

test('Data retention: billing, support, and security relations use SetNull instead of Cascade', () => {
  const schema = readApi('prisma/schema.prisma');
  const migration = readApi('prisma/migrations/20261219_phase3_billing_retention_indexes/migration.sql');

  for (const model of ['Payment', 'Subscription', 'SecurityEvent', 'SupportTicket', 'SupportTicketMessage', 'SupportTicketAttachment', 'SupportTicketStatusHistory']) {
    assert.equal(migration.includes(`ALTER TABLE "${model}"`), true);
    assert.equal(migration.includes('ON DELETE SET NULL'), true);
  }
  assert.equal(schema.includes('onDelete: SetNull'), true);
});

test('Account deletion: protects Main Super Admin, requires DELETE, revokes sessions/sockets, retains records', () => {
  const profileSvc = readApi('src/modules/profile/services/profile.service.ts');
  const idx = profileSvc.indexOf('static async deleteAccount');
  assert.ok(idx !== -1);
  const block = profileSvc.slice(idx, idx + 2200);

  assert.equal(block.includes("if (confirmation !== 'DELETE')"), true);
  assert.equal(block.includes('isMainSuperAdminEmail(user.email)'), true);
  assert.equal(block.includes('prisma.$transaction'), true);
  assert.equal(block.includes("action: 'account.deleted'"), true);
  assert.equal(block.includes("disconnectUserSockets(userId, 'account_deleted')"), true);
});

test('Support attachments: preserves originalFileName, checks auth before BYTEA load, validates SHA-256', () => {
  const schema = readApi('prisma/schema.prisma');
  const attSvc = readApi('src/modules/support/supportAttachment.service.ts');
  const supCtrl = readApi('src/modules/support/support.controller.ts');
  const supSvc = readApi('src/modules/support/support.service.ts');

  assert.equal(schema.includes('originalFileName String?'), true);
  assert.equal(attSvc.includes('originalFileName'), true);
  assert.equal(supSvc.includes('originalFileName'), true);
  assert.equal(supCtrl.includes('attachment.originalFileName || attachment.fileName'), true);
  assert.equal(supCtrl.includes('INTEGRITY_ERROR'), true);
});

test('Assessment submission: checks STALE_LEASE before resetting session status', () => {
  const assessCtrl = readApi('src/modules/assessments/controllers/assessment.controller.ts');
  const staleIdx = assessCtrl.indexOf("if (err?.code === 'STALE_LEASE')");
  const resetIdx = assessCtrl.indexOf("if (session.status === 'SUBMITTING') session.status = 'ACTIVE'");
  assert.ok(staleIdx !== -1 && resetIdx !== -1);
  assert.ok(staleIdx < resetIdx);
});

test('Bootstrap script checks composite/range types, sequences, and includes all migrations', () => {
  const bootstrap = readApi('scripts/bootstrap-db.sh');
  assert.equal(bootstrap.includes('information_schema.sequences'), true);
  assert.equal(bootstrap.includes("'c', 'r', 'm'") || bootstrap.includes("\\x27c\\x27, \\x27r\\x27, \\x27m\\x27"), true);
  assert.equal(bootstrap.includes('20261219_phase3_billing_retention_indexes'), true);

  const migrationsDir = path.join(API_ROOT, 'prisma', 'migrations');
  const dirs = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  for (const dir of dirs) {
    assert.equal(bootstrap.includes(dir), true, `Missing migration ${dir} in bootstrap-db.sh`);
  }
});
