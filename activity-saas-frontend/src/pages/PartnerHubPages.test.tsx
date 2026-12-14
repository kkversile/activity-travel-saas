import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { period } from './reportModel';
import { PartnerBulkUploadPage, PartnerDashboard, PartnerPromotionsPage, PartnerReportsPage, PartnerSettingsPage } from './PartnerHubPages';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('Partner Hub bulk upload prototype flow', () => {
  it('presents the three upload stages and opens the import template workflow', async () => {
    render(<PartnerBulkUploadPage />);
    expect(screen.getByRole('heading', { name: 'Bulk upload' })).toBeInTheDocument();
    expect(screen.getByText('Step 1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Download template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blank product template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completed product sample' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rate update template' })).toBeInTheDocument();
    expect(screen.getByText('Step 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose file & validate' })).toBeInTheDocument();
    expect(screen.getByText('Step 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose file & validate' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blank product template (Excel)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Completed product sample (Excel)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Completed Excel, CSV or JSON file')).toBeInTheDocument();
  });
});

describe('Partner Hub dashboard', () => {
  it('surfaces expired verified documents as urgent account work', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/dashboard/summary') return {
        bookingsToday: 0, guestsToday: 0, nextSevenDays: 0, vendorNetEarningsMtd: 0, nextPayout: null, pendingBookings: 0,
        cancellationRate: 0, listings: 1, liveListings: 1, draftListings: 0, rejectedListings: 0, expiredDocuments: 1, documentsExpiring: 0,
        responseTimeMinutes: null, readinessScore: 80, vendorActionRequiredBookings: 0, recentBookings: [], upcomingDepartures: [], todayDepartures: [],
      } as never;
      if (path === '/dashboard/bookings-trend?dateBy=booking') return { days: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard />);

    const expiredTask = await screen.findByRole('link', { name: /1 verified document expired/ });
    expect(expiredTask).toHaveAttribute('href', '/vendor/onboarding');
  });

  it('shows vendor tasks and excludes bookings already with platform operations', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/dashboard/summary') return {
        bookingsToday: 0, guestsToday: 0, nextSevenDays: 0, vendorNetEarningsMtd: 0, nextPayout: null, pendingBookings: 3,
        cancellationRate: 0, listings: 1, liveListings: 1, draftListings: 0, rejectedListings: 0, documentsExpiring: 0,
        responseTimeMinutes: null, readinessScore: 100, vendorActionRequiredBookings: 0, manualReviewPendingBookings: 2,
        legacyPendingBookings: 1, qualityIssueCount: 1, reviewsToReply: 0, recentBookings: [], upcomingDepartures: [], todayDepartures: [],
      } as never;
      if (path === '/dashboard/bookings-trend?dateBy=booking') return { days: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard />);

    expect(await screen.findByRole('link', { name: /1 product quality item needs attention/ }))
      .toHaveAttribute('href', '/vendor/products');
    expect(screen.queryByText('All caught up')).not.toBeInTheDocument();
    expect(screen.queryByText(/awaiting platform review/)).not.toBeInTheDocument();
  });

  it('renders canonical departures with a manifest action and booking trend', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/dashboard/summary') return {
        bookingsToday: 2, guestsToday: 4, nextSevenDays: 3, guestsNextSevenDays: 9, vendorNetEarningsMtd: 1200, vendorNetEarningsMtdChangePercent: 12, nextPayout: null, pendingBookings: 0,
        cancellationRate: 0, listings: 1, liveListings: 1, draftListings: 0, rejectedListings: 0, documentsExpiring: 0,
        responseTimeMinutes: null, readinessScore: 100, vendorActionRequiredBookings: 0, manualReviewPendingBookings: 0,
        legacyPendingBookings: 0, qualityIssueCount: 0, reviewsToReply: 3, averageReviewRatingMtd: 4.6, recentBookings: [], upcomingDepartures: [],
        todayDepartures: [
          { id: 'b1', sessionId: 'slot-1', serviceDate: '2026-10-31', time: '09:00', pax: 3, status: 'CONFIRMED', product: 'Tea walk', option: 'Shared', capacity: 10, manifestUrl: '/api/vendor/manifest/export.csv?serviceDate=2026-10-31&sessionId=slot-1' },
          { id: 'b2', sessionId: 'slot-1', serviceDate: '2026-10-31', time: '09:00', pax: 1, status: 'REDEEMED', product: 'Tea walk', option: 'Shared', capacity: 10, manifestUrl: '/api/vendor/manifest/export.csv?serviceDate=2026-10-31&sessionId=slot-1' },
        ],
      } as never;
      if (path === '/vendor/manifest?serviceDate=2026-10-31&sessionId=slot-1') return { sessions: [] } as never;
      if (path === '/dashboard/bookings-trend?dateBy=booking') return { days: [{ date: '2026-10-31', bookings: 1, guests: 4, revenue: 1200 }] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard greetingName="Savio Fernandes" businessName="Goa Coastal Excursions LLP" />);

    await waitFor(() => expect(screen.getByText('Tea walk')).toBeInTheDocument());
    expect(screen.getByRole('heading', { name: /Savio$/ })).toBeInTheDocument();
    expect(screen.getByText(/Goa Coastal Excursions LLP/)).toBeInTheDocument();
    expect(screen.getByText(/You receive ·/)).toBeInTheDocument();
    expect(screen.getByText('Shared · 4 guests of 10 · 1 checked in')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '10');
    expect(screen.getByRole('heading', { name: 'Your supply manager' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /3 new reviews to reply to/ })).toHaveAttribute('href', '/vendor/reviews');
    expect(screen.getByText('Today’s departures')).toBeInTheDocument();
    const manifestDownload = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['bookingCode\nVOYA-1']));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:manifest'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Guest list' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(manifestDownload).toHaveBeenCalledWith('/vendor/manifest/export.csv?serviceDate=2026-10-31&sessionId=slot-1'));
    expect(screen.getByText('Bookings, last 14 days')).toBeInTheDocument();
    expect(screen.getByTitle('31 Oct 2026: 1 booking')).toBeInTheDocument();
  });
});

describe('Partner Hub promotions prototype parity', () => {
  it('shows scoped metrics before opening the dialog and resets edits on cancel', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/vendor/promotions') return [] as never;
      if (path === '/vendor/promotions/summary') return { bookings: 4, allBookings: 20,
        amounts: [{ currency: 'INR', funded: 600, bookings: 4 }], best: { name: 'Tea saver', bookings: 4 } } as never;
      if (path === '/vendor/promotions/products') return [] as never;
      throw new Error('Unexpected request');
    });
    render(<PartnerPromotionsPage />);
    expect(await screen.findByText('20% of all bookings')).toBeVisible();
    expect(screen.getByText('Average ₹150 per booking')).toBeVisible();
    expect(screen.getByText('Tea saver')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    const open = screen.getByRole('button', { name: '+ New promotion' });
    fireEvent.click(open);
    expect(await screen.findByText(/No eligible live products/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Promotion name'), { target: { value: 'Unsaved' } });
    expect(screen.queryByLabelText('Bookable from')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(open);
    await screen.findByText(/No eligible live products/);
    expect(screen.getByLabelText('Promotion name')).toHaveValue('');
  });

  it('searches live products, previews a fixed group discount and saves an incomplete draft', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/vendor/promotions') return [] as never;
      if (path === '/vendor/promotions/products') return [
        { id: '1', experienceName: 'Tea walk', currency: 'INR' }, { id: '2', experienceName: 'Hill trek', currency: 'INR' },
      ] as never;
      if (path === '/products/1/prices-availability') return { options: [{ ratePlans: [{ id: 'rp1', name: 'Morning',
        versions: [{ status: 'ACTIVE', effectiveFrom: '2020-01-01', travellerPrices: [{ travellerType: 'ADULT', amount: '500' }] }] }] }] } as never;
      if (path === '/vendor/promotions/preview') {
        expect(JSON.parse(String(options?.body))).toMatchObject({ partySize: 3, discountType: 'FIXED', value: 200, ratePlanId: 'rp1' });
        return { currency: 'INR', standardPrice: '1500', discountedPrice: '1300', commission: '130', vendorPayable: '1170', standardVendorPayable: '1350', promotionApplied: true } as never;
      }
      throw new Error('Unexpected request');
    });
    render(<PartnerPromotionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New promotion' }));
    await screen.findByText('Hill trek');
    fireEvent.change(screen.getByLabelText('Search your live products'), { target: { value: 'TEA' } });
    expect(screen.queryByText('Hill trek')).toBeNull();
    fireEvent.click(screen.getByText('Group discount'));
    fireEvent.change(screen.getByLabelText('Discount unit'), { target: { value: 'fixed' } });
    fireEvent.change(screen.getByLabelText('Discount'), { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText('Minimum group size'), { target: { value: '3' } });
    fireEvent.click(screen.getByText('Tea walk'));
    expect(await screen.findByText('₹1,170')).toBeVisible();
    expect(screen.getByText(/Without this promotion you receive ₹1,350/)).toBeVisible();
    fireEvent.click(screen.getByText('Save as draft'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const saved = request.mock.calls.find(([url, opts]) => url === '/vendor/promotions' && opts?.method === 'POST');
    expect(JSON.parse(String(saved?.[1]?.body))).toMatchObject({ promotionType: 'GROUP_DISCOUNT', discountAmount: 200, discountPercent: 0, draft: true, productIds: ['1'] });
  });

  it('flags a checkout price below the quoted payout without calculating a replacement commission', async () => {
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/vendor/promotions') return [] as never;
      if (path === '/vendor/promotions/products') return [{ id: '1', experienceName: 'Tea walk', currency: 'INR' }] as never;
      if (path === '/products/1/prices-availability') return { options: [{ ratePlans: [{ id: 'rp1', name: 'Morning',
        versions: [{ status: 'ACTIVE', effectiveFrom: '2020-01-01', travellerPrices: [] }] }] }] } as never;
      if (path === '/vendor/promotions/preview') return { currency: 'INR', standardPrice: '935', discountedPrice: '841.50',
        commission: '0', vendorPayable: '850', standardVendorPayable: '850', promotionApplied: true } as never;
      throw new Error('Unexpected request');
    });
    render(<PartnerPromotionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New promotion' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Tea walk' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('₹8.50 below the quoted payout');
    expect(screen.getByText('₹841.50')).toBeVisible();
    expect(screen.getByText('₹0')).toBeVisible();
    expect(screen.getByText('₹850')).toBeVisible();
  });

  it('shows compact promotion terms and respects expiry, draft and admin pause states', async () => {
    const base = { productId: 'p1', productName: 'Trek', active: true, promotionType: 'EARLY_BIRD',
      discountPercent: 10, conditionValue: 15, bookings: 6, sales: 21780, impactTrackingAvailable: true };
    vi.spyOn(api, 'request').mockImplementation(async path => {
      if (path === '/products/listing?limit=100') return { items: [] } as never;
      if (path === '/vendor/promotions') return [
        { ...base, id: '1', name: 'New year', startsAt: '2099-12-28', endsAt: '2100-01-02' },
        { ...base, id: '2', name: 'Late offer', promotionType: 'LAST_MINUTE', conditionValue: 48, active: false, sales: 0 },
        { ...base, id: '3', name: 'Summer', promotionType: 'PERCENTAGE_OFF', validWeekdays: ['MON','TUE','WED','THU','FRI'],
          startsAt: '2020-06-01T00:00:00Z', endsAt: '2020-09-30T23:59:59.999Z' },
        { ...base, id: '4', name: 'Draft offer', draft: true, endsAt: '2020-09-30' },
        { ...base, id: '5', name: 'Blocked', adminPauseReason: 'Under review', active: false },
      ] as never;
      throw new Error('Unexpected request');
    });
    render(<PartnerPromotionsPage />);
    const region = await screen.findByRole('region', { name: 'Promotions' });
    expect(region).toHaveAttribute('tabindex', '0');
    const [header, live, paused, ended, draft, blocked] = within(region).getAllByRole('row');
    expect(within(header).getAllByRole('columnheader').map(th => th.textContent))
      .toEqual(['Promotion', 'Discount', 'Product', 'When', 'Bookings', 'Sales', 'Status']);
    expect(live).toHaveTextContent('Early bird');
    expect(live).toHaveTextContent('10% off · booked 15+ days ahead');
    expect(live).toHaveTextContent('28 Dec 2099 – 2 Jan 2100');
    expect(live).toHaveTextContent('₹21,780');
    expect(within(live).getByRole('button', { name: 'Pause' })).toBeEnabled();
    expect(paused).toHaveTextContent('within 48 h');
    expect(within(paused).getByRole('button', { name: 'Resume' })).toBeEnabled();
    expect(ended).toHaveTextContent('10% off · weekdays');
    expect(ended).toHaveTextContent('1 Jun – 30 Sept 2020');
    expect(ended).toHaveTextContent('Ended');
    expect(within(ended).queryByRole('button')).toBeNull();
    expect(within(draft).getByRole('button', { name: 'Edit draft' })).toBeEnabled();
    expect(blocked).toHaveTextContent('Paused by Voya');
    expect(blocked).toHaveTextContent('Under review');
    expect(within(blocked).queryByRole('button')).toBeNull();
  });

  it('keeps booking and activity windows separate for early bird offers', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/promotions') return [] as never;
      if (path === '/vendor/promotions/products') return [{ id: 'p1', experienceName: 'Sunrise Trek to Top Station', currency: 'INR' }] as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerPromotionsPage />);
    fireEvent.click(await screen.findByRole('button', { name: '+ New promotion' }));
    await screen.findByText('Sunrise Trek to Top Station');
    fireEvent.click(screen.getByRole('button', { name: 'Early bird' }));
    const bookableFrom = screen.getByLabelText('Bookable from');
    const activityFrom = screen.getByLabelText('Activity date starts');
    fireEvent.change(screen.getByLabelText('Book at least this many days ahead'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Promotion name'), { target: { value: 'Weekday saver' } });
    fireEvent.change(screen.getByLabelText('Discount'), { target: { value: '15' } });
    selectDate(bookableFrom, '2026-11-01');
    selectDate(screen.getByLabelText(/Bookable until/), '2026-11-10');
    selectDate(activityFrom, '2026-11-03');
    selectDate(screen.getByLabelText('Activity date ends'), '2026-11-30');
    fireEvent.click(screen.getByRole('button', { name: 'Sunrise Trek to Top Station' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByRole('button', { name: 'Create promotion' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText('MON'));
    fireEvent.click(screen.getByRole('button', { name: 'Create promotion' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/promotions', expect.objectContaining({ method: 'POST' })));
    const sent = request.mock.calls.find(([path, options]) => path === '/vendor/promotions' && options?.method === 'POST');
    const payload = JSON.parse(String(sent?.[1]?.body));
    expect(payload.bookingStartsAt).toBe('2026-11-01');
    expect(payload.bookingEndsAt).toBe('2026-11-10');
    expect(payload.startsAt).toBe('2026-11-03');
    expect(payload.endsAt).toBe('2026-11-30');
    expect(payload.validWeekdays).toEqual(['MON']);
  });
});

describe('Partner Hub reports and persistence parity', () => {
  it('hides finance exports, unauthorized history and recipient controls for operational access', async () => {
    const request=vi.spyOn(api,'request').mockImplementation(async(path)=>{
      if(path==='/vendor/report-capabilities')return {allowedTypes:['BOOKINGS','GUEST_MANIFEST','PRODUCTS','REVIEWS','CANCELLATIONS'],canSchedule:false,canReply:false} as never;
      if(path==='/vendor/reports')return [{id:'restricted',type:'PAYOUTS',name:'Private finance report'}] as never;
      if(path==='/vendor/reviews')return [{id:'review-1',reviewerName:'Maya',rating:5,comment:'Great',reviewedAt:'2026-11-19',productName:'Walk',source:'MARKETPLACE'}] as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerReportsPage />);
    expect(await screen.findByRole('button',{name:/Download Guest list/})).toBeEnabled();
    expect(screen.queryByRole('button',{name:/Download Payouts/})).not.toBeInTheDocument();
    expect(screen.queryByText('Private finance report')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Schedule report'})).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Reply to Maya')).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith('/vendor/report-schedules');
  });
  it('allows finance reports without requesting catalogue reviews or owner-only schedules',async()=>{
    const request=vi.spyOn(api,'request').mockImplementation(async(path)=>{
      if(path==='/vendor/report-capabilities')return {allowedTypes:['BOOKINGS','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','CANCELLATIONS'],canSchedule:false,canReply:false} as never;
      if(path==='/vendor/reports')return [] as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerReportsPage />);
    expect(await screen.findByRole('button',{name:/Download Payouts/})).toBeEnabled();
    expect(screen.queryByRole('button',{name:/Download Product report/})).not.toBeInTheDocument();
    expect(screen.queryByRole('heading',{name:'Reviews to reply to'})).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith('/vendor/reviews');
    expect(request).not.toHaveBeenCalledWith('/vendor/report-schedules');
  });
  it('fails closed if report permissions cannot be loaded',async()=>{
    vi.spyOn(api,'request').mockRejectedValue(new Error('Permissions unavailable'));
    render(<PartnerReportsPage />);
    expect(await screen.findByText('Permissions unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/Download /})).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Schedule report'})).not.toBeInTheDocument();
  });
  it('keeps Admin support report generation read-only and explains existing download access', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/report-capabilities') return { allowedTypes: ['BOOKINGS','GUEST_MANIFEST','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','PRODUCTS','PRODUCT_PERFORMANCE','REVIEWS','CANCELLATIONS'], canSchedule: true, canReply: true } as never;
      if (path === '/vendor/report-schedules') return { items: [], deliveryAvailable: false } as never;
      return [] as never;
    });
    render(<PartnerReportsPage readOnly />);
    expect(await screen.findByText(/Admin support sessions are read-only/)).toHaveAttribute('role', 'status');
    expect(await screen.findByRole('button', { name: /Download Payouts/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Download Commission invoices/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Schedule / })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Download Payouts/ }));
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });

  it('downloads only the requested file automatically when ready and keeps its history available', async () => {
    const report = { id:'report-1', name:'Bookings', type:'BOOKINGS', format:'CSV', createdAt:'2026-11-04T10:00:00.000Z', status:'READY', downloadUrl:'/api/vendor/reports/report-1/download' };
    let submitted = false;
    const request = vi.spyOn(api,'request').mockImplementation(async (path,options) => {
      if (path === '/vendor/report-capabilities') return { allowedTypes:['BOOKINGS'], canSchedule:false } as never;
      if (path === '/vendor/reports' && options?.method === 'POST') { submitted = true; return { ...report, status:'PENDING' } as never; }
      if (path === '/vendor/reports') return (submitted ? [report] : []) as never;
      throw new Error('Unexpected request');
    });
    const download = vi.spyOn(api,'blob').mockResolvedValue(new Blob(['csv data'], { type:'text/csv' }));
    vi.stubGlobal('URL', { createObjectURL:vi.fn(() => 'blob:report'), revokeObjectURL:vi.fn() });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(() => undefined);
    expect(await renderReports()).toHaveValue('THIS_MONTH');
    fireEvent.change(screen.getByLabelText('Report format'), { target:{ value:'CSV' } });
    fireEvent.click(await screen.findByRole('button',{ name:'Download Bookings' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/reports', expect.objectContaining({ method:'POST', body:expect.stringContaining('"format":"CSV"') })));
    expect(download).not.toHaveBeenCalled();
    await waitFor(() => expect(download).toHaveBeenCalledWith('/vendor/reports/report-1/download'), { timeout:4000 });
    expect(anchorClick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText(/Download history/));
    fireEvent.click(screen.getByRole('button',{ name:'Download' }));
    await waitFor(() => expect(anchorClick).toHaveBeenCalledTimes(2));
  });
  async function renderReports() {
    render(<PartnerReportsPage />);
    return screen.findByLabelText('Date range');
  }
  it('closes the guest list calendar on date selection without retriggering the label', async () => {
    vi.spyOn(api,'request').mockImplementation(async path => path === '/vendor/report-capabilities'
      ? { allowedTypes:['GUEST_MANIFEST'], canSchedule:false } as never : [] as never);
    await renderReports();
    fireEvent.click(screen.getByRole('button',{ name:/Download Guest list/ }));
    for (const field of ['to','from']) {
      const dialog = within(screen.getByRole('dialog',{ name:'Download guest list' }));
      const toggle = dialog.getByRole('button',{ name:'Report date ' + field });
      expect(toggle.closest('label')).toBeNull();
      fireEvent.click(toggle);
      fireEvent.click(screen.getByRole('button',{ name:'17' }));
      expect(toggle).toHaveAttribute('aria-expanded','false');
      expect(toggle).toHaveTextContent('17-');
    }
  });
  it('offers eight main reports and secondary exports, with review replies managed separately', async () => {
    const request = vi.spyOn(api,'request').mockImplementation(async path => {
      if (path === '/vendor/report-capabilities') return { allowedTypes:['BOOKINGS','GUEST_MANIFEST','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','PRODUCTS','PRODUCT_PERFORMANCE','REVIEWS','CANCELLATIONS','PROMOTIONS'], canSchedule:true } as never;
      if (path === '/vendor/report-schedules') return { items:[], deliveryAvailable:false, staff:[] } as never;
      return [] as never;
    });
    await renderReports();
    const cards = within(screen.getByRole('region',{ name:'Reports' }));
    expect(cards.getAllByRole('button',{ name:/^Download / })).toHaveLength(8);
    expect(cards.getAllByRole('button',{ name:/^Schedule / })).toHaveLength(8);
    expect(cards.getByRole('button',{ name:'Download Promotions' })).toBeEnabled();
    expect(request).not.toHaveBeenCalledWith('/vendor/reviews');
    fireEvent.click(screen.getByText('More reports'));
    expect(screen.getByRole('button',{ name:'Download Reviews' })).toBeEnabled();
    fireEvent.click(cards.getByRole('button',{ name:/Schedule Guest list/ }));
    expect(screen.getByLabelText('Activity dates')).toHaveValue('NEXT_DAY');
    expect(screen.getByLabelText('Frequency')).toHaveValue('DAILY');
    expect(screen.getByRole('button',{ name:'Save paused' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Delivery'),{ target:{ value:'WHATSAPP' } });
    expect(screen.getByLabelText('Check-in team member')).toBeRequired();
    expect(screen.getByLabelText('File format')).toHaveValue('PDF');
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(cards.getByRole('button',{ name:'Schedule Payouts' }));
    fireEvent.change(screen.getByLabelText('Weekday'),{ target:{ value:'Tue' } });
    expect(screen.getByLabelText('Weekday')).toHaveValue('Tue');
  });
  it('uses complete last-month ranges including rollover and leap years', () => {
    expect(period('LAST_MONTH',new Date('2026-12-31T20:00Z'))).toEqual({ from:'2026-12-01',to:'2026-12-31' });
    expect(period('LAST_MONTH',new Date('2028-03-03T01:00Z'))).toEqual({ from:'2028-02-01',to:'2028-02-29' });
  });
});

describe('Partner Hub notification preferences', () => {
  it('keeps owner-only data out of the staff view and renders 24 disabled preferences',async()=>{
    const request=vi.spyOn(api,'request').mockImplementation(async p=>p==='/vendor/booking-settings'?
      {guestList:'OFF',cutoff:12,language:'en'} as never : {delivery:{}} as never);
    render(<PartnerSettingsPage canManageTeam={false}/>);
    expect(await screen.findAllByRole('checkbox')).toHaveLength(24);
    expect(screen.getByLabelText('New review via WhatsApp')).toBeDisabled();
    expect(screen.getByLabelText('Default booking cutoff')).toBeDisabled();
    expect(request).not.toHaveBeenCalledWith('/vendor/team');
    expect(screen.queryByRole('button',{name:'+ Invite member'})).toBeNull();
  });
  it('shows product-review email as connected while its unsupported channels remain labelled', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/team') return { members: [], invitations: [] } as never;
      if (path === '/vendor/outlets') return { outlets: [] } as never;
      if (path === '/vendor/notification-preferences') return { reviewEmail: true, reviewWhatsapp: true, reviewSms: true, delivery: { reviewEmail: true, reviewWhatsapp: false, reviewSms: false } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerSettingsPage />);
    const email = await screen.findByRole('checkbox', { name: 'Product approved / needs changes via Email' });
    await waitFor(() => expect(email.closest('td')).not.toHaveTextContent('Not connected'));
    expect(email).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Product approved / needs changes via WhatsApp' })).toHaveAttribute('title','Not connected');
    expect(screen.getByRole('checkbox', { name: 'Product approved / needs changes via SMS' })).toHaveAttribute('title','Not connected');
  });
  it('shows document expiry email as connected while unavailable channels stay labelled', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/team') return { members: [], invitations: [] } as never;
      if (path === '/vendor/outlets') return { outlets: [] } as never;
      if (path === '/vendor/notification-preferences') return { documentExpiryEmail: true, documentExpiryWhatsapp: true, documentExpirySms: true, delivery: { documentExpiryEmail: true, documentExpiryWhatsapp: false, documentExpirySms: false } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerSettingsPage />);
    const email = await screen.findByRole('checkbox', { name: 'Document expiring via Email' });
    await waitFor(() => expect(email.closest('td')).not.toHaveTextContent('Not connected'));
    expect(email).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Document expiring via WhatsApp' })).toHaveAttribute('title','Not connected');
    expect(screen.getByRole('checkbox', { name: 'Document expiring via SMS' })).toHaveAttribute('title','Not connected');
  });
  it('shows the one-time join link returned by the invitation API', async () => {
    const inviteToken = 'A'.repeat(43);
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/vendor/outlets') return {outlets:[{id:'main',name:'Main',status:'ACTIVE'}]} as never;
      if (path === '/vendor/team' || path === '/vendor/team/invitations' && options?.method !== 'POST') return { members: [], invitations: [] } as never;
      if (path === '/vendor/team/invitations' && options?.method === 'POST') return { inviteToken } as never;
      if (path === '/vendor/notification-preferences') return { bookingEmail: true, bookingWhatsapp: true, bookingSms: true, cancellationEmail: true, cancellationWhatsapp: true, cancellationSms: true, payoutEmail: true, payoutWhatsapp: true, payoutSms: true, documentExpiryEmail: true, documentExpiryWhatsapp: true, documentExpirySms: true, reviewEmail: true, reviewWhatsapp: true, reviewSms: true, delivery: {} } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerSettingsPage />);
    expect(screen.queryByLabelText('Mobile or email')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Invite member' }));
    fireEvent.change(await screen.findByLabelText('Name'),{target:{value:'Test Staff'}});
    fireEvent.change(await screen.findByLabelText('Mobile or email'), { target: { value: 'ops@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create invite link' }));

    const inviteLink = await screen.findByRole('textbox', { name: 'Team invitation link' });
    expect((inviteLink as HTMLInputElement).value).toContain(`/register?teamInvite=${inviteToken}`);
    expect(screen.queryByLabelText('Mobile or email')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/vendor/team/invitations', expect.objectContaining({ method: 'POST', body: JSON.stringify({ fullName:'Test Staff',email: 'ops@example.com', role: 'VIEWER', outletIds: ['main'] }) }));
  });

  it('lets an owner save delivery preferences while showing disconnected provider status', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/vendor/team') return { members: [], invitations: [] } as never;
      if (path === '/vendor/notification-preferences' && options?.method === 'PATCH') return {} as never;
      if (path === '/vendor/notification-preferences') return {
        bookingEmail: true, bookingWhatsapp: true, bookingSms: true, cancellationEmail: true, cancellationWhatsapp: true, cancellationSms: true,
        payoutEmail: true, payoutWhatsapp: true, payoutSms: true, documentExpiryEmail: true, documentExpiryWhatsapp: true, documentExpirySms: true,
        reviewEmail: true, reviewWhatsapp: true, reviewSms: true,
        delivery: { bookingEmail: false, bookingWhatsapp: false, bookingSms: false, cancellationEmail: false, cancellationWhatsapp: false, cancellationSms: false, payoutEmail: false, payoutWhatsapp: false, payoutSms: false, documentExpiryEmail: false, documentExpiryWhatsapp: false, documentExpirySms: false, reviewEmail: false, reviewWhatsapp: false, reviewSms: false },
      } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerSettingsPage />);

    const bookingEmail = await screen.findByRole('checkbox', { name: 'New booking via Email' });
    expect(bookingEmail).toBeEnabled();
    expect(screen.getAllByText(/Not connected/).length).toBeGreaterThan(0);
    fireEvent.click(bookingEmail);

    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/notification-preferences', expect.objectContaining({ method: 'PATCH' })));
    const patch = request.mock.calls.find(([path, options]) => path === '/vendor/notification-preferences' && options?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ bookingEmail: false });
  });
});
import { selectDate } from '../test/selectDate';
