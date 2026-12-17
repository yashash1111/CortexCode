const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { EmailDispatcherService } = require('../dist/modules/notifications/services/emailDispatcher.service');
const {
  renderBrandedEmail,
  buildWelcomeEmail,
  buildBillingEmail,
} = require('../dist/modules/notifications/services/emailTemplates');

test('verifyResendWebhookSignature validates valid Svix HMAC-SHA256 signatures and rejects invalid ones', () => {
  const rawSecret = crypto.randomBytes(32);
  const whsec = `whsec_${rawSecret.toString('base64')}`;
  const svixId = 'msg_123456';
  const svixTimestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ type: 'email.delivered', data: { email_id: 'em_1' } });

  const signedContent = `${svixId}.${svixTimestamp}.${body}`;
  const sig = crypto.createHmac('sha256', rawSecret).update(signedContent).digest('base64');

  assert.equal(
    EmailDispatcherService.verifyResendWebhookSignature(
      body,
      { svixId, svixTimestamp, svixSignature: `v1,${sig}` },
      whsec
    ),
    true
  );

  assert.equal(
    EmailDispatcherService.verifyResendWebhookSignature(
      body,
      { svixId, svixTimestamp, svixSignature: 'v1,invalid_signature' },
      whsec
    ),
    false
  );

  const staleTs = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal(
    EmailDispatcherService.verifyResendWebhookSignature(
      body,
      { svixId, svixTimestamp: staleTs, svixSignature: `v1,${sig}` },
      whsec
    ),
    false
  );
});

test('Branded email templates produce HTML, plain-text, and unsubscribe links', () => {
  const welcome = buildWelcomeEmail('Yashash');
  assert.match(welcome.subject, /CortexCode/);
  assert.match(welcome.html, /CortexCode/);
  assert.match(welcome.html, /Manage notification preferences/);
  assert.match(welcome.text, /Manage notification preferences:/);

  const billing = buildBillingEmail({
    name: 'Dino',
    subject: 'Payment Confirmed',
    title: 'Pro Activated',
    message: 'Your subscription is active.',
    details: [{ label: 'Plan', value: 'Pro Plus' }],
  });
  assert.match(billing.html, /Pro Plus/);
  assert.match(billing.text, /Plan: Pro Plus/);
});
