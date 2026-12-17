import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { SUBSCRIPTION_PLANS } from '../plans';
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../razorpay.service';
import { buildPaymentReceiptPdf } from '../receiptPdf';

test('Plan mapping enforces exact names, prices, and billing periods', () => {
  assert.equal(SUBSCRIPTION_PLANS.free.name, 'Free');
  assert.equal(SUBSCRIPTION_PLANS.free.priceInrPaise, 0);
  assert.equal(SUBSCRIPTION_PLANS.free.billingPeriodDays, 0);

  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.name, 'CortexCode Pro');
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.priceInrPaise, 49900);
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.displayPriceInr, '₹499');
  assert.equal(SUBSCRIPTION_PLANS.pro_monthly.billingPeriodDays, 30);

  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.name, 'CortexCode Pro Plus');
  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.priceInrPaise, 479000);
  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.displayPriceInr, '₹4,790');
  assert.equal(SUBSCRIPTION_PLANS.pro_yearly.billingPeriodDays, 365);
});

test('Razorpay payment signature verification accepts valid HMAC-SHA256 and rejects tampered signatures', () => {
  const secret = 'test_secret_123';
  const orderId = 'order_ABC123';
  const paymentId = 'pay_XYZ789';
  const validSig = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  assert.equal(
    verifyRazorpayPaymentSignature({ orderId, paymentId, signature: validSig, keySecret: secret }),
    true
  );

  // Scenario D: Invalid payment signature
  assert.equal(
    verifyRazorpayPaymentSignature({
      orderId,
      paymentId,
      signature: '0'.repeat(validSig.length),
      keySecret: secret,
    }),
    false
  );
  assert.equal(
    verifyRazorpayPaymentSignature({
      orderId: 'order_TAMPERED',
      paymentId,
      signature: validSig,
      keySecret: secret,
    }),
    false
  );
});

test('Razorpay webhook signature verification validates raw body and rejects invalid signatures', () => {
  const webhookSecret = 'whsec_test_999';
  const rawBody = Buffer.from(
    JSON.stringify({
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_001',
            order_id: 'order_001',
            amount: 479000,
            currency: 'INR',
            status: 'captured',
          },
        },
      },
    }),
    'utf8'
  );
  const validSig = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');

  assert.equal(verifyRazorpayWebhookSignature(rawBody, validSig, webhookSecret), true);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, 'invalid_sig', webhookSecret), false);
  assert.equal(verifyRazorpayWebhookSignature(rawBody, validSig, ''), false);
});

test('PDF payment receipt generator outputs valid PDF 1.4 with verified payment metadata', () => {
  const pdf = buildPaymentReceiptPdf({
    invoiceNumber: 'CC-INV-12345678',
    customerName: 'Yashash R Gowda',
    customerEmail: 'yashash@example.com',
    planName: 'CortexCode Pro Plus',
    billingPeriod: 'Yearly (365 days)',
    amountInrFormatted: 'INR 4,790.00',
    currency: 'INR',
    paymentDate: '17 Dec 2026',
    status: 'captured',
    razorpayOrderId: 'order_TEST123',
    razorpayPaymentId: 'pay_TEST456',
    method: 'UPI',
  });

  const text = pdf.toString('utf8');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('%%EOF'));
  assert.ok(text.includes('CC-INV-12345678'));
  assert.ok(text.includes('CortexCode Pro Plus'));
  assert.ok(text.includes('INR 4,790.00'));
  assert.ok(text.includes('order_TEST123'));
  assert.ok(text.includes('pay_TEST456'));
});
