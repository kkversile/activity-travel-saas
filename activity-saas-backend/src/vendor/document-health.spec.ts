import { documentHealth, effectiveVersion, validCoverage } from './document-health';

const now = new Date('2026-12-09T00:00:00Z');
const valid = { status: 'VERIFIED', expiresAt: new Date('2026-12-29T23:59:59.999Z') };
const expired = { status: 'VERIFIED', expiresAt: new Date('2026-10-31T23:59:59.999Z') };
const pending = { status: 'PENDING', expiresAt: new Date('2027-12-29T23:59:59.999Z') };
const insurance = 'PUBLIC_LIABILITY_INSURANCE';

describe('Approved profile document health', () => {
  it('counts applicable documents across the complete catalogue, including an expiring and a missing licence', () => {
    const application = { gstStatus: 'REGISTERED', supplementalData: { categories: 'Day tours' } };
    const products = [...Array(100).fill({ currentRevision: null }), { currentRevision: { category: 'Adventure' } }];
    const documents = ['PAN', 'BANK_PROOF', 'GSTIN', 'TOURISM_REGISTRATION', insurance].map(type => ({
      type, versions: [{ status: 'VERIFIED', expiresAt: type === insurance ? valid.expiresAt : new Date('2027-04-01') }],
    }));
    const health = documentHealth(application, products, documents, now);
    expect(health).toMatchObject({ attention: 2, percent: 67 });
    expect(health.rows).toHaveLength(6);
    expect(health.rows).toContainEqual(expect.objectContaining({ type: insurance, status: 'EXPIRING', days: 20 }));
    expect(health.rows).toContainEqual(expect.objectContaining({ type: 'ADVENTURE_WATER_SPORTS_LICENSE', status: 'MISSING' }));
  });

  it('requires LLP evidence and excludes inapplicable GST', () => {
    const health = documentHealth({ gstStatus: 'NOT_REGISTERED', supplementalData: { entityType: 'LLP' } }, [], [], now);
    expect(health.rows.map(row => row.type)).toEqual(['PAN', 'LLP_AGREEMENT', 'LLPIN_CERTIFICATE', 'AUTHORIZATION_LETTER', insurance, 'BANK_PROOF']);
  });

  it.each(['PENDING', 'REJECTED'])('retains verified coverage during a %s replacement until expiry', status => {
    const document = { type: insurance, versions: [{ ...pending, status }, valid] };
    expect(validCoverage(document, valid.expiresAt)).toBe(true);
    expect(validCoverage(document, new Date('2026-12-30'))).toBe(false);
    expect(effectiveVersion({ ...document, type: 'PAN' })).toBeUndefined();
  });

  it('never resurrects a superseded or explicitly expired version', () => {
    expect(validCoverage({ type: insurance, versions: [pending, expired, valid] }, now)).toBe(false);
    expect(validCoverage({ type: insurance, versions: [{ ...pending, status: 'EXPIRED' }, valid] }, now)).toBe(false);
  });
});
