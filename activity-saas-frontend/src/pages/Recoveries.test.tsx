// @vitest-environment-options {"url":"https://demo.dhisoft.in/voya/"}
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { api } from '../api';
import Recoveries from './Recoveries';

afterEach(()=>vi.restoreAllMocks());
const row={booking:'AG-11112222',vendor:'Tea Garden',outlet:'Main',id:'debt',amount:'850',balance:'550',
  recovered:'300',reserved:'100',created:'2026-12-01',cancelled:'2026-12-01',original:'850',final:'0',reason:'WEATHER',
  entries:[],refund:'935',refundCode:'RF-123',payout:'PO-123'};

it('excludes reserved money from the owner repayment',async()=>{
  const request=vi.spyOn(api,'request').mockResolvedValue({rows:[row],runs:[],canRepay:true} as never);
  render(<Recoveries/>);
  fireEvent.click(await screen.findByLabelText('Details AG-11112222'));
  fireEvent.click(screen.getByText('Pay outstanding balance'));
  expect(screen.getByLabelText('Test repayment (₹)')).toHaveValue(450);
  fireEvent.click(screen.getByText('Simulate successful repayment'));
  await screen.findByText('Test repayment received');
  expect(request.mock.calls[1][0]).toBe('/settlements/recoveries/debt/repay');
});
it('shows overdue balances and never offers a vendor payment in Finance',async()=>{
  vi.spyOn(api,'request').mockResolvedValue({rows:[{...row,escalated:'2027-01-01'}],runs:[]} as never);
  render(<Recoveries admin/>);
  await screen.findByText(/Finance follow-up/);
  fireEvent.click(screen.getByRole('button',{name:'Overdue'}));
  fireEvent.click(screen.getByLabelText('Details AG-11112222'));
  expect(screen.queryByText('Pay outstanding balance')).toBeNull();
  expect(screen.getByText(/Original payout PO-123/)).toBeInTheDocument();
});
