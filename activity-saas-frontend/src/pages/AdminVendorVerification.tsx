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
  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
  const [linkedVendorId, setLinkedVendorId] = useState(() => new URLSearchParams(location.search).get('vendorId'));
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api.request<VendorVerification[]>('/admin/vendor-verification-summary')
      .then(result => { if (active) setRows(result); })
      .catch(cause => { if (active) setError((cause as Error).message); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function followLink() {
      const params = new URLSearchParams(location.search);
      setSearch(params.get('q') ?? '');
      setLinkedVendorId(params.get('vendorId'));
      setStatus('');
    }
    window.addEventListener('popstate', followLink);
    return () => window.removeEventListener('popstate', followLink);
  }, []);

  function clearVendorLink() {
    if (!linkedVendorId) return;
    const url = new URL(location.href);
    url.searchParams.delete('vendorId');
    window.history.replaceState(window.history.state, '', url);
    setLinkedVendorId(null);
  }

  const query = search.trim().toLowerCase();
  const filtered = rows?.filter(row =>
    (!linkedVendorId || row.id === linkedVendorId) && `${row.name} ${row.publicCode ?? ''}`.toLowerCase().includes(query) && (!status || row.verificationStatus === status));

  return <div className="admin-vendor-verification">
    <div className="admin-hero"><div><h2>Vendor verification</h2><p className="muted">KYC status and document expiry for Marketplace vendors.</p></div></div>
    {error && <ErrorBox error={error} />}
    {!rows && !error && <Loading text="Loading vendor verification…" />}
    {filtered && <>
      <div className="admin-vendor-verification-filters">
        <input type="search" aria-label="Search vendor name or ID" placeholder="Search vendor name or ID"
          value={search} onChange={event => { clearVendorLink(); setSearch(event.target.value); }} />
        <select aria-label="KYC status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option><option value="VERIFIED">Verified</option>
          <option value="PENDING">Pending</option><option value="SUSPENDED">Suspended</option>
        </select>
        {linkedVendorId && <button className="btn" onClick={() => { clearVendorLink(); setSearch(''); }}>Show all vendors</button>}
      </div>
      <div className="panel admin-vendors-table"><div className="table-wrap"><table aria-label="Vendor verification status">
        <thead><tr><th scope="col">Vendor</th><th scope="col">KYC status</th><th scope="col">Documents</th></tr></thead>
        <tbody>{filtered.map(row => <tr key={row.id}>
          <th scope="row">{row.name}{row.publicCode && <small>{row.publicCode}</small>}</th>
          <td><Badge value={row.verificationStatus} /></td>
          <td>{row.documents.length ? <details open={linkedVendorId === row.id || undefined}>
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
