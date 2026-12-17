import { createHash } from 'node:crypto';
import { listingKeys, type ListingKey } from '../common/listing-draft';

type Payload = Record<string, unknown>;
type Review = { fields: ListingKey[]; verifiedAt?: string; verifiedBy?: string; digest?: string };
type Content = Partial<Record<ListingKey, unknown>> & { sourcePayload?: unknown };

function record(value: unknown): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}

function tracked(value: unknown) {
  return listingKeys.filter(key => Array.isArray(value) && value.includes(key));
}

function digest(fields: ListingKey[], content: Content) {
  const values = fields.map(field => {
    const value = content[field];
    return [field, (Array.isArray(value) ? value.join('\n') : String(value ?? '')).trim()];
  });
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export function verificationPending(content: Content) {
  const review = record(record(content.sourcePayload).listingReview);
  const fields = tracked(review.fields);
  return fields.length > 0 && (!review.verifiedBy || !review.verifiedAt || review.digest !== digest(fields, content));
}

// Only accept field names and an explicit review action. Never trust submitted audit data.
export function reviewPayload(input: unknown, content: Content, vendorId?: string, current?: Content) {
  const payload = { ...record(input) };
  const request = record(payload.listingReviewRequest);
  const previous = record(record(current?.sourcePayload).listingReview);
  delete payload.listingReviewRequest;
  delete payload.listingReview;
  const fields = tracked([...tracked(previous.fields), ...tracked(request.fields)]);
  if (fields.length) {
    const hash = digest(fields, content);
    const review: Review = { fields };
    if (vendorId && request.confirm === true && fields.every(key => tracked(request.fields).includes(key))) {
      Object.assign(review, { verifiedAt: new Date().toISOString(), verifiedBy: vendorId, digest: hash });
    } else if (previous.digest === hash && request.reset !== true) {
      Object.assign(review, { verifiedAt: previous.verifiedAt, verifiedBy: previous.verifiedBy, digest: hash });
    }
    payload.listingReview = review;
  }
  return payload;
}

export function clonedReviewPayload(input: unknown) {
  const payload = { ...record(input) };
  const fields = tracked(record(payload.listingReview).fields);
  if (fields.length) payload.listingReview = { fields };
  return payload;
}
