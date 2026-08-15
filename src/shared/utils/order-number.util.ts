import { randomBytes } from 'node:crypto';

export function generateOrderNumber(date = new Date()): string {
  const day = date.toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = randomBytes(6).toString('hex').toUpperCase();
  return `ORD-${day}-${suffix}`;
}
