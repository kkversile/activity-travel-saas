import { Prisma } from '@prisma/client';
import { compareStatement } from './finance-statement.service';

const external = (reference: string, amount: string, currency = 'INR') => ({ reference, amount, currency });
const internal = (reference: string | null, amount: string, currency = 'INR') =>
  ({ reference, amount: new Prisma.Decimal(amount), currency, record: reference ?? 'unreferenced' });

it('compares individual references without netting amounts or currencies across transactions', () => {
  const result = compareStatement('MMT', [
    external('vy-ok', '120.00'), external('VY-A', '50.01'),
    external('VY-B', '49.99'), external('VY-C', '1.00', 'USD'), external('EXTERNAL-ONLY', '20.00'),
  ], [
    internal('VY-OK', '120'), internal('VY-A', '50'), internal('VY-B', '50'),
    internal('VY-C', '1'), internal('VOYA-ONLY', '4'), internal(null, '8'),
  ]);

  expect(result.matchedRows).toBe(1);
  expect(result.differences.map(row => row.type).sort())
    .toEqual(['AMOUNT', 'AMOUNT', 'CURRENCY', 'NO_REFERENCE', 'ONLY_STATEMENT', 'ONLY_VOYA']);
});

it('detects ambiguity and preserves the exact cash amounts and case of payment IDs', () => {
  const result = compareStatement('GATEWAY', [
    external('pay_A', '1.10'), external('pay_B', '1.10'), external('pay_B', '1.10'), external('pay_C', '5.00'),
  ], [
    internal('pay_a', '1.10'), internal('pay_B', '1.10'),
    { ...internal('pay_C', '5'), bookingDifference: { amount: '4.00', currency: 'INR' } },
  ]);

  expect(result.matchedRows).toBe(0);
  expect(result.differences).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'DUPLICATE', reference: 'pay_B', statementCount: 2 }),
    expect.objectContaining({ type: 'ONLY_STATEMENT', reference: 'pay_A' }),
    expect.objectContaining({ type: 'ONLY_VOYA', reference: 'pay_a' }),
    expect.objectContaining({ type: 'INTERNAL', reference: 'pay_C', bookingDifference: { amount: '4.00', currency: 'INR' } }),
  ]));
});
