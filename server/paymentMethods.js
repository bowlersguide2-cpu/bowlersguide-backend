export const PAYMENT_METHOD_VALUES = [
  'manual',
  'card',
  'paypal',
  'cashapp',
  'chime',
  'zelle',
  'etransfer',
  'applepay',
];

export function normalizePaymentMethod(value) {
  const method = String(value || 'manual').toLowerCase().trim();
  return PAYMENT_METHOD_VALUES.includes(method) ? method : 'manual';
}
