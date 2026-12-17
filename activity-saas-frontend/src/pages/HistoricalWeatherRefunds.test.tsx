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

it('requires fresh verification per booking and sends the trimmed reason for this case only',async()=>{
  const row={...fixture,evidence:'VERIFY_TEST'};
  const request=vi.spyOn(api,'request').mockResolvedValue([row,{...row,id:'second',bookingCode:'AG-other'}] as never);
  const done=vi.fn();
  render(<HistoricalWeatherRefunds onQueued={done}/>);
  const buttons=await screen.findAllByRole('button',{name:'View details'});
  fireEvent.click(buttons[0]);
  const submit=()=>screen.getByRole('button',{name:/Verify test booking and automatically refund/}) as HTMLButtonElement;
  expect(submit().disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'  short     '}});
  expect(submit().disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'QA weather exercise'}});
  expect(submit().disabled).toBe(false);
  fireEvent.click(buttons[1]);
  expect(submit().disabled).toBe(true);
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'  Demo weather QA  '}});
  expect(submit().disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(submit());
  await waitFor(()=>expect(done).toHaveBeenCalledWith('second'));
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith('/admin/refunds/second/reconcile-weather',{
    method:'POST',body:JSON.stringify({expectedVersion:1,evidence:'VERIFY_TEST',confirmTest:true,verificationReason:'Demo weather QA'})});
});

it('keeps partial and direct full policy previews separate',async()=>{
  const base={...fixture,evidence:'VERIFY_TEST',bookingAmount:'935'};
  vi.spyOn(api,'request').mockResolvedValue([
    {...base,scenario:'QA_CUSTOMER_PARTIAL',amount:'467.5',charge:'467.5',finalVendor:'425',retained:'42.5'},
    {...base,id:'second',scenario:'QA_WEATHER_FULL',charge:'0',finalVendor:'0'}
  ] as never);
  render(<HistoricalWeatherRefunds onQueued={vi.fn()}/>);
  const actions=await screen.findAllByRole('button',{name:'View details'});
  fireEvent.click(actions[0]);
  expect(screen.getByText(/Voya retains/).textContent).toMatch(/425.*42.50/);
  expect(screen.getByRole('button',{name:/automatically refund.*467.50/})).toBeTruthy();
  fireEvent.click(actions[1]);
  expect(screen.queryByText(/Voya retains|Guest chose/)).toBeNull();
  expect(screen.getByRole('button',{name:/automatically refund.*935/})).toBeTruthy();
});
