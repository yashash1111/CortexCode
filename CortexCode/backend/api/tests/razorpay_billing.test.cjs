const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} = require(path.resolve(__dirname, '../dist/modules/billing/razorpay.service.js'));

const { SUBSCRIPTION_PLANS } = require(
  path.resolve(__dirname, '../dist/modules/billing/plans.js')
);

test('SUBSCRIPTION_PLANS defines server-controlled INR prices and limits', () => {
  assert.equal(SUBSCRIPTION_PLANS.free.priceInrPaise, 0);
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.priceInrPaise, 49900);
  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.priceInrPaise, 479000);
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.billingPeriodDays, 30);
  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.billingPeriodDays, 365);
  assert.equal(SUBSCRIPTION_PLANS.free.features.advancedModels, false);
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.features.advancedModels, true);
});

test('verifyRazorpayPaymentSignature validates authentic HMAC-SHA256 signatures and rejects tampering', () => {
  const secret = 'test_rzp_secret_12345';
  const orderId = 'order_Test123';
  const paymentId = 'pay_Test456';
  const validSig = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig, keySecret: secret }),
    true
  );

  // Tampered payment ID
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId: 'pay_Tampered', signature: validSig, keySecret: secret }),
    false
  );

  // Invalid signature
  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: '0'.repeat(64), keySecret: secret }),
    false
  );
});

test('verifyRazorpayWebhookSignature validates raw body HMAC-SHA256 and rejects tampered payloads', () => {
  const webhookSecret = 'whsec_test_98765';
  const rawBody = Buffer.from(
    JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } } }),
    'utf8'
  );
  const validSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawBody, validSig, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from('{"event":"tampered"}'), validSig, webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, 'invalid_sig', webhookSecret), false);
});
