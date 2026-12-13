import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, ErrorBox, Loading, shortDate } from '../components/Ui';

type VendorVerification = {
  id: string;
  name: string;
  publicCode: string | null;
  verificationStatus: string;
  documents: { type: string; status: string; expiresAt: string | null }[];
};

export default function AdminVendorVerification() {
  const [rows, setRows] = useState<VendorVerification[]>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.request<VendorVerification[]>('/admin/vendor-verification-summary')
      .then(result => { if (active) setRows(result); })
      .catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, []);

  const query = search.trim().toLowerCase();
  const filtered = rows?.filter(row =>
    `${row.name} ${row.publicCode ?? ''}`.toLowerCase().includes(query) && (!status || row.verificationStatus === status));

  return <div className="admin-vendor-verification">
    <div className="admin-hero"><div><h2>Vendor verification</h2><p className="muted">KYC status and document expiry for Marketplace vendors.</p></div></div>
    {error && <ErrorBox error={error} />}
    {!rows && !error && <Loading text="Loading vendor verification…" />}
    {filtered && <>
      <div className="row admin-vendor-filters">
        <input className="search" type="search" aria-label="Search vendor name or ID" placeholder="Search vendor name or ID"
          value={search} onChange={event => setSearch(event.target.value)} />
        <select aria-label="KYC status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option><option value="VERIFIED">Verified</option>
          <option value="PENDING">Pending</option><option value="SUSPENDED">Suspended</option>
        </select>
      </div>
      <div className="panel admin-vendors-table"><div className="table-wrap"><table aria-label="Vendor verification status">
        <thead><tr><th scope="col">Vendor</th><th scope="col">KYC status</th><th scope="col">Documents</th></tr></thead>
        <tbody>{filtered.map(row => <tr key={row.id}>
          <th scope="row">{row.name}{row.publicCode && <small>{row.publicCode}</small>}</th>
          <td><Badge value={row.verificationStatus} /></td>
          <td>{row.documents.length ? <details>
            <summary>{row.documents.length} {row.documents.length === 1 ? 'document' : 'documents'}</summary>
            <ul>{row.documents.map(doc => <li key={doc.type}>
              <span>{doc.type.replaceAll('_', ' ')} · </span><Badge value={doc.status} />
              {doc.expiresAt && <span> · Expires {shortDate(doc.expiresAt)}</span>}
            </li>)}</ul>
          </details> : <span className="muted">No documents</span>}</td>
        </tr>)}</tbody>
      </table>{!filtered.length && <div className="empty">No vendors match the selected filters.</div>}</div></div>
    </>}
  </div>;
}
