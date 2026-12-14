import { locationToken } from './product-entry-contract';

export function indexActivityLabels<T extends { code: string; name: string }>(items: T[]) {
  const byCode = new Map(items.map(item => [locationToken(item.code), item]));
  const byName = new Map<string, T | null>();
  for (const item of items) {
    const key = locationToken(item.name);
    byName.set(key, byName.has(key) ? null : item);
  }
  return (value: unknown) => {
    const key = locationToken(value);
    return byCode.get(key) ?? byName.get(key) ?? null;
  };
}
