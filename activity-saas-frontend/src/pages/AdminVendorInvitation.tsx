import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Field, Loading } from '../components/Ui';

type Options = {
  managers: { id: string; fullName: string; email?: string }[];
  categories: { id: string; label: string }[];
};
type Invitation = { tenantId: string; vendorName: string; email: string; mobile: string | null; setupUrl: string; emailLastSentAt?: string | null };

const initial = { vendorName: '', cityName: '', offerTypeId: '', accountManagerId: '', ownerName: '', email: '',
  mobile: '', supplierType: 'DIRECT_OPERATOR', commercialModel: 'COMMISSIONABLE', commissionPercent: '18' };

function whatsappInvitation(invitation: Invitation) {
  if (!invitation.mobile) return undefined;
  const message = `Hello ${invitation.vendorName}, your Voya vendor account is ready for setup. Open ${invitation.setupUrl} and request a code using the email address you provided. Then sign in to Partner Hub to finish onboarding.`;
  return `https://wa.me/${invitation.mobile.slice(1)}?text=${encodeURIComponent(message)}`;
}

export default function AdminVendorInvitation({ tenantId, onCreated, onClose }: {
  tenantId?: string; onCreated: () => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState(initial);
  const [options, setOptions] = useState<Options>();
  const [invitation, setInvitation] = useState<Invitation>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const current = dialog.current;
    if (current && !current.open) current.showModal();
    return () => { if (current?.open) current.close(); };
  }, []);

  useEffect(() => {
    let active = true;
    setError('');
    if (tenantId) {
      void api.request<Invitation>(`/admin/vendors/${tenantId}/invitation`)
        .then(result => { if (active) { setInvitation(result); setSent(Boolean(result.emailLastSentAt)); } })
        .catch(cause => { if (active) setError((cause as Error).message); });
    } else {
      void api.request<Options>('/admin/vendors/invitation-options')
        .then(result => { if (active) setOptions(result); })
        .catch(cause => { if (active) setError((cause as Error).message); });
    }
    return () => { active = false; };
  }, [tenantId, loadAttempt]);

  function change(field: keyof typeof initial, value: string) {
    setForm(current => ({ ...current, [field]: value }));
  }

  async function sendEmail(receipt: Invitation) {
    setBusy(true);
    setError('');
    try {
      await api.request(`/admin/vendors/${receipt.tenantId}/invitation/email`, { method: 'POST' });
      setSent(true);
    } catch (cause) {
      setError(`The invitation email could not be sent. ${(cause as Error).message}`);
    } finally { setBusy(false); }
  }

  const hasManager = options?.managers.some(manager => manager.id === form.accountManagerId);
  const hasCategory = options?.categories.some(category => category.id === form.offerTypeId);
  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || !hasManager || !hasCategory) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.request<Invitation>('/admin/vendors', { method: 'POST', body: JSON.stringify({
        ...form, commissionPercent: form.commercialModel === 'COMMISSIONABLE' ? Number(form.commissionPercent) : undefined,
      }) });
      setInvitation(result);
      onCreated();
      await sendEmail(result);
    } catch (cause) {
      setError((cause as Error).message);
    } finally { setBusy(false); }
  }

  const whatsapp = invitation && whatsappInvitation(invitation);
  return <dialog ref={dialog} className="modal-card vendor-create-modal" aria-labelledby="vendor-invitation-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="panel-head"><h3 id="vendor-invitation-title">{invitation || tenantId ? 'Vendor invitation' : 'Add vendor'}</h3>
      <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Close">×</button></div>
    <div className="panel-body">
      {error && <ErrorBox error={error} />}
      {invitation ? <>
        <h4>{invitation.vendorName}</h4><p>{invitation.email}{invitation.mobile && ` · ${invitation.mobile}`}</p>
        {sent && <p className="alert success" role="status">Invitation email sent.</p>}
        <p>The setup link lets the owner request an email code, set a password and complete vendor onboarding.</p>
        <div className="row-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void sendEmail(invitation)}>{busy ? 'Sending email…' : sent ? 'Resend email' : 'Send invitation email'}</button>
          {whatsapp && <a className="btn" href={whatsapp} target="_blank" rel="noopener noreferrer">Open WhatsApp invitation</a>}
        </div>
        <div className="modal-actions"><button type="button" className="btn primary" onClick={onClose} disabled={busy}>Done</button></div>
      </> : options ? <form onSubmit={create}>
        <p className="muted">Send the owner a setup link to complete their vendor onboarding.</p>
        <div className="form-grid two">
          <Field label="Business name"><input required minLength={2} value={form.vendorName} onChange={e => change('vendorName', e.target.value)} /></Field>
          <Field label="City"><input required minLength={2} value={form.cityName} onChange={e => change('cityName', e.target.value)} /></Field>
          <Field label="Main category"><select aria-label="Main category" required value={form.offerTypeId} onChange={e => change('offerTypeId', e.target.value)}>
            <option value="">Choose a category</option>{options.categories.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select></Field>
          <Field label="Supply manager"><select aria-label="Supply manager" required value={form.accountManagerId} onChange={e => change('accountManagerId', e.target.value)}>
            <option value="">Choose a manager</option>{options.managers.map(item => <option key={item.id} value={item.id}>{item.fullName}{item.email && ` · ${item.email}`}</option>)}
          </select></Field>
          <Field label="Owner name"><input required minLength={2} value={form.ownerName} onChange={e => change('ownerName', e.target.value)} /></Field>
          <Field label="Owner email"><input required type="email" value={form.email} onChange={e => change('email', e.target.value)} /></Field>
          <Field label="Owner mobile"><input required type="tel" placeholder="+91" value={form.mobile} onChange={e => change('mobile', e.target.value)} /></Field>
          <Field label="Supplier type"><select aria-label="Supplier type" value={form.supplierType} onChange={e => change('supplierType', e.target.value)}>
            <option value="DIRECT_OPERATOR">Direct operator</option><option value="ATTRACTION_VENUE">Attraction / venue</option>
            <option value="AGGREGATOR_DMC">Aggregator / DMC</option><option value="GOVERNMENT_BODY">Government body</option>
          </select></Field>
          <Field label="Commercial model"><select aria-label="Commercial model" value={form.commercialModel} onChange={e => change('commercialModel', e.target.value)}>
            <option value="COMMISSIONABLE">Commission on sell price</option><option value="NET_RATE">Net rate</option>
          </select></Field>
          {form.commercialModel === 'COMMISSIONABLE' && <Field label="Commission %"><input required type="number" min="0" max="100" step="0.01"
            value={form.commissionPercent} onChange={e => change('commissionPercent', e.target.value)} /></Field>}
        </div>
        {(!options.managers.length || !options.categories.length) && <p className="muted">An active Supply manager and main category are needed to invite a vendor.</p>}
        <div className="modal-actions">
          {error && <button type="button" className="btn" onClick={() => setLoadAttempt(loadAttempt + 1)}>Refresh choices</button>}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn primary" disabled={busy || !hasManager || !hasCategory}>{busy ? 'Creating…' : 'Create and send invite'}</button>
        </div>
      </form> : error
        ? <button className="btn" type="button" onClick={() => setLoadAttempt(loadAttempt + 1)}>Try again</button>
        : <Loading text="Loading invitation details…" />}
    </div>
  </dialog>;
}
