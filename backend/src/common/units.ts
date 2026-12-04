import { Prisma } from '../generated/prisma/client.js';

/** Quantity in a product's unit → tonnes. A bag counts by the weight in the product's name
 * («М400 в мешках 50 кг» → 50 kg each); anything else not sold by weight counts as 0. */
export function tonnesOf(quantity: Prisma.Decimal, unit: string, productName?: string): number {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return quantity.toNumber();
  if (u === 'кг' || u.startsWith('килограмм')) return quantity.div(1000).toNumber();
  const kg = productName?.match(/(\d+(?:[.,]\d+)?)\s*кг/i);
  if (kg) return quantity.mul(Number(kg[1].replace(',', '.'))).div(1000).toNumber();
  return 0;
}

/** A client payment's free-text method → cash or transfer ("Наличные" is cash, the rest bank). */
export function isCashMethod(method: string): boolean {
  return /нал|cash/i.test(method);
}

/** The plant counts everything in tonnes; only сырьё that is counted by piece (the bags
 * themselves) may be in штуки. Returns the stored unit, or null when it isn't allowed. */
export function allowedProductUnit(kind: 'FINISHED' | 'RAW', unit: string): string | null {
  const u = unit.trim().toLowerCase();
  if (u === 'т' || u === 'тн' || u.startsWith('тонн')) return 'тонна';
  if (kind === 'RAW' && (u === 'шт' || u === 'шт.' || u.startsWith('штук') || u.startsWith('мешок') || u.startsWith('мешк'))) return 'штука';
  return null;
}
