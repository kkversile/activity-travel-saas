import { useEffect, useState } from 'react';
import { api } from '../../api';

export function useBookingCutoff(newOption: boolean) {
  const [hours, setHours] = useState<string>();
  useEffect(() => {
    if (!newOption || !api.token) return;
    let live = true;
    api
      .request<{ configured: boolean; cutoff: number }>('/vendor/booking-settings')
      .then((result) => {
        if (live && result?.configured && [2, 12, 24].includes(result.cutoff)) setHours(String(result.cutoff));
      })
      .catch(() => {
        /* Use the existing product default when settings are unavailable. */
      });
    return () => {
      live = false;
    };
  }, [newOption]);
  return hours;
}
