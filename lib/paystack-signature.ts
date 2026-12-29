import { createHmac, timingSafeEqual } from 'node:crypto';

/** Validate a Paystack webhook using the raw request body and the secret key. */
export function verifyPaystackSignature(rawBody: string | Buffer, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac('sha512', secret).update(rawBody).digest('hex');
  if (!/^[a-f0-9]{128}$/i.test(signature)) return false;
  const supplied = Buffer.from(signature, 'hex');
  const calculated = Buffer.from(expected, 'hex');
  return supplied.length === calculated.length && timingSafeEqual(supplied, calculated);
}
