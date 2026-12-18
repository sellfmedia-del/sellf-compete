import { createHmac, timingSafeEqual } from 'node:crypto';

function digest(userId: string, plan: string, issuedAt: number, secret: string) {
  return createHmac('sha256', secret).update(`sellfcompete-checkout:${userId}:${plan}:${issuedAt}`).digest('hex');
}

export function checkoutAuthorization(userId: string, plan: string, secret: string, now = Date.now()) {
  const issuedAt = Math.floor(now / 1000);
  return { app: 'sellfcompete', userId, issuedAt, proof: digest(userId, plan, issuedAt, secret) };
}

export function verifiesCheckout(custom: Record<string, unknown>, plan: string, occurredAt: string, secret: string) {
  const { userId, issuedAt, proof } = custom;
  if (typeof userId !== 'string' || typeof issuedAt !== 'number' || !Number.isInteger(issuedAt) || typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof)) return false;
  const age = Date.parse(occurredAt) / 1000 - issuedAt;
  if (!Number.isFinite(age) || age < -300 || age > 2 * 60 * 60) return false;
  return timingSafeEqual(Buffer.from(proof, 'hex'), Buffer.from(digest(userId, plan, issuedAt, secret), 'hex'));
}
