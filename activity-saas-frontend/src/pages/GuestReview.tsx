import { useEffect, useState, type FormEvent } from 'react';
import { API_BASE } from '../api';
import { useAppUpdateBlock } from '../updates/updateBlockers';
import './guest-reviews.css';

type Invitation = { vendor: string; product: string; reference: string; serviceDate: string; topics: string[];
  submitted: boolean; status?: string; reply?: string };
type Form = { rating: number; displayName: string; comment: string; topics: string[]; photos: string[] };

async function request(token: string, form?: Form) {
  const response = await fetch(API_BASE + '/guest-reviews', {
    method: form ? 'POST' : 'GET', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { 'X-Review-Token': token, ...(form && { 'Content-Type': 'application/json' }) },
    body: form ? JSON.stringify(form) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error([data.message || 'Unable to open this review.'].flat().join(' '));
  return data as Invitation;
}

async function photo(file: File) {
  if (file.size > 12000000 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error();
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
  canvas.width = bitmap.width * scale;
  canvas.height = bitmap.height * scale;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.78);
}

export default function GuestReview() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [info, setInfo] = useState<Invitation>();
  const [form, setForm] = useState<Form>({ displayName: '', rating: 0, comment: '', topics: [], photos: [] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editing = !info?.submitted && Boolean(form.rating || form.displayName || form.comment || form.topics.length || form.photos.length);
  useAppUpdateBlock(busy ? 'busy' : editing ? 'editing' : false);

  useEffect(() => {
    document.title = 'Review your experience | Voya';
    if (!token) { setError('Use the private link or QR code from your completed booking.'); return; }
    let active = true;
    request(token).then(data => { if (active) setInfo(data); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [token]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !info || !form.rating || !form.comment.trim()) return;
    setBusy(true); setError('');
    try {
      await request(token, form);
      setInfo({ ...info, submitted: true, status: 'PENDING' });
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }

  async function addPhotos(files: File[]) {
    if (!files.length) return;
    if (files.length + form.photos.length > 2) { setError('Choose up to two photos.'); return; }
    setBusy(true); setError('');
    try {
      const photos = await Promise.all(files.map(photo));
      if (photos.some(value => value.length > 850000)) throw new Error();
      setForm(previous => ({ ...previous, photos: [...previous.photos, ...photos] }));
    } catch { setError('Choose a smaller JPEG, PNG or WebP photo, up to 12 MB.'); }
    finally { setBusy(false); }
  }

  return <main className="guest-review-page">
    <section className="guest-review-card">
      <div className="gr-eyebrow">Voya &nbsp; / &nbsp; Guest reviews</div>
      {!info && <h1>{error ? 'Review unavailable' : 'Checking your booking…'}</h1>}
      {info && <>
        <h1>{info.submitted ? 'Thank you for your feedback' : 'How was your experience?'}</h1>
        <div className="gr-booking"><strong>{info.product}</strong><div>{info.vendor}</div>
          <small>Booking ending {info.reference} · {new Date(info.serviceDate).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })}</small>
        </div>
        {info.submitted ? <div role="status">
          <p>{info.status === 'PENDING' ? 'Your review is awaiting approval.' : info.status === 'PUBLISHED' ? 'Your review has been published.' : 'Your review was received and is not public.'}</p>
          {info.reply && <blockquote><strong>Your host replied</strong><p>{info.reply}</p></blockquote>}
        </div> : <form onSubmit={submit}>
          <fieldset disabled={busy}>
            <legend>Rate this experience</legend>
            <div className="gr-stars">{[1,2,3,4,5].map(n => <button type="button" key={n}
              aria-label={n + ' out of 5'} aria-pressed={form.rating === n} onClick={() => setForm({ ...form, rating: n })}>
              {n <= form.rating ? '★' : '☆'}</button>)}
              <span>{['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'][form.rating]}</span>
            </div>
            <strong>What stood out?</strong>
            <div className="gr-tags">{info.topics.map(topic => <button type="button" key={topic}
              aria-pressed={form.topics.includes(topic)} onClick={() => setForm({ ...form, topics: form.topics.includes(topic)
                ? form.topics.filter(t => t !== topic) : [...form.topics, topic] })}>{topic}</button>)}</div>
            <label>Your review<textarea required maxLength={2000} value={form.comment} rows={4}
              placeholder="What did you enjoy? What could have been better?" onChange={e => setForm({ ...form, comment: e.target.value })} /></label>
            <label>Public display name (optional)<input maxLength={45} placeholder="Guest" value={form.displayName}
              onChange={e => setForm({ ...form, displayName: e.target.value })} /></label>
            <div className="gr-photos">{form.photos.map((src, i) => <button key={i} type="button" aria-label={'Remove photo ' + (i + 1)}
              onClick={() => setForm({ ...form, photos: form.photos.filter((_, index) => index !== i) })}><img src={src} alt="" /> Remove</button>)}</div>
            {form.photos.length < 2 && <label className="gr-upload">Add photos (up to two)<input type="file" multiple accept="image/jpeg,image/png,image/webp"
              onChange={e => { void addPhotos(Array.from(e.target.files ?? [])); e.target.value = ''; }} /></label>}
            <p>Approved reviews, display names and photos are public. Please leave out contact details and only share photos you have permission to publish.</p>
            <button type="submit" className="btn primary" disabled={!form.rating || !form.comment.trim() || busy}>{busy ? 'Please wait…' : 'Submit review'}</button>
          </fieldset>
        </form>}
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  </main>;
}
