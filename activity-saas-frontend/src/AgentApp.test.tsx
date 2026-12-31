import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AgentApp from './AgentApp';
import { agentPaths, appPath } from './appRoutes';
import type { AgentSearchContext } from './pages/AgentMarketplace';

vi.mock('./lazyPages', () => ({
  AgentMarketplace: ({ onView, savedView, onSavedViewChange }: {
    onView: (id: string, context: AgentSearchContext, trigger: HTMLElement) => void;
    savedView: boolean;
    onSavedViewChange: (saved: boolean) => void;
  }) => <>
    <h2 id="agent-explore-title" tabIndex={-1}>{savedView ? 'Saved activities' : 'Explore activities'}</h2>
    <div hidden={savedView}><label>Keyword <input defaultValue="" /></label></div>
    <button type="button" onClick={() => onSavedViewChange(!savedView)}>{savedView ? 'Back to marketplace' : 'Saved'}</button>
    <button type="button" onClick={(event) => {
      event.currentTarget.focus();
      onView('garden', { serviceDate: '2027-01-15', travellers: [{ travellerType: 'ADULT', quantity: 2 }] }, event.currentTarget);
    }}>View garden activity</button>
  </>,
  AgentProductView: () => <h2 id="agent-activity-title">Garden activity</h2>,
  AgentDashboardPage: () => <p>Overview contents</p>,
  AgentBookings: () => null,
  AgentFinancePage: () => null,
  AgentReportsPage: () => null,
  AgentSettingsPage: () => null,
  PartnerSupportPage: () => null,
}));

const agent = { email: 'agent@example.com', role: 'TRAVEL_AGENT', tenantId: 'tenant', organizationRole: 'OWNER' as const };

describe('Agent navigation and activity drawer', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', appPath(agentPaths.marketplace));
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  it('keeps the search mounted and restores its activity button on browser Back', async () => {
    render(<AgentApp user={agent} logout={vi.fn()} onChangePassword={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Keyword' });
    fireEvent.change(input, { target: { value: 'garden' } });
    const activity = screen.getByRole('button', { name: 'View garden activity' });
    fireEvent.click(activity);

    expect(screen.getByRole('dialog', { name: 'Garden activity' })).toHaveAttribute('open');
    expect(screen.getByRole('button', { name: 'Close activity' })).toHaveFocus();
    expect(window.location.pathname).toBe(appPath(agentPaths.marketplace));

    window.history.back();

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: 'Keyword' })).toBe(input);
    expect(input).toHaveValue('garden');
    expect(activity).toHaveFocus();
  });

  it('moves keyboard focus to the destination heading on navigation', () => {
    render(<AgentApp user={agent} logout={vi.fn()} onChangePassword={vi.fn()} />);
    fireEvent.click(within(screen.getAllByRole('navigation', { name: 'Agent navigation' })[0]).getByRole('link', { name: 'Overview' }));

    expect(screen.getByRole('heading', { name: 'Overview', level: 1 })).toHaveFocus();
    expect(window.location.pathname).toBe(appPath(agentPaths.dashboard));
  });

  it('deep links and restores the shortlist without losing the underlying marketplace', async () => {
    render(<AgentApp user={agent} logout={vi.fn()} onChangePassword={vi.fn()} />);
    const input = screen.getByRole('textbox', { name: 'Keyword' });
    fireEvent.change(input, { target: { value: 'garden' } });

    fireEvent.click(screen.getByRole('button', { name: /^Saved$/ }));
    expect(window.location.pathname + window.location.hash).toBe(appPath(agentPaths.marketplace) + '#saved');
    expect(screen.getByRole('heading', { name: 'Saved activities', level: 2 })).toHaveFocus();
    expect(screen.queryByRole('textbox', { name: 'Keyword' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View garden activity' }));
    expect(window.location.hash).toBe('#saved');
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Saved activities', level: 2 })).toBeVisible();

    window.history.back();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Explore activities', level: 2 })).toHaveFocus());
    expect(screen.getByRole('textbox', { name: 'Keyword' })).toBe(input);
    expect(input).toHaveValue('garden');

    window.history.forward();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Saved activities', level: 2 })).toHaveFocus());
    fireEvent.click(within(screen.getAllByRole('navigation', { name: 'Agent navigation' })[0]).getByRole('link', { name: 'Marketplace' }));
    expect(window.location.hash).toBe('');
  });
});
