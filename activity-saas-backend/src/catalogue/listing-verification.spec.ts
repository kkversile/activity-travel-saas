import { clonedReviewPayload, reviewPayload, verificationPending } from './listing-verification';
import { visitorCorrections } from '../common/visitor-rates';

describe('AI verification for the current draft', () => {
  const content = { description: 'A guided walk', highlights: ['River', 'Trail', 'Bridge'] };
  const fields = ['description', 'highlights'];
  const request = { listingReviewRequest: { fields, confirm: true } };
  const saved = { ...content, sourcePayload: reviewPayload(request, content, 'vendor-42') };
  it('records the authenticated vendor and rejects modified fields and cloned approvals', () => {
    expect(saved.sourcePayload.listingReview).toMatchObject({ verifiedBy: 'vendor-42', fields });
    expect(verificationPending(saved)).toBe(false);
    expect(verificationPending({ ...saved, highlights: ['Changed'] })).toBe(true);
    expect(verificationPending({ ...saved, sourcePayload: clonedReviewPayload(saved.sourcePayload) })).toBe(true);
    expect(verificationPending({ ...content, sourcePayload: reviewPayload({}, content, 'vendor-42', saved) })).toBe(false);
  });
  it('ignores client stamps, omitted fields and admin confirmations', () => {
    const current = { ...content, sourcePayload: reviewPayload(request, content) };
    expect(verificationPending(current)).toBe(true);
    const forged = { listingReview: saved.sourcePayload.listingReview, listingReviewRequest: { fields: ['description'], confirm: true } };
    expect(verificationPending({ ...content, sourcePayload: reviewPayload(forged, content, 'vendor-42', current) })).toBe(true);
    expect(verificationPending({ ...content, sourcePayload: reviewPayload({}, content, undefined, current) })).toBe(true);
    expect(verificationPending(content)).toBe(false);
  });
  it('identifies every wrong visitor ticket and distinguishes net from MRP', () => {
    const row = { travellerType: 'CHILD', indian: '600', foreign: '', saarc: '650', categoryMrp: { indian: '800', foreign: '950', saarc: '625' } };
    expect(visitorCorrections([row], [{ travellerType: 'CHILD', amount: 600 }], { CHILD: '800' })).toEqual([
      expect.objectContaining({ ticket: 'CHILD', band: 'foreign', field: 'amount' }),
      expect.objectContaining({ ticket: 'CHILD', band: 'saarc', field: 'mrp' }),
    ]);
  });
});
