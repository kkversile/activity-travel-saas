export type SavedPickupDetails = {
  address?: string;
  postalCode?: string;
  landmark?: string;
  phone?: string;
};

const text = (value: unknown) => typeof value === 'string' ? value.trim() || undefined : undefined;

export function savedPickupDetails(snapshot: unknown): SavedPickupDetails | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const value = snapshot as Record<string, unknown>;
  const supplied = 'supplied' in value ? value.supplied : value;
  if (typeof supplied === 'string') return text(supplied) ? { address: supplied.trim() } : null;
  if (!supplied || typeof supplied !== 'object') return null;

  const pickup = supplied as Record<string, unknown>;
  const details = {
    address: text(pickup.address) ?? text(pickup.location),
    postalCode: text(pickup.postalCode),
    landmark: text(pickup.landmark),
    phone: text(pickup.phone),
  };
  return Object.values(details).some(Boolean) ? details : null;
}

export type GuestListLocation = {
  kind: 'pickup' | 'venue';
  address?: string;
  postalCode?: string;
};

export function guestListLocation(snapshot: unknown, pickup: SavedPickupDetails | null): GuestListLocation {
  if (pickup) return { kind: 'pickup', address: pickup.address, postalCode: pickup.postalCode };

  const configured = (snapshot as { configured?: { pickupIncluded?: boolean; logistics?: { venue?: unknown } } } | null)?.configured;
  if (configured?.pickupIncluded) return { kind: 'pickup' };
  const venue = text(configured?.logistics?.venue);
  const original = snapshot as { label?: unknown; name?: unknown } | null;
  return { kind: 'venue', address: venue ?? text(original?.label) ?? text(original?.name) };
}
