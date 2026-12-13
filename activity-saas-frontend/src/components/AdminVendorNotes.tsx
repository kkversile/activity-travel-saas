import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox } from './Ui';

type Note = { id: string; note: string; createdAt: string; authorName: string };
type NotePage = { items: Note[]; nextBefore: string | null };

export default function AdminVendorNotes({ vendorId }: { vendorId: string }) {
  const path = '/admin/vendors/' + encodeURIComponent(vendorId) + '/notes';
  const heading = useId();
  const requestId = useRef('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');

  function append(page: NotePage) {
    setNotes(current => [...current, ...page.items.filter(note => !current.some(saved => saved.id === note.id))]);
    setBefore(page.nextBefore);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    api.request<NotePage>(path).then(
      page => { if (active) append(page); },
      error => { if (active) setLoadError((error as Error).message); },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, attempt]);

  async function loadOlder() {
    if (!before || loading) return;
    setLoading(true);
    setLoadError('');
    try { append(await api.request<NotePage>(path + '?' + new URLSearchParams({ before }))); }
    catch (error) { setLoadError((error as Error).message); }
    finally { setLoading(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || saving) return;
    setSaving(true);
    setSaveError('');
    requestId.current ||= crypto.randomUUID();
    try {
      const note = await api.request<Note>(path, {
        method: 'POST', body: JSON.stringify({ note: draft.trim(), requestId: requestId.current }),
      });
      setNotes(current => [note, ...current.filter(saved => saved.id !== note.id)]);
      closeEditor();
      setNotice('Vendor note saved.');
    } catch (error) { setSaveError((error as Error).message); }
    finally { setSaving(false); }
  }

  function closeEditor() {
    setEditing(false);
    setDraft('');
    setSaveError('');
    requestId.current = '';
  }

  return <section className="vendor-staff-notes" aria-labelledby={heading}>
    <div className="vendor-staff-notes-head">
      <h4 id={heading}>Staff notes</h4>
      {!editing && <button type="button" className="btn small" onClick={() => { setNotice(''); setEditing(true); }}>Add note</button>}
    </div>
    {editing && <form className="vendor-staff-note-form" onSubmit={save}>
      <label className="field"><span>Staff note</span><textarea autoFocus required rows={3} maxLength={2000}
        disabled={saving} value={draft} onChange={event => { setDraft(event.target.value); requestId.current = ''; }} /></label>
      {saveError && <div role="alert"><ErrorBox error={saveError} /></div>}
      <div className="status-actions">
        <button className="btn small primary" disabled={saving || !draft.trim()}>{saving ? 'Saving…' : 'Save note'}</button>
        <button type="button" className="btn small" disabled={saving} onClick={closeEditor}>Cancel</button>
      </div>
    </form>}
    {notice && <div role="status" className="alert success">{notice}</div>}
    {notes.map(note => <div className="booking-staff-note" key={note.id}>
      <p>{note.note}</p><small>{note.authorName} · {new Date(note.createdAt).toLocaleString('en-IN')}</small>
    </div>)}
    {!notes.length && !loading && !loadError && <p className="muted">No staff notes recorded.</p>}
    {loading && <p role="status">Loading notes…</p>}
    {loadError && <div role="alert"><ErrorBox error={loadError} /></div>}
    {before ? <button type="button" className="btn small" onClick={() => void loadOlder()} disabled={loading}>Load older notes</button>
      : loadError && <button type="button" className="btn small" onClick={() => setAttempt(count => count + 1)} disabled={loading}>Retry notes</button>}
  </section>;
}
