// @vitest-environment-options {"url":"https://demo.dhisoft.in/voya/"}
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { api } from '../api';
import Recoveries from './Recoveries';
const policy={recoveryReminderDays:7,secondNoticeDays:15,finalNoticeDays:25,recoveryOverdueDays:30,
  restrictDays:45,suspensionReviewDays:60,writeOffReviewDays:90,repeatDays:7};
const row={booking:'AG-11112222',vendor:'Tea Garden',outlet:'Main',id:'debt',amount:'850',balance:'850',age:60,band:'31–60',
  recovered:'0',reserved:'0',created:'2026-12-01',cancelled:'2026-12-01',original:'850',final:'0',reason:'WEATHER',
  entries:[],refund:'935',refundCode:'RF-123',payout:'PO-123',canSuspend:true,version:2,stage:'Suspension review'};
afterEach(()=>vi.restoreAllMocks());
it('isolates simulated approval from the real case endpoint',async()=>{
  const apiCall=vi.spyOn(api,'request').mockResolvedValueOnce({policy,rows:[],runs:[]} as never)
    .mockResolvedValue({...row,caseOpen:true,scenario:'OPEN'} as never);
  render(<Recoveries admin configure/>);
  fireEvent.click(await screen.findByText('Simulate ageing',{selector:'button'}));
  fireEvent.click(await screen.findByText('Day 60'));
  fireEvent.click(await screen.findByText('Preview suspension'));
  expect(apiCall.mock.calls.slice(1).every(([p])=>p==='/admin/recoveries/simulate')).toBe(true);
  expect(apiCall.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify({age:60,scenario:'SUSPEND'}));
});
it('offers vendor requests without administrator controls',async()=>{
  vi.spyOn(api,'request').mockResolvedValue({policy,rows:[row],runs:[],canRepay:true} as never);
  render(<Recoveries/>);
  fireEvent.click(await screen.findByLabelText('Details AG-11112222'));
  fireEvent.click(screen.getByText('Dispute balance'));
  expect(screen.getByText('Confirm · Dispute balance')).toBeDisabled();
  expect(screen.queryByText('Suspend new bookings')).toBeNull();
  expect(screen.queryByText('Simulate ageing')).toBeNull();
});
it('opens an ageing case and requires a reason before suspension',async()=>{
  vi.spyOn(api,'request').mockResolvedValue({policy,rows:[row],runs:[],manage:true} as never);
  render(<Recoveries admin configure/>);
  fireEvent.click(await screen.findByText('Ageing report'));
  fireEvent.click(screen.getByText('Review'));
  fireEvent.click(screen.getByText('Suspend new bookings'));
  expect(screen.getByText('Confirm · Suspend new bookings')).toBeDisabled();
});
