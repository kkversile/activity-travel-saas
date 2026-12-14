import { useRef, useState } from 'react';
import { api } from '../../api';
import { ReviewDialog, subject } from './ListingAssistant';
import type { RevisionForm } from './types';

type Preview = { id: string; jpeg: string };
type Props = { form: RevisionForm; revisionId: string; hasCover: boolean; disabled: boolean;
  refresh: () => Promise<void>; onBusy?: (busy: boolean) => void };

export default function IllustrationPicker({ form, revisionId, hasCover, disabled, refresh, onBusy }: Props) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState('Scenic landscape');
  const [instructions, setInstructions] = useState('');
  const [count, setCount] = useState(1);
  const [images, setImages] = useState<Preview[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  function reset() {
    setImages([]); setSelected([]); setError(''); setConfirmed(false); setStatus('');
  }
  function close() { reset(); setOpen(false); }
  async function run(task: () => Promise<void>) {
    if (active.current) return;
    active.current = true; setBusy(true); setError('');
    try { await task(); }
    catch (e) { setStatus(''); setError((e as Error).message); }
    finally { active.current = false; setBusy(false); }
  }
  function generate(replace?: string) {
    void run(async () => {
      setStatus('Creating illustrations…'); setConfirmed(false);
      const response = await api.request<{images: Preview[]; reused: boolean}>('/activity-ai/illustrations', {
        method: 'POST', body: JSON.stringify({ ...subject(form), revisionId, style, instructions, count: replace ? 1 : count, regenerate: !!replace }),
      });
      setImages(replace ? images.map(img => img.id === replace ? response.images[0] : img) : response.images);
      setSelected(replace ? selected.filter(id => id !== replace) : []);
      setStatus((response.reused ? 'Reused recent results. ' : '') + 'Select the illustrations to add. Previews expire after 15 minutes.');
    });
  }
  function add() {
    if (!hasCover || !confirmed || !selected.length) return;
    void run(async () => {
      onBusy?.(true);
      setStatus('Adding selected illustrations…');
      let added = 0;
      try {
        for (const previewId of selected) {
          await api.request('/activity-ai/illustrations/accept', {
            method: 'POST', body: JSON.stringify({ revisionId, previewId, confirmed }),
          });
          added++;
          setImages(prev => prev.filter(item => item.id !== previewId));
          setSelected(prev => prev.filter(id => id !== previewId));
        }
      } finally {
        try { if (added) await refresh(); } finally { onBusy?.(false); }
      }
      close();
    });
  }
  return <>
    <button type="button" className="btn small" disabled={disabled} onClick={() => setOpen(true)}>Generate images with AI</button>
    {open && <ReviewDialog title="Generate AI illustrations" busy={busy} close={close} footer={<>
      <label><input type="checkbox" checked={confirmed} disabled={busy || !selected.length}
        onChange={e => setConfirmed(e.target.checked)} />I reviewed these illustrations for accuracy.</label>
      <button type="button" className="btn primary" disabled={busy || !confirmed || !selected.length || !hasCover} onClick={add}>Add selected images</button>
    </>}>
      <strong>{form.productName}</strong>
      <p>Illustrations are labelled as AI-generated and appear after original photos. Only an original photo can be the cover.</p>
      {!hasCover && <p className="field-error">Upload an original cover photo before adding illustrations.</p>}
      <div className="lr-options">
        <label>Image type<select value={style} disabled={busy} onChange={e => { reset(); setStyle(e.target.value); }}>
          <option>Scenic landscape</option><option>Activity overview</option><option>Close-up detail</option>
        </select></label>
        <label>Images<select value={count} disabled={busy} onChange={e => { reset(); setCount(Number(e.target.value)); }}>
          <option>1</option><option>2</option>
        </select></label>
      </div>
      <label>Additional instructions (optional)
        <textarea rows={2} value={instructions} disabled={busy} maxLength={400} placeholder="For example, a wide view of the forest canopy"
          onChange={e => { reset(); setInstructions(e.target.value); }} />
      </label>
      <div className="lr-line"><small>Landscape 3:2 · 1536 × 1024 px · Uses AI quota</small>
        <button type="button" className="btn" disabled={busy || !!images.length} onClick={() => generate()}>Generate images</button></div>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert" className="field-error">{error}</p>}
      <div className="lr-images">{images.map((img, i) => <div key={img.id}>
        <img alt={'AI-generated illustration ' + (i + 1)} src={'data:image/jpeg;base64,' + img.jpeg} />
        <div className="lr-line"><label><input type="checkbox" disabled={busy} checked={selected.includes(img.id)}
          onChange={e => { setConfirmed(false); setSelected(e.target.checked ? [...selected, img.id] : selected.filter(id => id !== img.id)); }} />
          AI illustration {i + 1}</label>
          <button type="button" className="link-button" disabled={busy} onClick={() => generate(img.id)}>Regenerate</button>
        </div>
      </div>)}</div>
    </ReviewDialog>}
  </>;
}
