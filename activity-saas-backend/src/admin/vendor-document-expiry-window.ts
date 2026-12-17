import { effectiveVersion } from '../vendor/document-health';

export function vendorDocumentExpiryDeadline(now: Date) {
  return new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
}

export function expiringCoverageAt(
  document: Parameters<typeof effectiveVersion>[0], now: Date, deadline: Date,
) {
  const expiresAt = effectiveVersion(document)?.expiresAt;
  return expiresAt && expiresAt >= now && expiresAt <= deadline ? expiresAt : null;
}
