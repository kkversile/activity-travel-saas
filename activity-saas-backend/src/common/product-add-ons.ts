export type ProductAddOn = { id: string; name: string; price: string };
export type PricedAddOn = ProductAddOn & { quantity: number };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const amount = /^\d{1,7}(?:\.\d{1,2})?$/;

export function normalizeProductAddOns(value: unknown): ProductAddOn[] {
  if (!Array.isArray(value) || value.length > 20) throw new Error('Add up to 20 optional extras.');
  const used = new Set<string>();
  return value.map(entry => {
    const id = typeof entry?.id === 'string' ? entry.id.toLowerCase() : '';
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const price = typeof entry?.price === 'string' ? entry.price.trim() : '';
    if (!uuid.test(id) || used.has(id)) throw new Error('Each add-on must have a distinct ID.');
    if (!name || name.length > 80) throw new Error('Enter an add-on name between 1 and 80 characters.');
    if (!amount.test(price) || Number(price) <= 0) throw new Error('Enter a positive add-on price with up to two decimal places.');
    used.add(id);
    return { id, name, price: Number(price).toFixed(2) };
  });
}

export function availableProductAddOns(payload: unknown): ProductAddOn[] {
  if (!payload || typeof payload !== 'object' || !('addOns' in payload)) return [];
  try { return normalizeProductAddOns(payload.addOns); }
  catch { return []; }
}

export function resolveProductAddOns(items: ProductAddOn[], selections: { id: string; quantity: number }[] | null = []): PricedAddOn[] | null {
  const lookup = new Map(items.map(item => [item.id, item]));
  const used = new Set<string>();
  const resolved: PricedAddOn[] = [];
  for (const selection of selections ?? []) {
    const id = selection.id.toLowerCase();
    const item = lookup.get(id);
    if (!item || used.has(id) || !Number.isInteger(selection.quantity) || selection.quantity < 1 || selection.quantity > 25) return null;
    used.add(id);
    resolved.push({ ...item, quantity: selection.quantity });
  }
  return resolved.sort((a, b) => a.id.localeCompare(b.id));
}
