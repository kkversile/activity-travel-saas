import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import OptionsStep from './OptionsStep';
import { emptyFulfilmentForm, emptyRevisionForm } from './types';

afterEach(() => vi.restoreAllMocks());

function OptionsHarness({ onError, editorV2 }: { onError: (message: string) => void; editorV2?: boolean }) {
  const [variants, setVariants] = useState<any[]>([]);
  return <OptionsStep
    snapshot={{ product: { id: 'product-1' } as any, revision: null, variants, schedules: [] }}
    locked={false}
    singleProduct={editorV2}
    editorV2={editorV2}
    revisionForm={{ ...emptyRevisionForm }}
    fulfilment={{ ...emptyFulfilmentForm }}
    onRevisionChange={() => undefined}
    onSaveDraft={async () => true}
    onFulfilmentChange={() => undefined}
    onRefresh={async () => setVariants([{ id: 'variant-1', variantCode: 'OPT-SHARED', name: 'Standard shared', version: 1, status: 'ACTIVE', ticketTypes: [], unitRows: [], ratePlans: [] }])}
    onError={onError}
  />;
}

it('keeps the Infant input focused while typing and persists the ticket settings', async () => {
  const request = vi.spyOn(api, 'request').mockResolvedValue({ id: 'variant-1' } as never);
  render(<OptionsHarness onError={vi.fn()} />);
  fireEvent.change(screen.getByPlaceholderText('OPT-SHARED'), { target: { value: 'OPT-SHARED' } });
  fireEvent.change(screen.getByPlaceholderText('Standard shared'), { target: { value: 'Standard shared' } });
  fireEvent.click(screen.getByRole('button', { name: '+ Add ticket type' }));
  const input = screen.getAllByLabelText('Ticket type')[1];
  input.focus();
  fireEvent.change(input, { target: { value: 'I' } });
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: 'Infant' } });
  fireEvent.change(screen.getAllByLabelText('Age from')[1], { target: { value: '0' } });
  fireEvent.change(screen.getAllByLabelText('Age to')[1], { target: { value: '1' } });
  fireEvent.click(screen.getAllByLabelText('Needs adult')[1]);
  fireEvent.click(screen.getAllByLabelText('Counts capacity')[1]);
  fireEvent.click(screen.getByRole('button', { name: 'Add option' }));

  await waitFor(() => expect(request).toHaveBeenCalledWith('/variants/variant-1/blueprint', expect.objectContaining({ method: 'PUT' })));
  const blueprint = JSON.parse(String(request.mock.calls.find(([path]) => path.endsWith('/blueprint'))?.[1]?.body));
  expect(blueprint.ticketTypes[1]).toEqual({ name: 'Infant', ageFrom: '0', ageTo: '1', needsAdult: true, countsCapacity: false });
});

it('marks one pricing choice as selected and changes the default unit when choosing Boat', () => {
  render(<OptionsHarness onError={vi.fn()} />);
  const person = screen.getByRole('button', { name: /Per person/ });
  const unit = screen.getByRole('button', { name: /Per unit/ });
  expect(person).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(unit);
  expect(unit).toHaveAttribute('aria-pressed', 'true');
  expect(person).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Boat' }));
  expect(screen.getByLabelText('Unit 1', { exact: true })).toHaveValue('BOAT');
  fireEvent.click(person);
  expect(person).toHaveAttribute('aria-pressed', 'true');
  expect(unit).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Units and capacity')).toBeNull();
});

describe('OptionsStep blueprint persistence recovery', () => {
  function showLegacy(plans: any[]) {
    const onError = vi.fn();
    render(<OptionsStep snapshot={{ product: { id: 'p1' } as any, revision: null, variants: [{ id: 'legacy', variantCode: 'SHARED', name: 'Legacy shared', version: 1, status: 'ACTIVE', ratePlans: plans } as any], schedules: [] }} locked={false} revisionForm={{ ...emptyRevisionForm }} fulfilment={{ ...emptyFulfilmentForm }} onRevisionChange={() => undefined} onSaveDraft={async () => true} onFulfilmentChange={() => undefined} onRefresh={async () => undefined} onError={onError} />);
    return onError;
  }
  it('shows inherited booking limits before any price save and in the edit form', () => {
    showLegacy([{ status: 'ACTIVE', minPax: 1, maxPax: 15, cutOffMinutes: 1440 }]);
    expect(screen.getByText('Booking: 1–15 travellers · cutoff 24 hours')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText(/Maximum travellers/)).toHaveValue(15);
    expect(screen.getByLabelText(/Booking cutoff \(hours\)/)).toHaveValue(24);
  });
  it('explains varying plans and preserves unset limits when editing only the name', async () => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({ version: 2, ticketTypes: [], unitRows: [] } as never);
    const onError = showLegacy([{ status: 'ACTIVE', minPax: 1, maxPax: 15, cutOffMinutes: 1440 }, { status: 'ACTIVE', minPax: 1, maxPax: 30, cutOffMinutes: 0 }]);
    expect(screen.getByText(/Booking limits vary by rate plan/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText(/Maximum travellers/)).toHaveValue(null);
    fireEvent.change(screen.getByPlaceholderText('Standard shared'), { target: { value: 'Renamed shared' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save option' }));
    await waitFor(() => expect(request.mock.calls.some(([path]) => path === '/variants/legacy')).toBe(true));
    const body = JSON.parse(String(request.mock.calls.find(([path]) => path === '/variants/legacy')?.[1]?.body));
    expect(body).not.toHaveProperty('maxPax'); expect(body).not.toHaveProperty('cutOffMinutes'); expect(onError).not.toHaveBeenCalled();
  });
  it.each([1, 30, 90])('preserves an inherited %s minute cutoff when saving the option name', async minutes => {
    const request = vi.spyOn(api, 'request').mockResolvedValue({ version: 2, ticketTypes: [], unitRows: [] } as never);
    const onError = showLegacy([{ status: 'ACTIVE', minPax: 1, maxPax: 15, cutOffMinutes: minutes }]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText(/Booking cutoff \(hours\)/)).toHaveValue(minutes / 60);
    fireEvent.change(screen.getByPlaceholderText('Standard shared'), { target: { value: 'Renamed shared' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save option' }));
    await waitFor(() => expect(request.mock.calls.some(([path]) => path === '/variants/legacy')).toBe(true));
    const body = JSON.parse(String(request.mock.calls.find(([path]) => path === '/variants/legacy')?.[1]?.body));
    expect(body.cutOffMinutes).toBe(minutes); expect(onError).not.toHaveBeenCalled();
  });
  it('rejects cutoff values finer than one minute before saving', () => {
    const request = vi.spyOn(api, 'request');
    const onError = showLegacy([{ status: 'ACTIVE', minPax: 1, maxPax: 15, cutOffMinutes: 30 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText(/Booking cutoff \(hours\)/), { target: { value: '0.001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save option' }));
    expect(onError).toHaveBeenCalledWith('Booking cutoff must be 0 hours or more, in whole-minute increments.');
    expect(request).not.toHaveBeenCalled();
  });
  it('focuses blank V2 ticket names before saving and clears row errors when fixed', async () => {
    const onError = vi.fn();
    const request = vi.spyOn(api, 'request')
      .mockResolvedValueOnce({ id: 'variant-1', version: 1 } as never)
      .mockResolvedValueOnce({} as never);
    render(<OptionsHarness onError={onError} editorV2 />);
    fireEvent.change(screen.getByPlaceholderText('OPT-SHARED'), { target: { value: 'RP-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Rate plan name *' }), { target: { value: 'Standard shared' } });
    fireEvent.change(screen.getByLabelText('Duration *'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Venue address *'), { target: { value: 'Visitor centre' } });
    fireEvent.change(screen.getByLabelText('Venue latitude'), { target: { value: '10.089' } });
    fireEvent.change(screen.getByLabelText('Venue longitude'), { target: { value: '77.059' } });
    expect(screen.getByPlaceholderText('No upper age limit')).toHaveValue(null);
    const add = screen.getByRole('button', { name: '+ Add ticket type' });
    fireEvent.click(add);
    fireEvent.click(add);
    const [, childName, unusedName] = screen.getAllByPlaceholderText('Child');
    fireEvent.change(childName, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create rate plan' }));
    expect(request).not.toHaveBeenCalled();
    await waitFor(() => expect(childName).toHaveFocus());
    expect(childName).toHaveAttribute('aria-invalid', 'true');
    expect(unusedName).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByText('Enter a ticket type name or remove this row.')).toHaveLength(2);

    fireEvent.change(childName, { target: { value: 'Child' } });
    expect(childName).not.toHaveAttribute('aria-invalid');
    expect(unusedName).toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(within(unusedName.closest('.option-ticket-row') as HTMLElement).getByRole('button', { name: 'Remove' }));
    expect(screen.queryByText('Enter a ticket type name or remove this row.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create rate plan' }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    const blueprint = JSON.parse(String(request.mock.calls[1][1]?.body));
    expect(blueprint.ticketTypes.map((ticket: { name: string }) => ticket.name)).toEqual(['Adult', 'Child']);
    expect(blueprint.ticketTypes[0].ageTo).toBe('');
    expect(onError).not.toHaveBeenCalled();
  });
  it('retries a failed blueprint save against the created variant instead of creating a duplicate', async () => {
    const onError = vi.fn();
    const request = vi.spyOn(api, 'request')
      .mockResolvedValueOnce({ id: 'variant-1', variantCode: 'OPT-SHARED', name: 'Standard shared', version: 1 } as never)
      .mockRejectedValueOnce(new Error('Blueprint service temporarily unavailable'))
      .mockResolvedValueOnce({ id: 'variant-1', version: 2 } as never)
      .mockResolvedValueOnce({ ticketTypes: [{ id: 'ticket-1', name: 'Adult' }], unitRows: [] } as never);

    render(<OptionsHarness onError={onError} />);
    fireEvent.change(screen.getByPlaceholderText('OPT-SHARED'), { target: { value: 'OPT-SHARED' } });
    fireEvent.change(screen.getByPlaceholderText('Standard shared'), { target: { value: 'Standard shared' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith('Blueprint service temporarily unavailable'));
    expect(screen.getByText('Edit option')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save option' }));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Add option' })).toBeInTheDocument());
    expect(request.mock.calls.filter(([path]) => path === '/products/product-1/variants')).toHaveLength(1);
    expect(request).toHaveBeenCalledWith('/variants/variant-1', expect.objectContaining({ method: 'PATCH' }));
    expect(request.mock.calls.filter(([path]) => path === '/variants/variant-1/blueprint')).toHaveLength(2);
  });
});
