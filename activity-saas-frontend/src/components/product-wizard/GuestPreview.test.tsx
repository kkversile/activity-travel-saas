import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { emptyFulfilmentForm, emptyRevisionForm, type WizardSnapshot } from './types';
import GuestPreview from './GuestPreview';
import ReviewSubmitStep from './ReviewSubmitStep';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const snapshot = { product: { id: 'p' }, revision: { id: 'r', status: 'DRAFT', media: [
  { kind: 'IMAGE', fileAssetId: 'cover', rank: 1 }, { kind: 'IMAGE', sourceType: 'AI_GENERATED', fileAssetId: 'ai', rank: 0 },
] }, variants: [], schedules: [] } as unknown as WizardSnapshot;
it('switches departure and category, labels AI images and clears stale quotes', async () => {
  const sessions = [{ choice: 'a', name: 'Morning', start: '10:00', date: '2027-01-01' },
    { choice: 'b', name: 'Afternoon', start: '14:00', date: '2027-01-01' },
    { choice: 'c', name: 'Midday', start: '12:00', date: '2027-01-01' }];
  const request = vi.spyOn(api,'request').mockImplementation(async path => {
    const later = path.endsWith('choice=b');
    return { sessions, selected: later ? 'b' : 'a', prices: [{ ticket: 'ADULT', band: 'indian', amount: '810' },
      { ticket: 'ADULT', band: 'saarc', amount: later ? null : '920', mrp: '980' }], cancellation: 'Refund up to 24 hours before.', amendments: later ? 'No date changes.' : undefined } as never;
  });
  render(<GuestPreview snapshot={snapshot} form={{ ...emptyRevisionForm, productName: 'Walk' }} close={vi.fn()}/>);
  const preview = within(screen.getByRole('dialog'));
  expect(await preview.findByText('₹810')).toBeVisible();
  const choices = preview.getAllByRole('button',{name:/01-01-27/});
  expect(choices.map(button => button.textContent?.split('01-01-27')[0])).toEqual(['Morning','Midday','Afternoon']);
  fireEvent.click(preview.getByText('Date changes'));
  expect(preview.getByText(/Free date changes at least 24 hours/)).toBeVisible();
  expect(preview.getByRole('img')).toHaveAttribute('src',expect.stringContaining('/cover/'));
  fireEvent.click(preview.getByText('AI illustration 2'));
  expect(preview.getByText('AI-generated illustration')).toBeVisible();
  fireEvent.click(preview.getByText(/SAARC/));
  expect(preview.getByText('₹920')).toBeVisible();
  fireEvent.click(preview.getByText(/Afternoon/));
  expect(await preview.findByText('Selling price unavailable')).toBeVisible();
  expect(preview.getByText('No date changes.')).toBeInTheDocument();
  expect(preview.queryByText('₹920')).toBeNull();
  expect(request.mock.calls.every(([,init]) => !init?.method)).toBe(true);
});

it('routes a targeted SAARC error and blocks confirmation until ready', async () => {
  const issue = { variantId: 'v2', code: 'RP-02', name: 'Noon', from: '2027-01-01', band: 'saarc',
    ticket: 'CHILD', field: 'mrp', message: 'Enter the child MRP.' };
  const ready = { ready: true, reasonCodes: [] };
  const rates = { ready: false, reasonCodes: ['VISITOR_PRICES_MISSING'], details: { visitorIssues: [issue] } };
  vi.spyOn(api, 'request').mockResolvedValue({ ...rates, sections: { basicInfo: ready, experience: ready, mediaFulfilment: ready,
    options: ready, rates, availability: ready, policies: ready, voucher: ready, distribution: ready } });
  const fix = vi.fn();
  render(<ReviewSubmitStep snapshot={snapshot} revisionForm={emptyRevisionForm} locked={false} singleProduct editorV2
    fulfilment={emptyFulfilmentForm} onNavigate={vi.fn()} onPriceFix={fix} onConfirm={vi.fn()}
    onRevisionChange={vi.fn()} onFulfilmentChange={vi.fn()} onSaveDraft={vi.fn()} onRefresh={vi.fn()} onError={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button',{name:/Fix RP-02.*SAARC.*child.*MRP/}));
  expect(fix).toHaveBeenCalledWith(issue);
  expect(screen.getByLabelText(/I confirm that/)).toBeDisabled();
  expect(screen.getByText('80%')).toBeVisible();
});
