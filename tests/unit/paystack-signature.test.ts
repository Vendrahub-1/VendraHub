import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyPaystackSignature } from '@/lib/paystack-signature';

describe('Paystack webhook signature verification', () => {
  const secret = 'test-secret-only';
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'vh_test_123' } });
  const signature = createHmac('sha512', secret).update(body).digest('hex');
  it('accepts a valid SHA-512 HMAC', () => expect(verifyPaystackSignature(body, signature, secret)).toBe(true));
  it('rejects a modified body', () => expect(verifyPaystackSignature(body + ' ', signature, secret)).toBe(false));
  it('rejects missing, malformed and empty-secret signatures', () => {
    expect(verifyPaystackSignature(body, null, secret)).toBe(false);
    expect(verifyPaystackSignature(body, 'not-a-signature', secret)).toBe(false);
    expect(verifyPaystackSignature(body, signature, '')).toBe(false);
  });
});
