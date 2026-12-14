import { useEffect, useRef, useState } from 'react';
import { api, API_BASE } from '../../api';
import type { RevisionForm, WizardSnapshot } from './types';
import { amendmentSummary } from '../../../../activity-saas-backend/src/common/amendment-terms';
import { dateLabel } from './vendorCalendar';
import './vendor-review.css';

type Departure = { choice: string; name: string; duration?: number; start?: string; end?: string; date: string };
type Price = { ticket: string; band?: string; amount: string | null; mrp?: string; currency: string };
type Preview = { sessions: Departure[]; selected?: string; prices: Price[]; cancellation?: string; amendments?: string };
const categories: Record<string,string> = { indian: 'Indian', foreign: 'Foreign (non-SAARC)', saarc: 'SAARC (excluding India)' };
const ticketName: Record<string,string> = { ADULT: 'Adult', CHILD: 'Child', SENIOR: 'Senior citizen', INFANT: 'Infant', GROUP: 'Group' };
const price = (amount: string, currency: string) => new Intl.NumberFormat('en-IN', {
  currency: currency || 'INR', style: 'currency', minimumFractionDigits: 0,
}).format(Number(amount));
function time(value?: string) {
  if (!value) return '';
  const [hour, minute] = value.split(':');
  return (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) >= 12 ? ' PM' : ' AM');
}

export default function GuestPreview({ form, snapshot, close }: {
  form: RevisionForm; snapshot: WizardSnapshot; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selection, select] = useState('');
  const [band, setBand] = useState<string>();
  const [data, setData] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [photo, setPhoto] = useState(0);
  const [broken, setBroken] = useState('');
  const photos = (snapshot.revision?.media || []).filter(m => m.kind === 'IMAGE' && (m.fileAssetId || m.externalUrl))
    .sort((a,b) => Number(a.sourceType === 'AI_GENERATED') - Number(b.sourceType === 'AI_GENERATED') || a.rank - b.rank);
  const image = photos[photo] || photos[0];
  const src = image?.fileAssetId ? API_BASE + '/files/public/' + encodeURIComponent(image.fileAssetId) + '/content' : image?.externalUrl;
  const product = snapshot.product?.id, revision = snapshot.revision?.id;
  useEffect(() => {
    const node = dialog.current!;
    if (node.showModal) node.showModal(); else node.setAttribute('open','');
    return () => node.close?.();
  }, []);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (product && revision) api.request<Preview>('/products/' + product + '/revisions/' + revision +
      '/guest-preview' + (selection ? '?choice=' + encodeURIComponent(selection) : ''))
      .then(value => {
        if (!live) return;
        if (!Array.isArray(value?.sessions)) { setFailed(true); return; }
        const sessions = [...value.sessions].sort((a,b) =>
          a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? '') || a.name.localeCompare(b.name));
        setData({ ...value, sessions });
        if (!selection && sessions.length && sessions[0].choice !== value.selected) select(sessions[0].choice);
        setBand(previous => value.prices.some(item => item.band === previous) ? previous : value.prices[0]?.band);
      }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [product, revision, selection]);
  const active = selection || data?.selected;
  const ready = data && active === data.selected && !failed;
  const session = data?.sessions.find(item => item.choice === active);
  const bands = [...new Set(data?.prices.flatMap(item => item.band ? [item.band] : []))];
  const changes = ready && (data.amendments || (form.amendmentPolicy ? amendmentSummary({ mode: form.amendmentPolicy }) : ''));
  const text = [
    ['Highlights', form.highlights], ['Full description', form.description], ["What's included", form.included],
    ["What's not included", form.notIncluded], ['Know before you go', form.thingsToKnow],
    ['Cancellation policy', ready && data.cancellation], ['Date changes', changes],
  ];
  return <dialog className="guest-preview" id="experience-listing-preview" aria-label="Guest listing preview" ref={dialog}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}>
    <header><strong>Guest listing preview</strong>
      <button type="button" className="btn small" onClick={close}>Back to editing</button></header>
    <div className="gp-body">
      <div className="gp-columns">
        <div>
          {src && src !== broken ? <figure><img src={src} alt={image.sourceType === 'AI_GENERATED' ? 'AI-generated illustration' : image.description || form.productName}
            onError={() => setBroken(src)} />
            {image.sourceType === 'AI_GENERATED' && <figcaption>AI-generated illustration</figcaption>}</figure> :
            <p>{src ? 'Photo unavailable' : 'Add an original cover photo to preview it here.'}</p>}
          {photos.length > 1 && <div className="gp-choices">{photos.map((item,index) =>
            <button type="button" key={index} aria-pressed={index === photo} onClick={() => setPhoto(index)}>
              {item.sourceType === 'AI_GENERATED' ? 'AI illustration' : 'Photo'} {index + 1}</button>)}</div>}
          <h2>{form.productName}</h2>
          <small>{[form.cityName, form.stateName, session?.duration && session.duration + ' min'].filter(Boolean).join(' · ')}</small>
          <p>{form.shortDescription}</p>
        </div>
        <section aria-label="Session and ticket prices">
          <h3>Choose a session</h3>
          {data && data.sessions.length > 0 && <>
            <small>Next available date for each saved departure</small>
            <div className="gp-choices">{data.sessions.map(item =>
              <button type="button" key={item.choice} aria-pressed={active === item.choice} onClick={() => select(item.choice)}>
                {item.name}<br/>{dateLabel(item.date)} {time(item.start)}{item.end && ' – ' + time(item.end)}
              </button>)}</div>
          </>}
          <div aria-live="polite">
            {failed ? <p role="alert">Could not load sessions. Reopen the preview to retry.</p> : !ready ? <p>Loading public prices…</p> :
              !session ? <p>No upcoming sessions with available capacity.</p> : <>
                {!!bands.length && <><h3>Visitor category</h3><div className="gp-choices">{bands.map(item =>
                  <button key={item} type="button" aria-pressed={band === item} onClick={() => setBand(item)}>{categories[item]}</button>)}</div></>}
                <h3>Ticket prices</h3>
                {!data.prices.length && <p>Public prices are unavailable for this session.</p>}
                {data.prices.filter(row => row.band === band).map(row =>
                  <div className="gp-ticket" key={row.ticket}><span>{ticketName[row.ticket] || row.ticket}</span>
                    <div>{row.amount != null && <b>{price(row.amount,row.currency)}</b>}
                    {row.mrp != null && <small>MRP {price(row.mrp,row.currency)}</small>}
                    {row.amount == null && <small>Selling price unavailable</small>}</div>
                  </div>)}
                <small>Prices reflect the saved session. Final totals depend on the booking.</small>
              </>}
          </div>
        </section>
      </div>
      {text.map(([label,value]) => typeof label === 'string' && value && <details key={label}>
        <summary>{label}</summary><p>{value}</p></details>)}
    </div>
  </dialog>;
}
