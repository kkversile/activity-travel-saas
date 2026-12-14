// @vitest-environment-options {"url":"https://demo.dhisoft.in/voya/"}
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { GatewaySettings } from './BookingPayment';
import { api } from '../api';

afterEach(()=>vi.restoreAllMocks());

it('persists independent policy switches and preserves the existing guest choice setting',async()=>{
  const config={enabled:true,trigger:'COMPLETED',weekday:2,cycle:'WEEKLY',autoWeather:true,
    autoCustomerFull:true,autoCustomerPartial:true,autoDirectWeather:true,autoRetry:true,retryLimit:3};
  const request=vi.spyOn(api,'request').mockResolvedValue(config as never);
  render(<GatewaySettings/>);
  fireEvent.click(await screen.findByText(/Payment gateway ·/));
  fireEvent.click(screen.getByLabelText('Customer cancellation · Partial refund'));
  fireEvent.click(screen.getByLabelText('Vendor cancels under a full weather refund policy'));
  fireEvent.click(screen.getByText('Save gateway settings'));
  await screen.findByText('Gateway settings saved.');
  expect(request).toHaveBeenLastCalledWith('/admin/payment-gateway',{
    method:'POST',body:JSON.stringify({...config,autoDirectWeather:false,autoCustomerPartial:false}),
  });
});
