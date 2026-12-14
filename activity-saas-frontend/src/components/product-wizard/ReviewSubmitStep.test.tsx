import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type Product, type ProductReadiness, type ProductRevision } from '../../api';
import ReviewSubmitStep, { submissionHints } from './ReviewSubmitStep';
import ExperienceWizardModal from './ExperienceWizardModal';
import { emptyFulfilmentForm, emptyRevisionForm, type FulfilmentForm } from './types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function readinessFixture(): ProductReadiness {
  const ready = () => ({ ready: true, reasonCodes: [] });
  return {
    productId: 'product-42', revisionId: 'draft-42', ready: true, reasonCodes: [], evaluatedAt: '2026-11-14T12:00:00Z', distributionReady: true, distributionReasonCodes: [],
    sections: {
      basicInfo: ready(), experience: ready(), mediaFulfilment: ready(), options: ready(), rates: ready(),
      availability: ready(), policies: ready(), voucher: ready(), distribution: ready(),
    },
  };
}

function renderReview(readiness: ProductReadiness, mode: FulfilmentForm['mode'] = 'AUTO', saveResult = true) {
  const request = vi.spyOn(api, 'request').mockResolvedValue(readiness);
  const onNavigate = vi.fn();
  const onSaveDraft = vi.fn(async () => saveResult);
  const onRefresh = vi.fn(async () => undefined);
  render(<ReviewSubmitStep
    snapshot={{
      product: { id: 'product-42', tenantId: 'vendor-42', productCode: 'ACT-42', status: 'DRAFT' },
      revision: { id: 'draft-42', status: 'DRAFT' } as ProductRevision,
      variants: [], schedules: [],
    }}
    locked={false}
    revisionForm={{ ...emptyRevisionForm }}
    fulfilment={{ ...emptyFulfilmentForm, mode }}
    onNavigate={onNavigate}
    onRevisionChange={vi.fn()}
    onFulfilmentChange={vi.fn()}
    onSaveDraft={onSaveDraft}
    onRefresh={onRefresh}
    onError={vi.fn()}
  />);
  return { request, onNavigate, onSaveDraft, onRefresh };
}

it('opens the submitted revision in the five vendor steps without vendor-only requests or writes', async () => {
  const revision: ProductRevision = {
    id: 'draft-42', status: 'UNDER_REVIEW', versionNumber: 2, productName: 'Lake boating', type: 'ACTIVITY', subType: 'BOATING',
    cityName: 'Kochi', stateName: 'Kerala', countryName: 'India', description: 'Boat trip', highlights: [], channels: ['WEBSITE_APP'], labels: [],
    sourcePayload: { singleProductSpec: true, editorVersion: 2 },
  };
  const product: Product = {
    id: 'product-42', tenantId: 'vendor-42', productCode: 'ACT-42', status: 'DRAFT',
    revisions: [{ ...revision, id: 'other', productName: 'Unsubmitted', status: 'DRAFT' }, revision], variants: [],
  };
  const request = vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path === '/products/product-42') return product as never;
    if (path.endsWith('/readiness')) return readinessFixture() as never;
    if (path.endsWith('/prices-availability')) return { options: [] } as never;
    if (path === '/product-entry/reference') return { destinations: [] } as never;
    return [] as never;
  });
  const reviewActions = { onPublish: vi.fn(), onReject: vi.fn() };
  render(<ExperienceWizardModal product={product} preferredRevisionId={revision.id} adminContext viewOnly
    vendorNameOverride="Lake Tours" reviewActions={reviewActions} onDone={vi.fn()} onChanged={vi.fn()} />);
  const nav = within(await screen.findByRole('navigation', { name: 'Experience setup steps' }));
  const steps = nav.getAllByRole('button');
  expect(steps.map(button => button.textContent)).toEqual(['Basics', 'Details & photos', 'Rate plans & pricing', 'Rates & availability', 'Policies & submit']);
  expect(screen.getByDisplayValue('Lake boating')).toBeDisabled();
  expect(screen.getByLabelText('Location')).toBeDisabled();
  expect(screen.getByText('Languages your staff or guide speak')).toBeVisible();
  expect(screen.queryByText('With guide')).toBeNull();
  expect(screen.getByText('Website & app')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Preview listing' }));
  expect(screen.getByRole('complementary', { name: 'Your experience preview' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Hide preview' }));
  expect(screen.queryByRole('complementary', { name: 'Your experience preview' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next →' }));
  expect(steps[1]).toHaveAttribute('aria-current', 'step');
  expect(await screen.findByText(/Short summary/, { selector: 'label, span' })).toBeInTheDocument();
  expect(screen.queryByText('Improve with AI')).toBeNull();
  fireEvent.click(steps[2]);
  expect(await screen.findByText('No active rate plans for this revision.')).toBeVisible();
  fireEvent.click(steps[3]);
  expect(await screen.findByText('This product has no scheduled rate plans.')).toBeVisible();
  expect(screen.queryByText(/Skip, use normal prices/)).toBeNull();
  fireEvent.click(steps[4]);
  expect(await screen.findByLabelText('Fulfilment mode')).toBeDisabled();
  expect(screen.queryByRole('button', { name: /Save draft|Submit for review|Save fulfilment/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled();
  expect(reviewActions.onPublish).not.toHaveBeenCalled();
  expect(reviewActions.onReject).not.toHaveBeenCalled();
  expect(request.mock.calls.filter(([path, options]) => (options?.method || 'GET') !== 'GET' ||
    ['/vendor/profile', '/vendor/visitor-pricing-settings', '/vendor/locations/saved'].some(prefix => path.startsWith(prefix)))).toEqual([]);
});

describe('Vendor review footer', () => {
  it('shows only submission blockers above the action, tracks edits, and enables it after a successful check', async () => {
    const draft: ProductRevision = {
      id: 'draft-42', status: 'DRAFT', versionNumber: 1, productName: 'Lake boating', type: 'ACTIVITY', subType: 'BOATING',
      cityName: 'Kochi', stateName: 'Kerala', countryName: 'India', description: '', highlights: [], channels: [], labels: [],
      sourcePayload: { singleProductSpec: true, editorVersion: 2 },
    };
    const product: Product = { id: 'product-42', tenantId: 'vendor-42', productCode: 'ACT-42', status: 'DRAFT', revisions: [draft], variants: [] };
    let readiness = readinessFixture();
    readiness.ready = false;
    readiness.reasonCodes = ['FULFILMENT_POLICY_MISSING', 'COVER_IMAGE_MISSING'];
    readiness.sections.mediaFulfilment = { ready: false, reasonCodes: readiness.reasonCodes };
    readiness.sections.distribution = { ready: false, reasonCodes: ['CHANNEL_PRODUCT_NOT_MAPPED'] };
    let fail = false;
    const request = vi.spyOn(api, 'request').mockImplementation(async (path) => {
      if (path === '/products/product-42') return product as never;
      if (path === '/products/product-42/readiness') {
        if (fail) throw new Error('Offline');
        return readiness as never;
      }
      if (path.endsWith('/activity-content-settings')) return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
      return [] as never;
    });
    render(<ExperienceWizardModal fullPage product={product} initialStep={9} onDone={vi.fn()} onChanged={vi.fn()} />);
    const submit = await screen.findByRole('button', { name: 'Submit for review' });
    const footer = within(submit.closest('footer')!);
    expect(submit).toBeDisabled();
    await waitFor(() => expect(submit).toHaveAccessibleDescription(/fulfilment mode.*operations contact name.*operations email.*operations phone.*emergency phone.*Cover image is missing/i));
    expect(footer.getByRole('status')).not.toHaveTextContent('Agent Marketplace');
    expect(footer.getByRole('status').compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const refresh = screen.getByRole('button', { name: 'Refresh readiness' });
    fail = true;
    fireEvent.click(refresh);
    await waitFor(() => expect(submit).toHaveAccessibleDescription(/Unable to check this draft/));
    expect(submit).toBeDisabled();
    fail = false;
    readiness = readinessFixture();
    fireEvent.click(refresh);
    const confirmation = await screen.findByLabelText(/I confirm that the listing/);
    await waitFor(() => expect(confirmation).toBeEnabled());
    expect(submit).toBeDisabled();
    fireEvent.click(confirmation);
    await waitFor(() => expect(submit).toBeEnabled());
    expect(submit).not.toHaveAttribute('aria-describedby');
    expect(footer.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText('Fulfilment mode'), { target: { value: 'AUTO' } });
    expect(submit).toBeDisabled();
    expect(submit).toHaveAccessibleDescription(/operations contact name/);
    expect(footer.getByRole('status')).not.toHaveTextContent('fulfilment mode');
    expect(request.mock.calls.some(([path]) => path.endsWith('/submit'))).toBe(false);
  });

  it('distinguishes unsaved changes from saved checks without listing optional fields', () => {
    const valid: FulfilmentForm = { ...emptyFulfilmentForm, mode: 'AUTO', operationsContactName: 'Staff',
      operationsContactEmail: 'staff@example.org', operationsContactPhone: '9123456789', emergencyContactPhone: '9988776655' };
    expect(submissionHints({ ready: false, reasonCodes: ['DESCRIPTION_LENGTH', 'EXPERIENCE_DESCRIPTION_MISSING'] }, false, valid))
      .toEqual(['Write a full description of at least 100 characters.']);
    expect(submissionHints('checking', false, valid)).toEqual(['Checking your draft…']);
    expect(submissionHints(readinessFixture(), true, valid)[0]).toContain('Save draft');
    const check = { ready: false, reasonCodes: ['FULFILMENT_CONTACT_INVALID'] };
    expect(submissionHints(check, true, valid)[0]).toContain('Save fulfilment');
    expect(submissionHints(check, false, { ...valid, emergencyContactPhone: '12' })).toEqual(['Complete emergency phone, then select Save fulfilment.']);
  });
});

describe('ReviewSubmitStep fulfilment readiness', () => {
  it.each([true, false])('refreshes canonical setup progress only after a successful fulfilment save (%s)', async saved => {
    const { onSaveDraft, onRefresh } = renderReview(readinessFixture(), 'AUTO', saved);
    await screen.findByText('Ready for submission.');
    fireEvent.click(screen.getByText('Fulfilment settings'));
    fireEvent.click(screen.getByRole('button', { name: 'Save fulfilment' }));
    await screen.findByRole('button', { name: 'Save fulfilment' });
    expect(onSaveDraft).toHaveBeenCalledOnce();
    expect(onRefresh).toHaveBeenCalledTimes(saved ? 1 : 0);
  });
  it('immediately shows required fulfilment settings when no mode is selected', async () => {
    const { request } = renderReview(readinessFixture(), '');

    const summary = screen.getByText('Fulfilment settings · Required before submission');
    expect(summary.closest('details')).toHaveAttribute('open');
    expect(screen.getByRole('combobox', { name: 'Fulfilment mode' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Fulfilment mode' })).toHaveValue('');
    expect(screen.queryByText(/advanced/i)).not.toBeInTheDocument();

    await screen.findByText('Ready for submission.');
    expect(summary.closest('details')).toHaveAttribute('open');
    expect(request).toHaveBeenCalledWith('/products/product-42/readiness');
  });

  it('opens settings for a canonical fulfilment blocker, and Fix reopens them and focuses the mode', async () => {
    const readiness = readinessFixture();
    readiness.ready = false;
    readiness.reasonCodes = ['FULFILMENT_POLICY_MISSING'];
    readiness.sections.mediaFulfilment = { ready: false, reasonCodes: ['FULFILMENT_POLICY_MISSING'] };
    const { onNavigate } = renderReview(readiness);
    const summary = screen.getByText('Fulfilment settings');
    const details = summary.closest('details')!;
    // A locally selected mode does not hide an outstanding canonical blocker.
    expect(details).not.toHaveAttribute('open');

    const reason = await screen.findByText('Fulfilment policy is missing');
    expect(details).toHaveAttribute('open');
    expect(screen.getByRole('combobox', { name: 'Fulfilment mode' })).toHaveValue('AUTO');
    expect(screen.queryByText(/advanced/i)).not.toBeInTheDocument();
    const fulfilmentRow = reason.closest('.review-checklist-row')! as HTMLElement;
    expect(within(fulfilmentRow).getByText('Fulfilment')).toBeInTheDocument();

    fireEvent.click(summary);
    expect(details).not.toHaveAttribute('open');
    expect(screen.getByLabelText('Fulfilment mode')).not.toBeVisible();
    // jsdom has no layout/scroll implementation; focus remains real DOM behavior.
    const scrollIntoView = vi.fn();
    details.scrollIntoView = scrollIntoView;
    fireEvent.click(within(fulfilmentRow).getByRole('button', { name: 'Fix' }));

    expect(details).toHaveAttribute('open');
    expect(screen.getByRole('combobox', { name: 'Fulfilment mode' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Fulfilment mode' })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('leaves unmapped distribution to admin after QC without blocking submission or offering a vendor Fix', async () => {
    const readiness = readinessFixture();
    // Canonical submission readiness excludes this post-QC admin configuration.
    readiness.sections.distribution = { ready: false, reasonCodes: ['CHANNEL_PRODUCT_NOT_MAPPED'] };
    const { onNavigate } = renderReview(readiness);

    await screen.findByText('Ready for submission.');
    const distributionRow = screen.getByText('Channel distribution').closest('.review-checklist-row')! as HTMLElement;
    expect(within(distributionRow).getByText('Product is not connected to the Agent Marketplace')).toBeInTheDocument();
    expect(within(distributionRow).getByText('Configured by admin after approval')).toBeVisible();
    expect(within(distributionRow).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('All required sections are complete. You can submit this draft for review.')).toBeVisible();
    expect(screen.queryByText(/block submission/)).not.toBeInTheDocument();
    expect(screen.getByText('Fulfilment settings').closest('details')).not.toHaveAttribute('open');
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
