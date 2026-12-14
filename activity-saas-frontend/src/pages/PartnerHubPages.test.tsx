import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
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
      if (path === '/dashboard/bookings-trend') return { days: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard />);

    const expiredTask = await screen.findByRole('link', { name: /1 verified documents expired/ });
    expect(expiredTask).toHaveAttribute('href', '/vendor/onboarding');
  });

  it('shows backend booking and product quality counts instead of a false caught-up state', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/dashboard/summary') return {
        bookingsToday: 0, guestsToday: 0, nextSevenDays: 0, vendorNetEarningsMtd: 0, nextPayout: null, pendingBookings: 3,
        cancellationRate: 0, listings: 1, liveListings: 1, draftListings: 0, rejectedListings: 0, documentsExpiring: 0,
        responseTimeMinutes: null, readinessScore: 100, vendorActionRequiredBookings: 0, manualReviewPendingBookings: 2,
        legacyPendingBookings: 1, qualityIssueCount: 1, reviewsToReply: 0, recentBookings: [], upcomingDepartures: [], todayDepartures: [],
      } as never;
      if (path === '/dashboard/bookings-trend') return { days: [] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard />);

    expect(await screen.findByRole('link', { name: /2 bookings awaiting platform review/ })).toHaveAttribute('href', '/vendor/bookings');
    expect(screen.getByRole('link', { name: /1 bookings still pending confirmation/ })).toHaveAttribute('href', '/vendor/bookings');
    expect(screen.getByRole('link', { name: /1 product quality items need attention/ })).toHaveAttribute('href', '/vendor/products');
    expect(screen.queryByText('All caught up')).not.toBeInTheDocument();
  });

  it('renders canonical departures with a manifest action and booking trend', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/dashboard/summary') return {
        bookingsToday: 2, guestsToday: 4, nextSevenDays: 3, guestsNextSevenDays: 9, vendorNetEarningsMtd: 1200, vendorNetEarningsMtdChangePercent: 12, nextPayout: null, pendingBookings: 0,
        cancellationRate: 0, listings: 1, liveListings: 1, draftListings: 0, rejectedListings: 0, documentsExpiring: 0,
        responseTimeMinutes: null, readinessScore: 100, vendorActionRequiredBookings: 0, manualReviewPendingBookings: 0,
        legacyPendingBookings: 0, qualityIssueCount: 0, reviewsToReply: 3, averageReviewRatingMtd: 4.6, recentBookings: [], upcomingDepartures: [],
        todayDepartures: [{ id: 'b1', bookingCode: 'VOYA-1', serviceDate: '2026-10-31', time: '09:00', pax: 4, status: 'CONFIRMED', product: 'Tea walk', option: 'Shared', meetingPoint: 'Main gate', manifestUrl: '/api/vendor/manifest/export.csv?serviceDate=2026-10-31' }],
      } as never;
      if (path === '/dashboard/bookings-trend') return { days: [{ date: '2026-10-31', bookings: 1, guests: 4, revenue: 1200 }] } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerDashboard greetingName="Savio Fernandes" businessName="Goa Coastal Excursions LLP" />);

    await waitFor(() => expect(screen.getByText('Tea walk')).toBeInTheDocument());
    expect(screen.getByRole('heading', { name: /Savio$/ })).toBeInTheDocument();
    expect(screen.getByText(/Goa Coastal Excursions LLP/)).toBeInTheDocument();
    expect(screen.getByText(/You receive ·/)).toBeInTheDocument();
    expect(screen.getByText('+12% vs same period last month')).toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
    expect(screen.getByText('guests booked')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /3 new reviews to reply to/ })).toHaveAttribute('href', '/vendor/reviews');
    expect(screen.getByText('Average rating this month: 4.6')).toBeInTheDocument();
    expect(screen.getByText('Today’s departures')).toBeInTheDocument();
    const manifestDownload = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['bookingCode\nVOYA-1']));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:manifest'), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Download manifest' }));
    await waitFor(() => expect(manifestDownload).toHaveBeenCalledWith('/vendor/manifest/export.csv?serviceDate=2026-10-31'));
    expect(screen.getByText('Bookings, last 14 days')).toBeInTheDocument();
    expect(screen.getByTitle('31 Oct 2026: 1 bookings')).toBeInTheDocument();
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
    expect(await screen.findByRole('button',{name:/Guest manifest.*Generate report/})).toBeEnabled();
    expect(screen.queryByRole('button',{name:/Payout statement.*Generate report/})).not.toBeInTheDocument();
    expect(screen.queryByText('Private finance report')).not.toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'Schedule report'})).not.toBeInTheDocument();
    expect(screen.getByLabelText('Reply to Maya')).toBeDisabled();
    expect(request).not.toHaveBeenCalledWith('/vendor/report-schedules');
  });
  it('allows finance reports without requesting catalogue reviews or owner-only schedules',async()=>{
    const request=vi.spyOn(api,'request').mockImplementation(async(path)=>{
      if(path==='/vendor/report-capabilities')return {allowedTypes:['BOOKINGS','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','CANCELLATIONS'],canSchedule:false,canReply:false} as never;
      if(path==='/vendor/reports')return [] as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerReportsPage />);
    expect(await screen.findByRole('button',{name:/Payout statement.*Generate report/})).toBeEnabled();
    expect(screen.queryByRole('button',{name:/Product report.*Generate report/})).not.toBeInTheDocument();
    expect(screen.queryByRole('heading',{name:'Reviews to reply to'})).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith('/vendor/reviews');
    expect(request).not.toHaveBeenCalledWith('/vendor/report-schedules');
  });
  it('fails closed if report permissions cannot be loaded',async()=>{
    vi.spyOn(api,'request').mockRejectedValue(new Error('Permissions unavailable'));
    render(<PartnerReportsPage />);
    expect(await screen.findByText('Permissions unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:/Generate report/})).not.toBeInTheDocument();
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
    expect(await screen.findByRole('button', { name: /Payout statement.*Generate report/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Commission invoices.*Generate report/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule report' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Payout statement.*Generate report/ }));
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });

  it('queues a report first and downloads only after it is ready', async () => {
    const report = { id: 'report-1', name: 'Products report', type: 'PRODUCTS', format: 'CSV', createdAt: '2026-11-04T10:00:00.000Z', status: 'READY', downloadUrl: '/api/vendor/reports/report-1/download' };
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/vendor/reports' && options?.method === 'POST') return report as never;
      if (path === '/vendor/reports') return [report] as never;
      if (path === '/vendor/report-capabilities') return { allowedTypes: ['BOOKINGS','GUEST_MANIFEST','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','PRODUCTS','PRODUCT_PERFORMANCE','REVIEWS','CANCELLATIONS'], canSchedule: true, canReply: true } as never;
      if (path === '/vendor/report-schedules') return { items: [], deliveryAvailable: false } as never;
      if (path === '/vendor/reviews') return [] as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    const download = vi.spyOn(api, 'blob').mockResolvedValue(new Blob(['csv data'], { type: 'text/csv' }));
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:report'), revokeObjectURL: vi.fn() });
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    render(<PartnerReportsPage />);
    expect(await screen.findByLabelText('Date range')).toHaveValue('THIS_MONTH');
    expect(screen.queryByLabelText('Report date from')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Product report/ }));

    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/reports', expect.objectContaining({ method: 'POST' })));
    expect(request).toHaveBeenCalledWith('/vendor/reports', expect.objectContaining({ method: 'POST', body: expect.stringMatching(/"from":"\d{4}-\d{2}-01".*"to":"\d{4}-\d{2}-\d{2}"/) }));
    expect(download).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/vendor/reports/report-1/download'));
    expect(anchorClick).toHaveBeenCalled();
  });

  it('offers prototype report types and loads persisted review rows for replies', async () => {
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/reports') return [] as never;
      if (path === '/vendor/report-capabilities') return { allowedTypes: ['BOOKINGS','GUEST_MANIFEST','PAYOUTS','COMMISSION_INVOICES','TDS_TCS_CERTIFICATES','PRODUCTS','PRODUCT_PERFORMANCE','REVIEWS','CANCELLATIONS'], canSchedule: true, canReply: true } as never;
      if (path === '/vendor/report-schedules') return { items: [], deliveryAvailable: false } as never;
      if (path === '/vendor/reviews') return [{ id: 'review-1', reviewerName: 'Maya', rating: 5, comment: 'Wonderful guide', reviewedAt: '2026-11-03T10:00:00Z', productName: 'Sunrise Trek', source: 'MARKETPLACE', vendorReply: null }] as never;
      if (path === '/vendor/reviews/review-1/reply') return {} as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerReportsPage />);
    const reportSelect = await screen.findByLabelText('Report');
    expect(within(reportSelect).getByRole('option', { name: 'Commission invoices' })).toBeInTheDocument();
    expect(within(reportSelect).getByRole('option', { name: 'TDS & TCS certificates' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Reviews.*Generate report/ })).toBeEnabled();
    expect(await screen.findByText(/New schedules will be saved paused/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Schedule report' })).toBeEnabled();
    expect(await screen.findByText('Wonderful guide')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reply' })).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Reply to Maya' }), { target: { value: 'Thank you for joining us!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/reviews/review-1/reply', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ vendorReply: 'Thank you for joining us!' }) })));
    expect(screen.getByText(/Conversion is bookings divided by views/)).toBeInTheDocument();
  });
});

describe('Partner Hub notification preferences', () => {
  it('shows product-review email as connected while its unsupported channels remain labelled', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/team') return { members: [], invitations: [] } as never;
      if (path === '/vendor/outlets') return { outlets: [] } as never;
      if (path === '/vendor/notification-preferences') return { reviewEmail: true, reviewWhatsapp: true, reviewSms: true, delivery: { reviewEmail: true, reviewWhatsapp: false, reviewSms: false } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerSettingsPage />);
    const email = await screen.findByRole('checkbox', { name: 'Product review via Email' });
    await waitFor(() => expect(email.closest('td')).not.toHaveTextContent('Not connected'));
    expect(email).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Product review via Whatsapp' }).closest('td')).toHaveTextContent('Not connected');
    expect(screen.getByRole('checkbox', { name: 'Product review via Sms' }).closest('td')).toHaveTextContent('Not connected');
  });
  it('shows document expiry email as connected while unavailable channels stay labelled', async () => {
    vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/vendor/team') return { members: [], invitations: [] } as never;
      if (path === '/vendor/outlets') return { outlets: [] } as never;
      if (path === '/vendor/notification-preferences') return { documentExpiryEmail: true, documentExpiryWhatsapp: true, documentExpirySms: true, delivery: { documentExpiryEmail: true, documentExpiryWhatsapp: false, documentExpirySms: false } } as never;
      throw new Error(`Unexpected request: ${path}`);
    });
    render(<PartnerSettingsPage />);
    const email = await screen.findByRole('checkbox', { name: 'Document expiry via Email' });
    await waitFor(() => expect(email.closest('td')).not.toHaveTextContent('Not connected'));
    expect(email).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Document expiry via Whatsapp' }).closest('td')).toHaveTextContent('Not connected');
    expect(screen.getByRole('checkbox', { name: 'Document expiry via Sms' }).closest('td')).toHaveTextContent('Not connected');
  });
  it('shows the one-time join link returned by the invitation API', async () => {
    const inviteToken = 'A'.repeat(43);
    const request = vi.spyOn(api, 'request').mockImplementation(async (path, options) => {
      if (path === '/vendor/team' || path === '/vendor/team/invitations' && options?.method !== 'POST') return { members: [], invitations: [] } as never;
      if (path === '/vendor/team/invitations' && options?.method === 'POST') return { inviteToken } as never;
      if (path === '/vendor/notification-preferences') return { bookingEmail: true, bookingWhatsapp: true, bookingSms: true, cancellationEmail: true, cancellationWhatsapp: true, cancellationSms: true, payoutEmail: true, payoutWhatsapp: true, payoutSms: true, documentExpiryEmail: true, documentExpiryWhatsapp: true, documentExpirySms: true, reviewEmail: true, reviewWhatsapp: true, reviewSms: true, delivery: {} } as never;
      throw new Error(`Unexpected request: ${path}`);
    });

    render(<PartnerSettingsPage />);
    expect(screen.queryByLabelText('Team member email')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Invite team member' }));
    fireEvent.change(await screen.findByLabelText('Team member email'), { target: { value: 'ops@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

    const inviteLink = await screen.findByRole('textbox', { name: 'Team invitation link' });
    expect((inviteLink as HTMLInputElement).value).toContain(`/register?teamInvite=${inviteToken}`);
    expect(screen.queryByLabelText('Team member email')).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/vendor/team/invitations', expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'ops@example.com', role: 'VIEWER', outletIds: [] }) }));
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

    const bookingEmail = await screen.findByRole('checkbox', { name: 'Booking updates via Email' });
    expect(bookingEmail).toBeEnabled();
    expect(screen.getAllByText('Not connected').length).toBeGreaterThan(0);
    fireEvent.click(bookingEmail);

    await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/notification-preferences', expect.objectContaining({ method: 'PATCH' })));
    const patch = request.mock.calls.find(([path, options]) => path === '/vendor/notification-preferences' && options?.method === 'PATCH');
    expect(JSON.parse(String(patch?.[1]?.body))).toMatchObject({ bookingEmail: false });
  });
});
import { selectDate } from '../test/selectDate';
