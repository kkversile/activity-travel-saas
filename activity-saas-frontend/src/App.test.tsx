import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { adminPageForRole, agentCanBook, agentPageFromPath } from './App';
import { api } from './api';
import { partnerHubCountsFromDashboard } from './layouts/vendorNavigation';

describe('account navigation', () => {
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  afterEach(() => {
    cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    HTMLElement.prototype.scrollIntoView = originalScroll;
    api.setToken(null); window.history.replaceState({}, '', '/');
  });

  it('keeps the standalone registration link and its route back to sign-in', async () => {
    api.setToken(null); window.history.replaceState({}, '', '/register#partner-account');
    const scroll = vi.fn(); HTMLElement.prototype.scrollIntoView = scroll;
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    vi.spyOn(api, 'request').mockResolvedValue({ items: [{ id: 'day-tours', label: 'Day tours', sortOrder: 1 }] } as never);
    const login = vi.spyOn(api, 'login');
    render(<App />);

    expect(window.location.pathname).toBe('/register');
    expect(screen.getByRole('heading', { name: 'Become a Voya partner' })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Day tours' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to registration' })).toHaveAttribute('href', '#partner-account');
    expect(window.location.hash).toBe('#partner-account');
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
    expect(document.activeElement).toBe(document.getElementById('partner-account'));

    scroll.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Log in' })[0]);
    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('dialog', { name: 'Welcome to Partner Hub' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#partner-account');
    expect(scroll).not.toHaveBeenCalled();
    expect(login).not.toHaveBeenCalled();
  });

  it.each([
    ['/admin/developer-notes', 'SUPER_ADMIN', 'OWNER', 'Developer notes'],
    ['/agent/settings', 'TRAVEL_AGENT', 'OWNER', 'Business profile & team'],
    ['/vendor/bookings', 'VENDOR', 'CHECK_IN', 'Today’s guest list'],
  ] as const)('loads the appropriate authenticated workspace at %s', async (path, role, organizationRole, heading) => {
    window.history.replaceState({}, '', path + '?keep=1#details');
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    api.setToken('fixture-token');
    vi.spyOn(api, 'canResume', 'get').mockReturnValue(true);
    vi.spyOn(api, 'request').mockImplementation(async url => {
      if (url === '/auth/me') return { id: 'workspace-user', email: 'vendor@fixtures.invalid', role, organizationRole } as never;
      throw new Error('No workspace data in this fixture');
    });

    render(<App />);

    expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(path + '?keep=1#details');
  });

  it('opens one registration popup from the hero and fixed header without changing the page', async () => {
    window.history.replaceState({}, '', '/#activity-safaris');
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    vi.spyOn(api, 'request').mockResolvedValue({ items: [{ id: 'day-tours', label: 'Day tours', sortOrder: 1 }] } as never);
    render(<App />);
    scroll.mockClear();

    const header = within(screen.getByRole('link', { name: 'Voya Partner Hub home' }).closest('header')!);
    const createAccount = header.getByRole('button', { name: 'Create account' });
    const listActivity = screen.getByRole('button', { name: 'List your activity' });
    for (const trigger of [listActivity, createAccount]) {
      expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
      expect(trigger).toHaveAttribute('aria-controls', 'partner-registration');
    }
    fireEvent.click(listActivity);
    const registration = screen.getByRole('dialog', { name: 'Become a Voya partner' });
    expect(await within(registration).findByRole('option', { name: 'Day tours' })).toBeInTheDocument();
    fireEvent.change(within(registration).getByLabelText('Your full name'), { target: { value: 'Tour Operator' } });
    fireEvent.click(within(registration).getByRole('button', { name: 'Close registration' }));
    expect(registration).not.toBeVisible();

    fireEvent.click(createAccount);
    expect(screen.getByRole('dialog', { name: 'Become a Voya partner' })).toBe(registration);
    expect(within(registration).getByLabelText('Your full name')).toHaveValue('Tour Operator');
    fireEvent.click(within(registration).getByRole('button', { name: 'Log in' }));
    expect(registration).not.toBeVisible();
    const signIn = screen.getByRole('dialog', { name: 'Welcome to Partner Hub' });
    fireEvent.click(within(signIn).getByRole('button', { name: 'Create account' }));
    expect(signIn).not.toBeVisible();
    expect(registration).toBeVisible();
    fireEvent(registration, new Event('cancel', { cancelable: true }));
    expect(registration).not.toBeVisible();
    expect(window.location.pathname).toBe('/');
    expect(window.location.hash).toBe('#activity-safaris');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('opens the public category guide directly and keeps the vendor action available', () => {
    api.setToken(null);
    window.history.replaceState({}, '', '/#explore-activities');
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render(<App />);

    expect(screen.getByRole('link', { name: 'Explore Activities' })).toHaveAttribute('href', '#explore-activities');
    const activityGuide = screen.getByRole('region', { name: 'Explore activities' });
    expect(document.activeElement).toBe(activityGuide);
    for (const name of ['Water sports', 'Ziplining', 'Paragliding', 'Safaris', 'Kayaking', 'Off-road rides', 'Trekking']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(within(activityGuide).getByText('Whitewater rafting')).toBeVisible();
    expect(within(activityGuide).getByText('Walking safaris')).toBeVisible();
    expect(screen.getByRole('button', { name: 'List your activity' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go to sign-in' })).not.toBeInTheDocument();
    const slideshow = screen.getByRole('region', { name: 'Find your next adventure' });
    expect(activityGuide.previousElementSibling).toBe(screen.getByRole('heading', { level: 1 }).closest('section'));
    expect(slideshow.previousElementSibling).toBe(activityGuide);
  });

  it('matches the hero copy to playback and restores the opening copy as the reel loops', () => {
    api.setToken(null);
    window.history.replaceState({}, '', '/');
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    const { container } = render(<App />);
    const video = container.querySelector('video')!;
    const headline = () => screen.getByRole('heading', { level: 1 });

    expect(headline()).toHaveTextContent('Go paragliding.');
    fireEvent.timeUpdate(video, { target: { currentTime: 4 } });
    expect(headline()).toHaveTextContent('Ride the rapids.');
    fireEvent.timeUpdate(video, { target: { currentTime: 8 } });
    expect(headline()).toHaveTextContent('Zipline through the trees.');
    fireEvent.timeUpdate(video, { target: { currentTime: 12 } });
    expect(headline()).toHaveTextContent('Take the off-road route.');
    fireEvent.timeUpdate(video, { target: { currentTime: 15 } });
    expect(headline()).toHaveTextContent('Go on a wildlife safari.');
    fireEvent.seeked(video, { target: { currentTime: 0 } });
    expect(headline()).toHaveTextContent('Go paragliding.');
  });

  it('focuses the matching activity when the homepage opens from a slideshow deep link', () => {
    window.history.replaceState({}, '', '/#activity-rafting');
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render(<App />);

    const activity = screen.getByRole('article', { name: 'Water sports' });
    expect(document.activeElement).toBe(activity);
    expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' });
    expect(within(activity).getByText('Whitewater rafting')).toBeVisible();
  });

  it('switches the fixed header appearance as the hero passes underneath it', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render(<App />);

    const header = screen.getByRole('link', { name: 'Voya Partner Hub home' }).closest('header')!;
    const hero = screen.getByRole('heading', { level: 1 }).closest('section')!;
    const bounds = vi.spyOn(hero, 'getBoundingClientRect');
    vi.spyOn(header, 'offsetHeight', 'get').mockReturnValue(96);

    bounds.mockReturnValue({ bottom: 700 } as DOMRect);
    fireEvent.scroll(window);
    expect(header).toHaveAttribute('data-past-hero', 'false');

    bounds.mockReturnValue({ bottom: 90 } as DOMRect);
    fireEvent.scroll(window);
    expect(header).toHaveAttribute('data-past-hero', 'true');

    bounds.mockReturnValue({ bottom: 700 } as DOMRect);
    fireEvent.scroll(window);
    expect(header).toHaveAttribute('data-past-hero', 'false');
  });

  it('opens the shared sign-in dialog from the header without changing the activity link', () => {
    window.history.replaceState({}, '', '/#activity-safaris');
    HTMLElement.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    render(<App />);

    const header = within(screen.getByRole('link', { name: 'Voya Partner Hub home' }).closest('header')!);
    const login = header.getByRole('button', { name: 'Log in' });
    expect(login).toHaveAttribute('aria-controls', 'partner-account');
    expect(header.getByRole('button', { name: 'Create account' })).toBeVisible();
    fireEvent.click(login);

    const popup = screen.getByRole('dialog', { name: 'Welcome to Partner Hub' });
    expect(within(popup).getByRole('button', { name: 'Log in with OTP instead' })).toBeVisible();
    expect(window.location.hash).toBe('#activity-safaris');
    fireEvent.click(within(popup).getByRole('button', { name: 'Close sign-in' }));
    expect(popup).not.toBeVisible();
    expect(window.location.hash).toBe('#activity-safaris');
  });
});

describe('admin route authorization', () => {
  it('keeps Admin Users available only to Super Admin', () => {
    expect(adminPageForRole('/admin/users', 'SUPER_ADMIN')).toBe('users');
    expect(adminPageForRole('/admin/users', 'ADMIN')).toBe('dashboard');
  });

  it('keeps platform Configuration available only to Super Admin', () => {
    expect(adminPageForRole('/admin/settings', 'SUPER_ADMIN')).toBe('settings');
    expect(adminPageForRole('/admin/settings', 'ADMIN')).toBe('dashboard');
  });

  it('maps Agent modules to stable browser routes', () => {
    expect(agentPageFromPath('/agent/marketplace')).toBe('marketplace');
    expect(agentPageFromPath('/agent/bookings')).toBe('bookings');
  });

  it('keeps Agent Viewer read-only in the console', () => {
    expect(agentCanBook('VIEWER')).toBe(false);
    expect(agentCanBook('FINANCE')).toBe(false);
    expect(agentCanBook('OWNER')).toBe(true);
    expect(agentCanBook('CATALOGUE')).toBe(true);
    expect(agentCanBook('OPERATIONS')).toBe(true);
  });
});

describe('vendor navigation counts', () => {
  it('counts actionable bookings, rejected listings, expiry alerts and unanswered reviews', () => {
    const summary = {
      vendorActionRequiredBookings: 2,
      pendingBookings: 5,
      draftListings: 7,
      rejectedListings: 1,
      expiredDocuments: 1,
      documentsExpiring: 2,
      reviewsToReply: 4,
    };
    expect(partnerHubCountsFromDashboard(summary)).toEqual({ bookings: 2, products: 1, kyc: 3, reviews: 4 });
    expect(partnerHubCountsFromDashboard({ ...summary, vendorActionRequiredBookings: 0 }).bookings).toBe(0);
  });

  it('uses the aggregate booking count only for older summary responses', () => {
    expect(partnerHubCountsFromDashboard({ pendingBookings: 4 })).toEqual({ bookings: 4, products: 0, kyc: 0, reviews: 0 });
  });
});
