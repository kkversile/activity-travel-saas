import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

type Template = { event: string; label: string; subject: string; body: string; version: number };
type TemplateList = { fields: string[]; templates: Template[] };
type Preview = { subject: string; text: string };
const endpoint = '/admin/settings/notification-templates';

export default function AdminNotificationTemplates({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<TemplateList>();
  const [draft, setDraft] = useState<Template>();
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    let live = true;
    void api.request<TemplateList>(endpoint).then(value => {
      if (live) { setData(value); setDraft(value.templates[0]); }
    }).catch(err => { if (live) setError(err.message); });
    return () => { live = false; if (dialog?.open) dialog.close(); };
  }, []);

  function select(event: string) {
    setDraft(data?.templates.find(template => template.event === event));
    setPreview(undefined);
    setError('');
    setNotice('');
  }

  async function send(save: boolean) {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const path = endpoint + '/' + draft.event;
      if (save) {
        const saved = await api.request<Template>(path, {
          method: 'PATCH', body: JSON.stringify({ subject: draft.subject, body: draft.body, version: draft.version }),
        });
        setDraft(saved);
        setData(current => current && { ...current, templates: current.templates.map(template => template.event === saved.event ? saved : template) });
        setNotice('Template saved.');
      } else {
        setPreview(await api.request<Preview>(path + '/preview', {
          method: 'POST', body: JSON.stringify({ subject: draft.subject, body: draft.body }),
        }));
      }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(true);
  }

  return <dialog ref={ref} className="agent-detail platform-template-drawer" aria-labelledby="platform-template-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-head"><h3 id="platform-template-title">Notification templates</h3>
      <button type="button" className="btn small" onClick={onClose} disabled={busy}>Close</button></div>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status" className="alert success">{notice}</p>}
    {!data && !error && <Loading text="Loading notification templates…" />}
    {data && draft && <form className="platform-setting-form" onSubmit={submit}>
      <label className="field"><span>Notification</span><select aria-label="Notification" value={draft.event} disabled={busy} onChange={event => select(event.target.value)}>
        {data.templates.map(template => <option key={template.event} value={template.event}>{template.label}</option>)}
      </select></label>
      <label className="field"><span>Subject</span><input required maxLength={180} value={draft.subject} disabled={busy}
        onChange={event => { setDraft({ ...draft, subject: event.target.value }); setPreview(undefined); }} /></label>
      <label className="field"><span>Message</span><textarea required maxLength={4000} rows={8} value={draft.body} disabled={busy}
        onChange={event => { setDraft({ ...draft, body: event.target.value }); setPreview(undefined); }} /></label>
      <p className="muted">Available fields {data.fields.map(field => <code key={field}>{'{{' + field + '}}'}</code>)}</p>
      <div className="status-actions">
        <button type="button" className="btn" disabled={busy || !draft.subject.trim() || !draft.body.trim()} onClick={() => void send(false)}>Preview</button>
        <button className="btn primary" disabled={busy}>Save template</button>
      </div>
    </form>}
    {preview && <section className="overview-card platform-template-preview"><h4>Sample preview</h4>
      <strong>{preview.subject}</strong><p>{preview.text}</p></section>}
  </dialog>;
}

