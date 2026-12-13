import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api';
import ExperienceWizardModal from '../components/product-wizard/ExperienceWizardModal';
import AdminProductCreatePanel from './AdminProductCreatePanel';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const vendor = { id: 'vendor-1', name: 'Supplier One', vendorProfile: { defaultSupplierModel: 'NET_RATE' } };
const revision = {
  id: 'revision-1', status: 'DRAFT', productName: 'Test kayak tour', type: 'ACTIVITY', subType: 'ATTRACTION',
  category: 'ATTRACTIONS_LANDMARKS', meetingModel: 'FIXED_MEETING_POINT', channels: ['WEBSITE_APP'],
  sourcePayload: { admin: { rankingBoost: 'PLUS_ONE', internalNote: 'Keep this', approvalMode: 'PUBLISH_DIRECTLY',
    marginOverride: 'CUSTOM_RULE', other: 'preserved' }, editorVersion: 2, singleProductSpec: true },
};
const product = { id: 'product-1', tenantId: 'vendor-1', productCode: 'TA-01', currency: 'INR', status: 'DRAFT', revisions: [revision], variants: [] } as const;
function mockApi(failRule = false) {
  return vi.spyOn(api, 'request').mockImplementation(async path => {
    if (path.startsWith('/admin/product-vendors')) return [vendor] as never;
    if (path === '/admin/products') return { id: revision.id, productId: product.id } as never;
    if (path === '/products/product-1') return product as never;
    if (path === '/product-revisions/revision-1') return revision as never;
    if (path === '/admin/commercial-rules/with-initial-version' && failRule) throw new Error('Rule rejected');
    if (path.startsWith('/vendor/locations/saved?')) return [{ name: 'Lake visit', address: 'Lake', lat: 10, lon: 77 }] as never;
    if (path === '/vendor/activity-categories') return [{ id: 'cat', code: 'ATTRACTIONS_LANDMARKS', name: 'Attractions & landmarks', subcategories: [] }] as never;
    if (path === '/admin/activity-content-settings') return { terms: [], howToRedeem: [], bookingQuestions: [] } as never;
    if (path === '/product-entry/reference') return { destinations: [] } as never;
    if (path.endsWith('/prices-availability')) return { options: [] } as never;
    return [] as never;
  });
}

const button = (name: string) => screen.getByRole('button', { name });
function checkSteps() {
  const steps = within(screen.getByRole('navigation', { name: 'Experience setup steps' })).getAllByRole('button');
  expect(steps.map(step => step.textContent)).toEqual(['Basics', 'Details & photos', 'Rate plans & pricing', 'Rates & availability', 'Policies & submit']);
}
async function fillBasics() {
  const title = await screen.findByLabelText(/Product title/);
  fireEvent.change(title, { target: { value: revision.productName } });
  await screen.findByRole('option', { name: 'Attractions & landmarks' });
  fireEvent.change(screen.getByLabelText(/^Category/), { target: { value: revision.category } });
}

it('opens from vendor detail in the shared wizard and saves the full draft for the selected vendor', async () => {
  const request = mockApi();
  render(<AdminProductCreatePanel onCreated={vi.fn()} initialVendorId={vendor.id} openOnLoad />);
  await fillBasics();
  checkSteps();
  expect(screen.getByLabelText('Vendor')).toHaveValue(vendor.id);
  expect(screen.getByLabelText('Location')).toBeEnabled();
  expect(screen.queryByText('Publish directly')).toBeNull();
  expect(screen.queryByText('Activity name')).toBeNull();
  fireEvent.change(screen.getByLabelText('Ranking boost'), { target: { value: 'PLUS_ONE' } });
  fireEvent.change(screen.getByLabelText('Internal note'), { target: { value: 'Staff only' } });
  fireEvent.click(screen.getByLabelText('API partners'));
  fireEvent.click(button('Save draft'));
  await screen.findByText('Draft saved successfully.');
  const create = request.mock.calls.find(([path]) => path === '/admin/products');
  expect(JSON.parse(String(create?.[1]?.body))).toMatchObject({
    tenantId: vendor.id, productName: revision.productName, category: revision.category,
    rankingBoost: 'PLUS_ONE', internalNote: 'Staff only', approvalMode: 'SEND_TO_QC',
    channels: ['WEBSITE_APP', 'TRAVEL_AGENTS', 'API_PARTNERS'], sourcePayload: { editorVersion: 2, singleProductSpec: true },
  });
  expect(request.mock.calls.some(([path]) => ['/products/drafts', '/vendor/profile', '/vendor/activity-content-settings'].includes(path))).toBe(false);
  expect(screen.queryByLabelText('Vendor')).toBeNull();
  expect(screen.getByLabelText(/Operated by/)).toHaveValue('Supplier One');
});

it('validates the custom margin and creates a product-scoped rule after the first save', async () => {
  const request = mockApi();
  render(<AdminProductCreatePanel onCreated={vi.fn()} canPublishDirectly canManageMargins />);
  fireEvent.click(button('+ Create for a vendor'));
  checkSteps();
  expect(button('Save draft')).toBeDisabled();
  const option = await screen.findByRole('option', { name: 'Supplier One' });
  fireEvent.change(screen.getByLabelText('Vendor'), { target: { value: option.getAttribute('value') } });
  await fillBasics();
  fireEvent.change(screen.getByLabelText('Approval'), { target: { value: 'PUBLISH_DIRECTLY' } });
  fireEvent.change(screen.getByLabelText('Margin override'), { target: { value: 'CUSTOM_RULE' } });
  const percent = screen.getByLabelText('Percent');
  fireEvent.change(percent, { target: { value: '12.12345' } });
  expect(button('Save draft')).toBeDisabled();
  expect(button('Next →')).toBeDisabled();
  fireEvent.change(percent, { target: { value: '12.5' } });
  fireEvent.click(button('Save draft'));
  await screen.findByText(/A different Admin must approve the new margin rule/);
  const create = request.mock.calls.find(([path]) => path === '/admin/products');
  const body = JSON.parse(String(create?.[1]?.body));
  expect(body).toMatchObject({ marginOverride: 'CUSTOM_RULE', approvalMode: 'PUBLISH_DIRECTLY' });
  expect(body).not.toHaveProperty('marginModel');
  const rule = request.mock.calls.find(([path]) => path === '/admin/commercial-rules/with-initial-version');
  expect(JSON.parse(String(rule?.[1]?.body))).toMatchObject({
    rule: { kind: 'VOYA_REVENUE', scopeType: 'PRODUCT', productId: product.id },
    version: { config: { model: 'MARKUP_PERCENT', percent: '12.5' } },
  });
  expect(request.mock.calls.indexOf(create!)).toBeLessThan(request.mock.calls.indexOf(rule!));
});

it('retains the created product even if the independent fixed margin request fails', async () => {
  const request = mockApi(true);
  render(<AdminProductCreatePanel onCreated={vi.fn()} canManageMargins initialVendorId={vendor.id} openOnLoad />);
  await fillBasics();
  fireEvent.change(screen.getByLabelText('Margin override'), { target: { value: 'CUSTOM_RULE' } });
  fireEvent.change(screen.getByLabelText('Margin model'), { target: { value: 'MARKUP_FIXED' } });
  fireEvent.change(screen.getByLabelText('Amount (INR)'), { target: { value: '80' } });
  fireEvent.click(button('Save draft'));
  await screen.findByText(/Product draft saved.*Rule rejected/);
  fireEvent.change(screen.getByLabelText(/Product title/), { target: { value: 'Kayak adventure' } });
  fireEvent.click(button('Save draft'));
  await screen.findByText('Draft saved successfully.');
  expect(request.mock.calls.filter(([path]) => path === '/admin/products')).toHaveLength(1);
  expect(request.mock.calls.filter(([path]) => path === '/admin/commercial-rules/with-initial-version')).toHaveLength(1);
  expect(request).toHaveBeenCalledWith('/product-revisions/revision-1', expect.objectContaining({ method: 'PATCH' }));
});

it('edits Admin settings in place, retains existing permissions and uses the owner agreement for plan pricing', async () => {
  const request = mockApi();
  render(<ExperienceWizardModal product={{ id: product.id } as never} adminContext onDone={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByDisplayValue('Supplier One');
  checkSteps();
  expect(screen.getByLabelText('Internal note')).toHaveValue('Keep this');
  expect(screen.getByLabelText('Ranking boost')).toHaveValue('PLUS_ONE');
  expect(screen.getByLabelText('Margin override')).toHaveValue('CUSTOM_RULE');
  expect(screen.queryByText('Publish directly')).toBeNull();
  fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Lake visit' } });
  fireEvent.click(button('Search'));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/vendor/locations/saved?q=Lake%20visit&vendorId=vendor-1'));
  fireEvent.change(screen.getByLabelText('Ranking boost'), { target: { value: 'PLUS_TWO' } });
  fireEvent.click(screen.getByLabelText('Travel agents'));
  fireEvent.click(button('Save draft'));
  await screen.findByText('Draft saved successfully.');
  const update = request.mock.calls.find(([path]) => path === '/product-revisions/revision-1');
  expect(JSON.parse(String(update?.[1]?.body))).toMatchObject({
    sourcePayload: { editorVersion: 2, admin: { ...revision.sourcePayload.admin, rankingBoost: 'PLUS_TWO', channels: ['WEBSITE_APP', 'TRAVEL_AGENTS'] } },
  });
  expect(request.mock.calls.some(([path]) => ['/admin/products', '/admin/commercial-rules/with-initial-version'].includes(path))).toBe(false);
  fireEvent.click(button('3. Rate plans & pricing'));
  expect(await screen.findByText(/Your agreement · Net rate/)).toBeVisible();
  expect(request).toHaveBeenCalledWith('/admin/product-vendors?vendorId=vendor-1');
  await waitFor(() => expect(screen.getByText(/Rate plan 1/)).toBeVisible());
});
