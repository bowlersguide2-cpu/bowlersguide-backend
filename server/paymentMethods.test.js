import assert from 'node:assert/strict';
import test from 'node:test';
import Order from './models/Order.js';
import { normalizePaymentMethod, PAYMENT_METHOD_VALUES } from './paymentMethods.js';

test('normalizes E-Transfer and Apple Pay for order storage', () => {
  assert.equal(normalizePaymentMethod('etransfer'), 'etransfer');
  assert.equal(normalizePaymentMethod(' ApplePay '), 'applepay');
  assert.equal(normalizePaymentMethod('unknown'), 'manual');
});

test('order schema accepts the available payment methods', () => {
  assert.deepEqual(Order.schema.path('paymentMethod').enumValues, PAYMENT_METHOD_VALUES);
});
