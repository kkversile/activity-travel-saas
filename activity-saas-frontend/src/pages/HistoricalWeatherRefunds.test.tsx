import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import HistoricalWeatherRefunds from './HistoricalWeatherRefunds';
import { api } from '../api';

const fixture = {id:'r',bookingCode:'AG-test',refundCode:'RF-test',version:1,payment:'Missing',currency:'INR',
  amount:'935',vendorAmount:'850',evidence:'SIMULATE',reason:'Verified QA fixture',weatherReason:'Heavy rain'};
afterEach(()=>vi.restoreAllMocks());

it('previews the selected refund and submits only its evidence type and version',async()=>{
  const request = vi.spyOn(api,'request').mockResolvedValue([fixture] as never);
  const done=vi.fn();
  render(<HistoricalWeatherRefunds onQueued={done}/>);
  fireEvent.click(await screen.findByRole('button',{name:'View details'}));
  expect(screen.getByText(/synthetic payment now/)).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:/Simulate historical payment/}));
  await waitFor(()=>expect(done).toHaveBeenCalledWith('r'));
  expect(request).toHaveBeenLastCalledWith('/admin/refunds/r/reconcile-weather',{
    method:'POST',body:JSON.stringify({expectedVersion:1,evidence:'SIMULATE'})});
});
it('shows the reason without a payment action for unverified cases',async()=>{
  vi.spyOn(api,'request').mockResolvedValue([{...fixture,evidence:'BLOCKED',reason:'Unverified'}] as never);
  render(<HistoricalWeatherRefunds onQueued={vi.fn()}/>);
  fireEvent.click(await screen.findByRole('button',{name:'View details'}));
  expect(screen.getByText('Unverified')).toBeTruthy();
  expect(screen.queryByRole('button',{name:/Simulate historical|Queue verified/})).toBeNull();
});
