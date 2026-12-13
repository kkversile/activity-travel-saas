import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, Panel, shortDate } from '../components/Ui';

type PartnerOverview = {
  name: string; kind: 'VENDOR' | 'TRAVEL_AGENT'; city: string | null; verificationStatus: string;
  products: { id: string; productCode: string; status: string; currentRevision?: { productName: string } | null }[];
  bookings: { id: string; bookingCode: string; serviceDate: string; status: string }[];
};

export default function PartnerSupportPreview() {
  const [overview, setOverview] = useState<PartnerOverview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void api.request<PartnerOverview>('/auth/impersonation/overview', { signal: controller.signal })
      .then(setOverview)
      .catch(cause => { if (!controller.signal.aborted) setError((cause as Error).message); });
    return () => controller.abort();
  }, []);
  return <main className="content partner-support-preview">
    {error && <ErrorBox error={error} />}
    {!overview && !error && <Loading text="Opening partner workspace…" />}
    {overview && <>
      <div className="admin-hero"><div><h2>{overview.name}</h2><p className="muted">
        {overview.kind === 'VENDOR' ? 'Vendor workspace' : 'Travel agency workspace'}{overview.city && ` · ${overview.city}`}
      </p></div><Badge value={overview.verificationStatus} /></div>
      {overview.kind === 'VENDOR' && <Panel title="Recent products">
        {overview.products.length ? <div className="table-wrap"><table>
          <thead><tr><th scope="col">Product</th><th scope="col">Reference</th><th scope="col">Status</th></tr></thead>
          <tbody>{overview.products.map(row => <tr key={row.id}><td>{row.currentRevision?.productName || row.productCode}</td>
            <td>{row.productCode}</td><td><Badge value={row.status} /></td></tr>)}</tbody>
        </table></div> : <p className="empty">No products recorded.</p>}
      </Panel>}
      <Panel title="Recent bookings">
        {overview.bookings.length ? <div className="table-wrap"><table>
          <thead><tr><th scope="col">Booking</th><th scope="col">Service date</th><th scope="col">Status</th></tr></thead>
          <tbody>{overview.bookings.map(row => <tr key={row.id}><td>{row.bookingCode}</td>
            <td>{shortDate(row.serviceDate)}</td><td><Badge value={row.status} /></td></tr>)}</tbody>
        </table></div> : <p className="empty">No bookings recorded.</p>}
      </Panel>
    </>}
  </main>;
}
