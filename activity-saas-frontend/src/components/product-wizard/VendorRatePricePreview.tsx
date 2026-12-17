import { useEffect, useState } from 'react';
import { api } from '../../api';
import { dateLabel } from './vendorCalendar';

type Price = {
  ticket: string; band: string; guestPays: string | null; youReceive: string; commission?: string;
};
type Preview = { currency: string; commissionPercent: number | null; rows: Price[] };

export function useVendorRatePricePreview(productId: string | undefined, body: string) {
  const [result, setResult] = useState<{ request: string; value?: Preview }>();
  const request = productId && body ? productId + ':' + body : '';
  useEffect(() => {
    if (!request) return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void api.request<Preview>('/products/' + productId + '/vendor-rate-preview', {
        method: 'POST', body, signal: abort.signal,
      }).then(value => {
        if (!abort.signal.aborted) setResult({ request, value });
      }).catch(() => {
        if (!abort.signal.aborted) setResult({ request });
      });
    }, 250);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [productId, body, request]);
  return {
    preview: request && request === result?.request ? result.value : undefined,
    pending: Boolean(request && request !== result?.request),
  };
}

export function VendorRatePricePreview({ row, currency, commissionPercent, mrp, serviceDate, pending }: {
  row?: Price; currency: string; commissionPercent?: number | null; mrp: string; serviceDate: string; pending: boolean;
}) {
  const money = (amount: string) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
  }).format(Number(amount));
  return <div className="vendor-price-preview">
    <dl aria-live="polite">
      <div><dt>You receive</dt><dd>{row ? money(row.youReceive) : '—'}</dd></div>
      <div><dt>Guest pays</dt><dd>{row?.guestPays != null ? money(row.guestPays) : '—'}</dd></div>
    </dl>
    {pending && <small role="status">Updating base price estimate…</small>}
    {row && <details className="advanced-details">
      <summary>Price breakdown</summary>
      <dl>
        {row.commission !== undefined && <div><dt>Agreement commission ({commissionPercent}%)</dt><dd>{money(row.commission)}</dd></div>}
        {mrp && <div><dt>Maximum retail price</dt><dd>{money(mrp)}</dd></div>}
        <div><dt>Estimate for</dt><dd>{dateLabel(serviceDate)}</dd></div>
      </dl>
      {row.guestPays == null && <small>Guest pricing is unavailable for this estimate.</small>}
    </details>}
  </div>;
}
