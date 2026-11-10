import { Prisma } from '../generated/prisma/client.js';

/** Quantity in a product's unit → tonnes; 0 for products not sold by weight (bags, pieces). */
export function tonnesOf(quantity: Prisma.Decimal, unit: string): number {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return quantity.toNumber();
  if (u === 'кг' || u.startsWith('килограмм')) return quantity.div(1000).toNumber();
  return 0;
}

/** A client payment's free-text method → cash or transfer ("Наличные" is cash, the rest bank). */
export function isCashMethod(method: string): boolean {
  return /нал|cash/i.test(method);
}
