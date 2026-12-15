import { documentKeyMap, DocumentKey } from './vendor-document.dto';
import { requiredVendorDocumentsForProduct, VendorDocumentProduct } from './vendor-document-requirements';

export const renewableDocumentTypes = new Set([
  'PUBLIC_LIABILITY_INSURANCE', 'TOURISM_REGISTRATION', 'BOAT_LICENSE', 'VEHICLE_PERMIT',
  'ADVENTURE_WATER_SPORTS_LICENSE', 'FSSAI_LICENSE', 'TRADE_LICENSE',
]);

export const documentVersions = {
  orderBy: { versionNumber: 'desc' as const },
  select: { id: true, status: true, expiresAt: true, rejectionReason: true },
};

type Version = { id?: string; status: string; expiresAt: Date | null; rejectionReason?: string | null };
type DocumentHistory = { type: string; versions: Version[] };

export function latestCoverageDecision<T extends Version>(versions: T[]): T | undefined {
  return versions.find(version => version.status === 'VERIFIED' || version.status === 'EXPIRED');
}

// Newest first. A replacement under review does not revoke the previous licence.
// Never search past an explicit expiry or a superseding verification.
export function effectiveVersion<T extends Version>(document: { type: string; versions: T[] }): T | undefined {
  const latest = document.versions[0];
  if (latest?.status === 'VERIFIED') return latest;
  if (!renewableDocumentTypes.has(document.type)) return;
  const previous = latestCoverageDecision(document.versions);
  if (previous?.status === 'VERIFIED' && previous.expiresAt) return previous;
}

export function validCoverage(document: DocumentHistory, now: Date) {
  const version = effectiveVersion(document);
  return Boolean(version && (!version.expiresAt || version.expiresAt >= now));
}

export function documentHealth(
  application: { gstStatus: string | null; supplementalData: unknown },
  products: Array<{ currentRevision: VendorDocumentProduct | null }>,
  documents: DocumentHistory[],
  now = new Date(),
) {
  const extra = (application.supplementalData || {}) as Record<string, unknown>;
  const required = new Set<string>();
  if (application.gstStatus === 'REGISTERED') required.add('GSTIN');
  required.add('PAN');
  if (extra.entityType === 'LLP') {
    for (const type of ['LLP_AGREEMENT', 'LLPIN_CERTIFICATE', 'AUTHORIZATION_LETTER']) required.add(type);
  }
  const licences = new Set(requiredVendorDocumentsForProduct(extra.categories));
  for (const product of products) {
    for (const type of requiredVendorDocumentsForProduct(extra.categories, product.currentRevision)) licences.add(type);
  }
  if (licences.has('TOURISM_REGISTRATION')) required.add('TOURISM_REGISTRATION');
  for (const type of licences) required.add(type);
  required.add('BANK_PROOF');
  const all = new Set([...required, ...documents.map(doc => doc.type)]);
  const keys = Object.keys(documentKeyMap) as DocumentKey[];
  const rows = [...all].map(type => {
    const document = documents.find(row => row.type === type);
    const latest = document?.versions[0];
    const current = document && effectiveVersion(document);
    const expiresAt = current?.expiresAt || null;
    const days = expiresAt ? Math.floor(expiresAt.getTime() / 86400000) - Math.floor(now.getTime() / 86400000) : null;
    let status = latest?.status || 'MISSING';
    if (expiresAt && expiresAt < now) status = 'EXPIRED';
    else if (status === 'VERIFIED' && days !== null && days <= 30) status = 'EXPIRING';
    else if (status === 'VERIFIED' && renewableDocumentTypes.has(type) && !expiresAt) status = 'UNDATED';
    return {
      type, status, required: required.has(type), expiresAt, days, renewable: renewableDocumentTypes.has(type),
      versionId: latest?.id || '',
      uploadKey: keys.find(key => documentKeyMap[key] === type),
      submission: latest?.status, proposedExpiry: latest?.status === 'PENDING' ? latest.expiresAt : null,
      reason: latest?.rejectionReason || null,
    };
  });
  const attention = rows.filter(row => row.required && row.status !== 'VERIFIED').length;
  return { rows, attention, percent: Math.round(100 * (required.size - attention) / required.size) };
}
