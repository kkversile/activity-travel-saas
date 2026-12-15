import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import AdminApprovals from './AdminApprovals';

if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () { this.open = true; };
if (!HTMLDialogElement.prototype.close) HTMLDialogElement.prototype.close = function () { this.open = false; };

const product = { id: 'revision-8', type: 'PRODUCT', title: 'Munnar Sunrise Walk', ownerName: 'Munnar Adventures', updatedAt: '2026-11-01T00:00:00Z' };
const other = { ...product, id: 'revision-3', title: 'Goa Kayak Tour' };
const reviewPath = '/admin/work-queue/product/' + product.id;
const checklist = ['CONTENT', 'IMAGES', 'INCLUSIONS_AND_PRICE', 'RATE_PARITY', 'VENUE_AND_TRANSFERS', 'CANCELLATION_AND_SAFETY', 'ACTIVITY_LICENCE'];
const listing = { productName: product.title, description: 'A guided walk.', highlights: [], addOns: [], variants: [] };
const detail = {
  vendorName: product.ownerName,
  currency: 'INR', licences: [], vendorSite: null,
  checklist: checklist.map(key => ({ key, label: key })),
  revision: { ...listing, shortDescription: 'Meet at the eastern gate' },
  previous: { ...listing, shortDescription: 'Meet at the western gate' },
};

function mockRequests(loadReview = async () => detail) {
  let decided = false;
  return vi.spyOn(api, 'request').mockImplementation(async (path: string, options?: RequestInit) => {
    if (path === '/admin/work-queue') return (decided ? [other] : [product, other]) as never;
    if (path === '/admin/work-queue/staff' || path === '/admin/special-terms') return [] as never;
    if (path === reviewPath) return await loadReview() as never;
    if (path === reviewPath + '/decision' && options?.method === 'POST') {
      decided = true;
      return {} as never;
    }
    throw new Error('Unexpected request: ' + path);
  });
}

async function openReview() {
  const row = await screen.findByRole('row', { name: new RegExp(product.title) });
  fireEvent.click(within(row).getByRole('button', { name: /^Review/ }));
  return screen.findByRole('dialog', { name: product.title });
}

const originalUrl = window.location.href;
beforeEach(() => { window.history.replaceState(null, '', '/admin/approvals?view=all'); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, '', originalUrl); });

describe('Admin work queue', () => {
  it('opens the linked wallet request with its payment evidence and prevents self-approval', async () => {
    const row = {
      id: 'wallet-1', publicCode: 'APR-001', type: 'AGENT_WALLET_CREDIT', status: 'PENDING',
      title: 'Manual wallet credit · Coast Travel', ownerName: 'Coast Travel', requesterName: 'Anil Shah',
      amount: 1250, currency: 'INR', paymentMethod: 'NEFT', reference: 'UTR-123',
      requestReason: 'Payment received', canDecide: false, updatedAt: '2026-12-01T00:00:00Z',
    };
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return [{ ...row, id: 'wallet-other', title: 'Manual wallet credit · Another agency' }, row] as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    window.history.replaceState(null, '', '/admin/approvals?type=AGENT_WALLET_CREDIT&workItemId=wallet-1');
    render(<AdminApprovals currentUserId="maker" onNavigate={vi.fn()} />);
    const review = await screen.findByRole('dialog', { name: row.title });
    expect(review.tagName).toBe('DIALOG');
    expect(review).toHaveTextContent('APR-001');
    expect(review).toHaveTextContent('₹1,250.00');
    expect(review).toHaveTextContent('From Anil Shah');
    expect(review).toHaveTextContent('Payment received');
    expect(within(review).getByText('NEFT')).toBeVisible();
    expect(within(review).getByText('UTR-123')).toBeVisible();
    expect(within(review).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(within(review).getByRole('button', { name: 'Reject' })).toBeDisabled();
  });

  it('links credit review evidence to the exact approved statement in a separate tab', async () => {
    const row = { id: 'credit-1', type: 'AGENT_COMMERCIAL', title: 'Credit limit for Coast Travel', updatedAt: '2026-12-01T00:00:00Z' };
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return [row] as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path.endsWith('/credit-1/review')) return {
        changes: [{ field: 'creditLimit', current: '200000', proposed: '500000' }], gmv: [],
        creditOutstanding: '38400', creditAging: {
          overdue: '0', oldestDaysOverdue: null, undatedBalance: '38400', statementDate: '2026-12-01', paid: 1, paidOnTime: 1,
        }, creditStatementEvidence: {
          agencyId: 'agency-1', id: 'statement-1', reference: 'DEC-CREDIT-01', matchesOutstanding: false,
        },
      } as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId="checker" onNavigate={vi.fn()} />);
    const item = await screen.findByRole('row', { name: /Credit limit for Coast Travel/ });
    fireEvent.click(within(item).getByRole('button', { name: /^Review/ }));
    const evidence = await screen.findByRole('link', { name: 'Open credit statement DEC-CREDIT-01' });
    expect(evidence).toHaveAttribute('href', '/admin/settlements?tab=wallets&creditAgency=agency-1&creditStatement=statement-1');
    expect(evidence).toHaveAttribute('target', '_blank');
    expect(screen.getByText('Current balance differs from the approved statement.')).toBeVisible();
  });

  it('opens the exact pending review from a staff alert link', async () => {
    const request = mockRequests();
    render(<AdminApprovals currentUserId="current" onNavigate={vi.fn()} />);
    await screen.findByText(product.title);
    window.history.pushState(null, '', '/admin/approvals?type=PRODUCT&workItemId=' + product.id);
    fireEvent(window, new PopStateEvent('popstate'));
    expect(await screen.findByRole('dialog', { name: product.title })).toBeVisible();
    expect(request).toHaveBeenCalledWith(reviewPath);
    expect(window.location.search).toBe('?type=PRODUCT');
  });

  it('opens Mine from the sidebar and restores typed and overdue views from links', async () => {
    window.history.replaceState(null, '', '/admin/approvals');
    const queueRows = [
      { ...product, canClaim: true, sla: 'OVERDUE', productReviewKind: 'NEW_PRODUCT' },
      { ...other, canClaim: false, assigneeId: 'another-reviewer', sla: 'ON_TRACK', productReviewKind: 'PRODUCT_EDIT' },
      { id: 'refund-other', type: 'REFUND', title: 'Overdue refund', canClaim: false, sla: 'OVERDUE', updatedAt: product.updatedAt },
    ];
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return queueRows as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId="current" onNavigate={vi.fn()} />);
    const filters = within(screen.getByRole('group', { name: 'Filter work queue' }));
    expect(filters.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText(product.title)).toBeVisible();
    expect(screen.queryByText(other.title)).not.toBeInTheDocument();

    function follow(query: string) {
      window.history.pushState(null, '', '/admin/approvals' + query);
      fireEvent(window, new PopStateEvent('popstate'));
    }
    follow('?type=PRODUCT&view=overdue');
    expect(filters.getByRole('button', { name: 'Overdue' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Product QC only')).toBeVisible();
    expect(screen.queryByText('Overdue refund')).not.toBeInTheDocument();
    fireEvent.click(filters.getByRole('button', { name: 'Overdue' }));
    expect(window.location.search).toBe('?view=overdue');
    expect(screen.getByText('Overdue refund')).toBeVisible();

    follow('?type=PRODUCT_EDIT');
    expect(filters.getByRole('button', { name: 'Product edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(other.title)).toBeVisible();
    expect(screen.queryByText(product.title)).not.toBeInTheDocument();

    fireEvent.click(filters.getByRole('button', { name: 'All' }));
    expect(window.location.search).toBe('?view=all');
    expect(screen.getByText(product.title)).toBeVisible();
    expect(screen.getByText(other.title)).toBeVisible();
    fireEvent.click(filters.getByRole('button', { name: 'Mine' }));
    expect(window.location.search).toBe('');
    expect(screen.queryByText(other.title)).not.toBeInTheDocument();
  });

  it('includes all visible reviews in the Super Admin Mine view', async () => {
    window.history.replaceState(null, '', '/admin/approvals');
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return [{ ...other, assigneeId: 'another-reviewer' }] as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    render(<AdminApprovals canManageStaff currentUserId="super-admin" onNavigate={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText(other.title)).toBeVisible();
  });

  const coupon = {
    code: 'NEWYEAR250', name: 'New Year offer', publicCode: 'CPN-0012', queueCode: 'APR-0135', requesterName: 'Neha Kapoor',
    createdAt: '2026-12-14T00:00:00Z', status: 'PENDING_APPROVAL', discountType: 'FIXED', discountValue: '250',
    discountCap: null, minimumOrder: '1500', budgetAmount: '50000', maxRedemptions: 200, firstBookingOnly: false,
    startsAt: '2026-12-19T18:30:00Z', endsAt: '2027-01-05T18:29:59.999Z',
    usage: { bookings: 0, budgetUsed: '0', verifiedSpend: '0', budgetRemaining: '50000', redemptionsWithoutAmount: 0 },
  };

  it('opens a coupon review link even when the coupon is outside the loaded queue', async () => {
    const before = window.location.href;
    window.history.replaceState(null, '', '/admin/approvals?type=PLATFORM_COUPON&couponReview=coupon-12');
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/platform-coupon/coupon-12/review') return { ...coupon, canDecide: false, approvalBlocker: null } as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    try {
      render(<AdminApprovals onNavigate={vi.fn()} />);
      const review = within(await screen.findByRole('dialog', { name: 'Review coupon' }));
      expect(await review.findByText('NEWYEAR250 · New Year offer')).toBeVisible();
      expect(review.getByText('Voya', { exact: true })).toBeVisible();
      expect(review.getByText('₹250 off · orders from ₹1,500')).toBeVisible();
      expect(review.getByText('0 / 200 uses')).toBeVisible();
      expect(review.queryByRole('button', { name: 'Approve coupon' })).not.toBeInTheDocument();
      fireEvent.click(review.getByRole('button', { name: 'Close review' }));
      expect(screen.queryByRole('dialog', { name: 'Review coupon' })).not.toBeInTheDocument();
      expect(new URLSearchParams(window.location.search).get('couponReview')).toBeNull();
    } finally { window.history.replaceState(null, '', before); }
  });

  it.each(['approve', 'reject'])('can %s a coupon from the dedicated drawer', async decision => {
    const decisionPath = '/admin/work-queue/PLATFORM_COUPON/coupon-12/decision';
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return [{
        id: 'coupon-12', type: 'PLATFORM_COUPON', title: coupon.name, status: 'PENDING', updatedAt: coupon.createdAt,
      }] as never;
      if (path === '/admin/work-queue/platform-coupon/coupon-12/review') return {
        ...coupon, canDecide: true, approvalBlocker: decision === 'reject' ? 'This coupon has reached its budget.' : null,
      } as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return {} as never;
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review New Year offer' }));
    const review = within(await screen.findByRole('dialog', { name: 'Review coupon' }));
    const approve = await review.findByRole('button', { name: 'Approve coupon' });
    const reject = review.getByRole('button', { name: 'Reject' });
    expect(reject).toBeDisabled();
    if (decision === 'reject') {
      expect(approve).toBeDisabled();
      fireEvent.change(review.getByRole('textbox', { name: 'Comment (required to reject)' }), {
        target: { value: 'The budget is exhausted.' },
      });
    }
    fireEvent.click(decision === 'approve' ? approve : reject);
    expect(await screen.findByText(decision === 'approve' ? 'Coupon approved.' : 'Coupon rejected.')).toBeVisible();
    expect(request).toHaveBeenCalledWith(decisionPath, {
      method: 'POST', body: JSON.stringify({ decision, reason: decision === 'reject' ? 'The budget is exhausted.' : undefined }),
    });
  });

  it('shows approval alone when the demo coupon creator can approve', async () => {
    const before = window.location.href;
    window.history.replaceState(null, '', '/admin/approvals?type=PLATFORM_COUPON&couponReview=demo-coupon');
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/platform-coupon/demo-coupon/review') return {
        ...coupon, code: 'DEMOQA10', canDecide: true, demoSelfApproval: true, approvalBlocker: null,
      } as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    try {
      render(<AdminApprovals onNavigate={vi.fn()} />);
      const review = within(await screen.findByRole('dialog', { name: 'Review coupon' }));
      const approve = await review.findByRole('button', { name: 'Approve coupon' });
      expect(review.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
      fireEvent.click(approve);
      expect(await screen.findByText('Coupon approved.')).toBeVisible();
      expect(request).toHaveBeenCalledWith('/admin/work-queue/PLATFORM_COUPON/demo-coupon/decision', {
        method: 'POST', body: JSON.stringify({ decision: 'approve' }),
      });
    } finally { window.history.replaceState(null, '', before); }
  });

  it.each(['approve', 'reject'])('can %s a vendor commercial change from its review drawer', async decision => {
    const row = {
      id: 'vendor-change', title: 'Vendor commercial change', publicCode: 'APR-0139', type: 'VENDOR_COMMERCIAL',
      ownerName: 'Sea Breeze Water Sports', requesterName: 'Rohit Desai', updatedAt: '2026-12-14T00:00:00Z',
    };
    const decisionPath = '/admin/work-queue/VENDOR_COMMERCIAL/vendor-change/decision';
    let decided = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/admin/work-queue') return (decided ? [] : [row]) as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue/vendor-commercial/vendor-change/review') return {
        current: { model: 'COMMISSIONABLE', commissionPercent: '15' },
        proposed: { model: 'COMMISSIONABLE', commissionPercent: '12' },
        period: { from: '2026-09-15T00:00:00Z', to: '2026-12-14T00:00:00Z' },
        gmv: [{ currency: 'INR', amount: '1240000', bookings: 20 }],
        canViewImpact: true, impact: [{ currency: 'INR', amount: '-37200', supplierBasis: '1240000', bookings: 20 }],
        reason: 'Matching updated agreement', canDecide: true, superOnly: false,
      } as never;
      if (path === decisionPath) { decided = true; return {} as never; }
      return [] as never;
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Vendor commercial change' }));
    const review = within(await screen.findByRole('dialog', { name: 'Vendor commercial change' }));
    expect(await review.findByText('₹12,40,000')).toBeVisible();
    expect(review.getByText('-₹37,200')).toBeVisible();
    expect(review.getByText('Matching updated agreement')).toBeVisible();
    if (decision === 'reject') {
      expect(review.getByRole('button', { name: 'Reject' })).toBeDisabled();
      fireEvent.change(review.getByRole('textbox', { name: 'Review notes (required to reject)' }), {
        target: { value: 'Check the agreement dates.' },
      });
    }
    fireEvent.click(review.getByRole('button', { name: decision === 'approve' ? 'Approve' : 'Reject' }));
    expect(await screen.findByText(`Vendor commercial change ${decision === 'approve' ? 'approved' : 'rejected'}.`)).toBeVisible();
    expect(request).toHaveBeenCalledWith(decisionPath, {
      method: 'POST', body: JSON.stringify({ decision, reason: decision === 'reject' ? 'Check the agreement dates.' : undefined }),
    });
  });

  it('reviews a pricing rule in a drawer with its submitter and effective time', async () => {
    const row = {
      id: 'price-v2', title: 'Seasonal Voya margin', type: 'PRICING_RULE', status: 'PENDING',
      publicCode: 'APR-0148', requesterName: 'Neha Kapoor', canDecide: true, updatedAt: '2026-12-14T00:00:00Z',
      details: { Version: '2', Starts: '2 Jan 2027, 10:00 am IST', 'Proposal reason': 'Cover the seasonal operating cost.' },
    };
    const decisionPath = '/admin/work-queue/PRICING_RULE/price-v2/decision';
    let pending = true;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') return (pending ? [row] : []) as never;
      if (path === decisionPath) { pending = false; return { decided: true } as never; }
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const open = await screen.findByRole('button', { name: 'Review Seasonal Voya margin' });
    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: row.title });
    expect(dialog.tagName).toBe('DIALOG');
    const drawer = within(dialog);
    expect(drawer.getByText(/APR-0148.*From Neha Kapoor/)).toBeVisible();
    expect(drawer.getByText(row.details.Starts)).toBeVisible();
    expect(drawer.getByText(row.details['Proposal reason'])).toBeVisible();
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog', { name: row.title })).not.toBeInTheDocument();
    fireEvent.click(open);
    fireEvent.change(screen.getByLabelText('Review notes (required to reject)'), { target: { value: 'Checked the contract.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Pricing rule approved.')).toBeVisible();
    expect(request).toHaveBeenCalledWith(decisionPath, {
      method: 'POST', body: JSON.stringify({ decision: 'approve', reason: 'Checked the contract.' }),
    });
  });

  it('opens the exact selection-weight proposal and requires a note to reject it', async () => {
    const row = {
      id: 'selection-proposal', title: 'Selection weights · Global default', type: 'SELECTION_RULE',
      status: 'PENDING', requesterName: 'Neha Kapoor', canDecide: true, updatedAt: '2026-12-14T00:00:00Z',
      details: { 'Approved scoring': 'Our net margin 40%', 'Proposed scoring': 'Lowest net cost to Voya 40%' },
    };
    const path = '/admin/work-queue/SELECTION_RULE/selection-proposal/decision';
    const request = vi.spyOn(api, 'request').mockImplementation(async url => (
      url === '/admin/work-queue' ? [row] : url === path ? { decided: true } : { items: [], unread: 0 }
    ) as never);
    window.history.replaceState(null, '', '/admin/approvals?type=SELECTION_RULE&workItemId=selection-proposal');
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const drawer = within(await screen.findByRole('dialog', { name: row.title }));
    expect(drawer.getByText(/From Neha Kapoor/)).toBeVisible();
    expect(drawer.getByText('Our net margin 40%')).toBeVisible();
    expect(drawer.getByText('Lowest net cost to Voya 40%')).toBeVisible();
    const reject = drawer.getByRole('button', { name: 'Reject' });
    expect(reject).toBeDisabled();
    fireEvent.change(drawer.getByLabelText('Review notes (required to reject)'), { target: { value: 'Acceptance data is incomplete.' } });
    fireEvent.click(reject);
    expect(await screen.findByText('Selection weights rejected.')).toBeVisible();
    expect(request).toHaveBeenCalledWith(path, { method: 'POST', body: JSON.stringify({ decision: 'reject', reason: 'Acceptance data is incomplete.' }) });
  });

  it('reviews a suggested link to an existing master and sends the version being reviewed', async () => {
    const row = {
      id: 'matching-suggestion', title: 'Sunset Kayak Trip → Dona Paula Sunset Kayaking', type: 'PRODUCT_MATCH', status: 'PENDING',
      updatedAt: '2026-12-14T00:00:00Z', canDecide: true,
      details: { 'Possible master': 'Dona Paula Sunset Kayaking', Similarity: '98%' },
      matchReview: { existingMasterName: 'Dona Paula Sunset Kayaking', version: 'a'.repeat(64) },
    };
    const path = '/admin/work-queue/PRODUCT_MATCH/matching-suggestion/decision';
    const request = vi.spyOn(api, 'request').mockImplementation(async url => (
      url === '/admin/work-queue' ? [row] : url === path ? { decided: true } : { items: [], unread: 0 }
    ) as never);
    render(<AdminApprovals onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review ' + row.title }));
    const dialog = await screen.findByRole('dialog', { name: row.title });
    expect(dialog.tagName).toBe('DIALOG');
    const drawer = within(dialog);
    expect(drawer.getByText('Dona Paula Sunset Kayaking')).toBeVisible();
    expect(drawer.queryByRole('button', { name: 'Create master' })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: 'Link to master' }));
    expect(await screen.findByText('Linked to Dona Paula Sunset Kayaking.')).toBeVisible();
    expect(request).toHaveBeenCalledWith(path, {
      method: 'POST', body: JSON.stringify({ decision: 'approve', matchVersion: row.matchReview.version }),
    });
  });

  it('flags a commission boost to the assigned Supply manager and opens the same notice from their alert', async () => {
    const row = { id: 'boost-version', type: 'COMMISSION_BOOST', title: 'Shared kayak', status: 'FYI',
      updatedAt: '2026-12-11T00:00:00Z', assigneeId: 'original', assigneeName: 'Revenue reviewer',
      commissionBoost: { agreement: 10, offered: 15, from: '2026-12-24', to: '2027-01-01', weekdays: ['SAT', 'SUN'],
        status: 'Scheduled', ratePlanName: 'Adult', recipient: { id: 'supply-manager', fullName: 'Priya Nair' } } };
    let flagged = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path: string) => {
      if (path === '/admin/work-queue' || path === '/admin/work-queue?type=COMMISSION_BOOST') {
        return [flagged ? { ...row, handoffSent: true, assigneeId: 'supply-manager', assigneeName: 'Priya Nair' } : row] as never;
      }
      if (path === '/admin/work-queue/staff') return [] as never;
      if (path === '/admin/work-queue/commission-boost/boost-version/history') return {
        period: { from: '2025-12-25', to: '2026-01-02' }, bookingCount: 5,
        estimate: { pricedBookings: 4, totals: [{ currency: 'INR', amount: '250.00' }] },
      } as never;
      if (path === '/admin/work-queue/alerts') return { unread: 1, items: [
        { id: 'handoff-alert', workType: 'COMMISSION_BOOST_HANDOFF', referenceId: row.id,
          title: 'Commission boost flagged · Shared kayak', createdAt: '2026-12-12T10:00:00Z', workingMinutes: 0 },
      ] } as never;
      if (path === '/admin/work-queue/commission-boost/boost-version/flag') {
        flagged = true;
        return { managerName: 'Priya Nair' } as never;
      }
      throw new Error('Unexpected request: ' + path);
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Shared kayak' }));
    const review = within(await screen.findByRole('dialog'));
    expect(review.getByText('10% agreement')).toBeVisible();
    expect(review.getByText('15% offered')).toBeVisible();
    expect(review.getByText('Sat, Sun')).toBeVisible();
    expect(await review.findByText('+₹250.00')).toBeVisible();
    expect(review.getByText('4 of 5 bookings priced using the current terms')).toBeVisible();
    expect(review.getByText('25 Dec 2025 – 2 Jan 2026 · 52 weeks earlier')).toBeVisible();
    fireEvent.click(review.getByRole('button', { name: 'Flag to supply manager' }));
    expect(await review.findByText('Flagged to Priya Nair.')).toBeVisible();
    expect(review.getByRole('button', { name: 'Flag to supply manager' })).toBeDisabled();
    expect(review.getByRole('button', { name: 'Acknowledge' })).toBeEnabled();
    expect(request).toHaveBeenCalledWith('/admin/work-queue/commission-boost/boost-version/flag', {
      method: 'POST', body: JSON.stringify({ expectedManagerId: 'supply-manager', expectedAssigneeId: 'original' }),
    });
    fireEvent.click(review.getByRole('button', { name: 'Close review' }));
    screen.getByText(/Staff alerts/).closest('details')!.open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Open notice' }));
    const handedOffReview = within(await screen.findByRole('dialog'));
    expect(handedOffReview.getByText('Flagged to Priya Nair.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/work-queue?type=COMMISSION_BOOST');
  });

  it('opens the refund evidence drawer and saves a versioned approval before handing off to payment recording', async () => {
    const refund = { id: 'refund-review', ownerId: 'booking-1', type: 'REFUND', title: 'Refund · VY-261205-118',
      status: 'PENDING', reviewState: 'AWAITING_REVIEW', updatedAt: '2026-12-05T05:00:00Z' };
    let approved = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue') return [{ ...refund, reviewState: approved ? 'APPROVED' : 'AWAITING_REVIEW' }] as never;
      if (path === '/admin/refunds/refund-review/review' && options?.method === 'POST') { approved = true; return {} as never; }
      if (path === '/admin/refunds/refund-review/review') return {
        bookingCode: 'VY-261205-118', version: 3, reviewState: 'AWAITING_REVIEW', canDecide: true,
        amount: '4800', bookingAmount: '4800', cancellationCharge: '0', currency: 'INR', vendorRecovery: '4080',
        originalMargin: '720', reasonCategory: 'VENDOR_OPERATIONAL', reason: 'Vendor missed the booking.', vendor: 'Coastal Tours',
      } as never;
      return [] as never;
    });
    const navigate = vi.fn();
    render(<AdminApprovals onNavigate={navigate} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review ' + refund.title }));
    const drawer = within(screen.getByRole('dialog', { name: 'Review refund' }));
    expect(await drawer.findByText('Vendor missed the booking.')).toBeVisible();
    expect(drawer.getByText('Recorded vendor recovery')).toBeVisible();
    expect(drawer.getByRole('button', { name: 'Reject refund' })).toBeDisabled();
    fireEvent.click(drawer.getByRole('button', { name: 'Approve refund' }));
    expect(await screen.findByText('Refund approved. Record payment from Payouts & finance.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/refunds/refund-review/review', {
      method: 'POST', body: JSON.stringify({ decision: 'APPROVED', expectedVersion: 3 }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Review ' + refund.title }));
    expect(navigate).toHaveBeenCalledWith('refunds', { bookingId: 'booking-1', refundId: 'refund-review', tab: 'pending' });
  });

  it('claims an available review in Mine and sends the displayed owner when reassigning', async () => {
    const currentId = 'admin-current';
    const reviewerId = 'admin-next';
    let assigneeId: string | null = null;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue/staff') return [
        { id: currentId, fullName: 'Current reviewer' }, { id: reviewerId, fullName: 'Next reviewer' },
        { id: 'submitter', fullName: 'Item submitter' }, { id: 'finance', fullName: 'Finance reviewer' },
      ] as never;
      if (path.endsWith('/claim')) { assigneeId = currentId; return {} as never; }
      if (path.endsWith('/assignment')) {
        const change = JSON.parse(String(options?.body));
        expect(change).toEqual({ assigneeId: reviewerId, expectedAssigneeId: currentId });
        assigneeId = reviewerId;
        return {} as never;
      }
      if (path === '/admin/work-queue') return [
        { ...product, canAssign: true, canClaim: assigneeId === null, assigneeId, slaHours: 48, ageMinutes: 35,
          eligibleAssigneeIds: [currentId, reviewerId] },
        { ...other, canClaim: false, canAssign: false },
      ] as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId={currentId} onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
    expect(screen.queryByText(other.title)).not.toBeInTheDocument();
    expect(await screen.findByText('35 min')).toBeVisible();
    const picker = within(await screen.findByRole('combobox', { name: 'Assignee for ' + product.title }));
    expect(picker.getByRole('option', { name: 'Next reviewer' })).toBeInTheDocument();
    expect(picker.queryByRole('option', { name: 'Item submitter' })).not.toBeInTheDocument();
    expect(picker.queryByRole('option', { name: 'Finance reviewer' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: `Assign to me · ${product.title}` }));
    await screen.findByText(`Assigned ${product.title} to you.`);
    expect(screen.queryByRole('button', { name: /^Assign to me/ })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/work-queue/PRODUCT/' + product.id + '/claim', { method: 'POST' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Assignee for ' + product.title }), { target: { value: reviewerId } });
    await screen.findByText('No work items match this filter.');
  });

  it('lets an eligible reviewer reclaim an item from an unavailable assignee in Mine', async () => {
    let assigned = false;
    const currentId = 'current-reviewer';
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue/staff') return [{ id: currentId, fullName: 'Current reviewer' }] as never;
      if (path.endsWith('/claim')) { assigned = true; return {} as never; }
      if (path === '/admin/work-queue') return [{
        ...product, assigneeId: assigned ? currentId : 'former-reviewer',
        assigneeName: assigned ? 'Current reviewer' : 'Former reviewer',
        canAssign: true, canClaim: !assigned, assignmentUnavailable: !assigned, inMyQueue: true, eligibleAssigneeIds: [currentId],
      }] as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId={currentId} onNavigate={vi.fn()} />);
    const row = within(await screen.findByRole('row', { name: new RegExp(product.title) }));
    expect(row.getByText('Reviewer unavailable')).toBeVisible();
    expect(row.getByRole('combobox')).toHaveValue('former-reviewer');
    fireEvent.click(row.getByRole('button', { name: `Assign to me · ${product.title}` }));
    await screen.findByText(`Assigned ${product.title} to you.`);
    const updated = within(screen.getByRole('row', { name: new RegExp(product.title) }));
    expect(updated.getByRole('combobox')).toHaveValue(currentId);
    expect(updated.queryByText('Reviewer unavailable')).not.toBeInTheDocument();
    expect(updated.queryByRole('button', { name: /^Assign to me/ })).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/admin/work-queue/PRODUCT/' + product.id + '/claim', { method: 'POST' });
  });

  it('refreshes the assignee choices when a reviewer becomes ineligible', async () => {
    let eligible = true;
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue/staff') return [
        { id: 'current', fullName: 'Current reviewer' }, { id: 'next', fullName: 'Other reviewer' },
      ] as never;
      if (path.endsWith('/assignment')) {
        eligible = false;
        throw new ApiError(400, 'Choose an active staff member who can review this work.');
      }
      if (path === '/admin/work-queue') return [
        { ...product, canAssign: true, canClaim: true, eligibleAssigneeIds: eligible ? ['current', 'next'] : ['current'] },
      ] as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId="current" onNavigate={vi.fn()} />);
    const name = 'Assignee for ' + product.title;
    fireEvent.change(await screen.findByRole('combobox', { name }), { target: { value: 'next' } });
    expect(await screen.findByText('Choose an active staff member who can review this work.')).toBeVisible();
    expect(within(screen.getByRole('combobox', { name })).queryByRole('option', { name: 'Other reviewer' })).not.toBeInTheDocument();
  });

  it('refreshes a stale claim and shows the reviewer who claimed it first', async () => {
    let alreadyClaimed = false;
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path.endsWith('/claim')) {
        alreadyClaimed = true;
        throw new ApiError(409, 'Another reviewer already claimed this item.');
      }
      if (path === '/admin/work-queue') return [{
        ...product, canAssign: true, canClaim: !alreadyClaimed, assigneeId: alreadyClaimed ? 'other-admin' : null,
        assigneeName: alreadyClaimed ? 'Priya Nair' : null,
      }] as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId="admin-current" onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: `Assign to me · ${product.title}` }));
    expect(await screen.findByText('Another reviewer already claimed this item.')).toBeVisible();
    expect(screen.getByText('Priya Nair')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Assign to me/ })).not.toBeInTheDocument();
  });

  it('shows newly eligible staff in the row after Refresh', async () => {
    let updated = false;
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue/staff') return [
        { id: 'current', fullName: 'Current reviewer' },
        ...(updated ? [{ id: 'new', fullName: 'New reviewer' }] : []),
      ] as never;
      if (path === '/admin/work-queue') return [
        { ...product, canAssign: true, canClaim: true, eligibleAssigneeIds: updated ? ['current', 'new'] : ['current'] },
      ] as never;
      return [] as never;
    });
    render(<AdminApprovals currentUserId="current" onNavigate={vi.fn()} />);
    const name = 'Assignee for ' + product.title;
    const before = await screen.findByRole('combobox', { name });
    expect(within(before).queryByRole('option', { name: 'New reviewer' })).not.toBeInTheDocument();

    updated = true;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const after = await screen.findByRole('combobox', { name });
    expect(await within(after).findByRole('option', { name: 'New reviewer' })).toBeInTheDocument();
  });

  it.each([
    ['PAYOUT', 'RECONCILIATION_REQUIRED', 'settlements', { payoutId: 'work-record', tab: 'payouts' }],
    ['REFUND', 'FAILED', 'refunds', { bookingId: 'booking-id', refundId: 'work-record', tab: 'failed' }],
    ['CANCELLATION_FINANCE', 'CANCELLED_PENDING_FINANCIAL', 'refunds', { bookingId: 'booking-id', cancellationId: 'work-record', tab: 'review' }],
    ['CANCELLATION_FINANCE', 'VENDOR_SETTLEMENT_PENDING', 'settlements', { cancellationId: 'work-record', tab: 'reconciliation' }],
  ])('opens the exact %s record in its finance view', async (type, status, destination, selection) => {
    const onNavigate = vi.fn();
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/work-queue') return [{ id: 'work-record', type, status, ownerId: 'booking-id',
        title: 'Financial exception', updatedAt: '2026-11-01T00:00:00Z' }] as never;
      return [] as never;
    });
    render(<AdminApprovals onNavigate={onNavigate} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Financial exception' }));
    expect(onNavigate).toHaveBeenCalledWith(destination, selection);
  });

  it('keeps a review link after a queue read fails and opens the item on Refresh', async () => {
    const url = '/admin/approvals?type=PRODUCT&view=overdue&workItemId=' + product.id;
    window.history.replaceState(null, '', url);
    let queueReads = 0;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue') {
        if (++queueReads === 1) throw new Error('Work queue temporarily unavailable');
        return [{ ...product, ageMinutes: 3000, slaHours: 48, sla: 'OVERDUE' }] as never;
      }
      if (path === reviewPath) return detail as never;
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      return [] as never;
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Work queue temporarily unavailable');
    expect(screen.queryByText('This item is no longer in your work queue.')).toBeNull();
    expect(screen.queryByText('No work items match this filter.')).toBeNull();
    expect(window.location.pathname + window.location.search).toBe(url);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const dialog = await screen.findByRole('dialog', { name: product.title });
    expect(await within(dialog).findByText('Meet at the eastern gate')).toBeVisible();
    expect(window.location.search).toBe('?type=PRODUCT&view=overdue');
    expect(request.mock.calls.filter(([path]) => path === reviewPath)).toHaveLength(1);
  });

  it('clears a review link after the queue successfully confirms the item is absent', async () => {
    window.history.replaceState(null, '', '/admin/approvals?type=PRODUCT&workItemId=' + product.id);
    const request = vi.spyOn(api, 'request').mockImplementation(async path =>
      (path === '/admin/work-queue/alerts' ? { items: [], unread: 0 } : []) as never);
    render(<AdminApprovals onNavigate={vi.fn()} />);
    expect(await screen.findByText('This item is no longer in your work queue.')).toBeVisible();
    expect(window.location.search).toBe('?type=PRODUCT');
    expect(request).not.toHaveBeenCalledWith(reviewPath);
  });

  it('opens the submitted revision and shows the diff in place', async () => {
    const request = mockRequests();
    const onNavigate = vi.fn();
    render(<AdminApprovals onNavigate={onNavigate} />);
    const dialog = await openReview();
    expect(await within(dialog).findByText('Meet at the western gate')).toBeVisible();
    expect(within(dialog).getByText('Meet at the eastern gate')).toBeVisible();
    expect(request).toHaveBeenCalledWith(reviewPath);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it.each(['publish', 'request-changes', 'reject'] as const)('sends %s from the review dialog', async decision => {
    const request = mockRequests();
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const dialog = await openReview();
    const publish = await within(dialog).findByRole('button', { name: 'Approve & publish' });
    expect(publish).toBeDisabled();
    if (decision === 'publish') {
      within(dialog).getAllByRole('checkbox').forEach(checkbox => fireEvent.click(checkbox));
      expect(publish).toBeDisabled();
      fireEvent.change(within(dialog).getByLabelText('Rate parity evidence (required to publish)'), { target: { value: 'Vendor’s signed fare sheet.' } });
      expect(publish).toBeEnabled();
      fireEvent.click(publish);
    } else {
      fireEvent.change(within(dialog).getByLabelText('Comments for vendor'), { target: { value: 'Please clarify the meeting point.' } });
      fireEvent.click(within(dialog).getByRole('button', { name: decision === 'reject' ? 'Reject' : 'Send back with comments' }));
    }
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('row', { name: new RegExp(other.title) })).toBeVisible();
    const call = request.mock.calls.find(([path]) => path === reviewPath + '/decision');
    expect(JSON.parse(String(call?.[1]?.body))).toEqual(decision === 'publish'
      ? { decision, checklist, rateParityNote: 'Vendor’s signed fare sheet.' }
      : { decision, checklist: [], reason: 'Please clarify the meeting point.' });
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('retries an unavailable review and leaves the item pending after close', async () => {
    const load = vi.fn<() => Promise<typeof detail>>().mockRejectedValueOnce(new Error('Review temporarily unavailable')).mockResolvedValueOnce(detail);
    const request = mockRequests(load);
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const dialog = await openReview();
    expect(await within(dialog).findByText('Review temporarily unavailable')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry review' }));
    expect(await within(dialog).findByText('Meet at the eastern gate')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close review' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: new RegExp(product.title) })).toBeVisible();
    expect(request.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('derives work type tabs from the visible queue, as in the HTML reference', async () => {
    mockRequests();
    render(<AdminApprovals onNavigate={vi.fn()} />);
    const group = within(await screen.findByRole('group', { name: 'Filter work queue' }));
    expect(await group.findByRole('button', { name: 'Product QC' })).toBeVisible();
    expect(group.queryByRole('button', { name: 'Vendor' })).toBeNull();
    expect(group.queryByRole('button', { name: 'Payout' })).toBeNull();
    fireEvent.click(group.getByRole('button', { name: 'Product QC' }));
    expect(await screen.findByRole('row', { name: new RegExp(product.title) })).toBeVisible();
  });

  it('compares tier terms and requires a comment before rejecting', async () => {
    const tier = { name: 'Gold', threshold: '₹5 L – ₹25 L', commissionPercent: 7, creditLimit: 200000, creditDays: 15 };
    let pending = true;
    const request = vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/admin/work-queue/alerts') return { items: [], unread: 0 } as never;
      if (path === '/admin/agent-tier-change-requests/tier-1/reject') pending = false;
      if (path === '/admin/work-queue' && pending) return [{
        id: 'tier-1', ownerId: 'tier-1', type: 'AGENT_TIER_DEFAULTS', status: 'PENDING', canDecide: true,
        title: 'Agent tier defaults', requesterName: 'Rahul Mehta', publicCode: 'APR-000051',
        updatedAt: '2026-12-14T00:00:00Z', tierReview: { current: [tier], proposed: [{ ...tier, commissionPercent: 8 }] },
      }] as never;
      return [] as never;
    });
    render(<AdminApprovals onNavigate={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review Agent tier defaults' }));
    const drawer = within(await screen.findByRole('dialog', { name: 'Agent tier defaults' }));
    const comparison = within(drawer.getByRole('table', { name: 'Proposed tier changes' }));
    expect(comparison.getByText('7%')).toBeVisible();
    expect(comparison.getByText('8%')).toBeVisible();
    expect(comparison.queryByText('Credit limit')).not.toBeInTheDocument();
    const reject = drawer.getByRole('button', { name: 'Reject' });
    expect(reject).toBeDisabled();
    fireEvent.change(drawer.getByLabelText('Review notes (required to reject)'), { target: { value: 'Confirm the current partner rate.' } });
    fireEvent.click(reject);
    expect(await screen.findByText('Agent tier defaults rejected.')).toBeVisible();
    expect(request).toHaveBeenCalledWith('/admin/agent-tier-change-requests/tier-1/reject', {
      method: 'POST', body: JSON.stringify({ reason: 'Confirm the current partner rate.' }),
    });
  });
});
