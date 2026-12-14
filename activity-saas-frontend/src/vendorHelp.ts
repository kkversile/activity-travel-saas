import { createContext } from 'react';

export type HelpInfo = {
  manager: string | null;
  teamContact: boolean;
  contact: { phone: string; email: string; whatsapp: string; hours: string };
  qcHours: number;
  responseHours: number;
  payout: { cycleMode: string; weeklyDay: number | null; settlementDelayDays: number } | null;
};
export const VendorHelpContext = createContext<HelpInfo | undefined>(undefined);

export function helpLink(booking?: string) {
  const params = new URLSearchParams();
  const outlet = new URLSearchParams(window.location.search).get('outletId');
  if (outlet) params.set('outletId', outlet);
  if (booking) params.set('booking', booking);
  return import.meta.env.BASE_URL + 'vendor/help' + (params.size ? '?' + params : '');
}
