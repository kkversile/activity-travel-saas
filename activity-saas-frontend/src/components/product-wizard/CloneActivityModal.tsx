import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { api, ApiError, type CloneProductInput, type CloneProductResult, type CloneSource } from '../../api';
import { productDestinationKey, resolveProductDestination } from '../../../../activity-saas-backend/src/common/product-entry-contract';
import { titleIssue } from '../../../../activity-saas-backend/src/common/single-product-qc';
import { Field } from '../Ui';
import DestinationPicker, { useDestinationCatalogue } from './DestinationPicker';
import { forgetCloneAttempt, loadCloneAttempt, saveCloneAttempt, type CloneAttempt } from './cloneAttempt';

const revisionLabel: Record<CloneSource['status'], string> = {
  PUBLISHED: 'Published', DRAFT: 'Draft', UNDER_REVIEW: 'In QC', REJECTED: 'Needs changes', SUPERSEDED: 'Superseded',
};

export default function CloneActivityModal({ sourceId, initialSource, onClose, onOpenDraft }: {
  sourceId: string; initialSource: CloneSource; onClose: () => void; onOpenDraft: (result: CloneProductResult) => void;
}) {
  const [source, setSource] = useState(initialSource);
  const [attempt, setAttempt] = useState(() => loadCloneAttempt(sourceId));
  const [name, setName] = useState(() => loadCloneAttempt(sourceId)?.input.productName || ('Copy of ' + source.productName).slice(0, 80));
  const catalogue = useDestinationCatalogue();
  const [place, setPlace] = useState<Pick<CloneProductInput, 'countryName' | 'stateName' | 'cityName'>>(() => ({
    countryName: attempt?.input.countryName ?? '', stateName: attempt?.input.stateName ?? '', cityName: attempt?.input.cityName ?? '',
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const [placeError, setPlaceError] = useState('');
  const [sourceStale, setSourceStale] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const placeTouched = useRef(Boolean(attempt));
  const headingId = useId();

  useEffect(() => { (input.current?.disabled ? panel.current : input.current)?.focus(); }, []);
  useEffect(() => { if (error && !busy) feedback.current?.focus(); }, [error, busy]);
  useEffect(() => {
    if (catalogue.loading || catalogue.error || placeTouched.current) return;
    const match = resolveProductDestination({ country: source.countryName, state: source.stateName, city: source.cityName }, catalogue.destinations);
    setPlace(match ? { countryName: match.country, stateName: match.state, cityName: match.city }
      : { countryName: '', stateName: '', cityName: '' });
  }, [catalogue.destinations, catalogue.error, catalogue.loading, source]);

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busyRef.current) {
      event.preventDefault();
      onClose();
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]') ?? [])
      .filter(element => element.tabIndex >= 0 && !element.closest('[hidden]'));
    if (!focusable.length) return;
    const index = focusable.indexOf(document.activeElement as HTMLElement);
    if (index < 0 || (event.shiftKey ? index === 0 : index === focusable.length - 1)) {
      event.preventDefault();
      focusable[event.shiftKey ? focusable.length - 1 : 0].focus();
    }
  }

  async function refreshSource() {
    const next = await api.request<CloneSource>('/products/' + encodeURIComponent(sourceId) + '/clone/source');
    setSource(next);
    setSourceStale(false);
    setError('The source was updated. Review the version shown before confirming.');
    input.current?.focus();
  }

  function openDraft(result: CloneProductResult) {
    try { onOpenDraft(result); }
    catch { setError('The draft was saved. Use Open saved draft to try opening it again.'); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || unavailable) return;
    if (attempt?.result) { openDraft(attempt.result); return; }
    busyRef.current = true;
    setBusy(true);
    setNameError('');
    setPlaceError('');
    setError('');
    try {
      if (sourceStale) {
        await refreshSource();
        return;
      }
      let request = attempt;
      if (!request) {
        const issue = titleIssue(name);
        if (issue) {
          setNameError(issue);
          input.current?.focus();
          return;
        }
        const selected = { country: place.countryName, state: place.stateName, city: place.cityName };
        if (catalogue.loading || catalogue.error ||
          !catalogue.destinations.some(row => productDestinationKey(row) === productDestinationKey(selected))) {
          setPlaceError('Choose an active destination before creating the draft.');
          return;
        }
        request = {
          key: globalThis.crypto.randomUUID(),
          input: { ...place, productName: name.trim(), sourceRevisionId: source.revisionId, sourceUpdatedAt: source.updatedAt },
        };
        saveCloneAttempt(sourceId, request);
        setAttempt(request);
      }
      const result = await api.request<CloneProductResult>('/products/' + encodeURIComponent(sourceId) + '/clone', {
        method: 'POST', headers: { 'Idempotency-Key': request.key }, body: JSON.stringify(request.input),
      });
      if (!result?.id) throw new Error('The server did not return the draft ID.');
      const completed = { ...request, result };
      saveCloneAttempt(sourceId, completed);
      setAttempt(completed);
      openDraft(result);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'CLONE_SOURCE_CHANGED') {
        forgetCloneAttempt(sourceId);
        setAttempt(undefined);
        setSourceStale(true);
        try { await refreshSource(); }
        catch { setError('The source changed. Refresh the version before confirming again.'); }
      } else if (failure instanceof ApiError && [400, 403, 404, 409].includes(failure.status) && failure.code !== 'CLONE_RETRY') {
        if (!attempt || failure.code === 'IDEMPOTENCY_KEY_REUSED') {
          forgetCloneAttempt(sourceId);
          setAttempt(undefined);
        }
        if (failure.status === 400 && failure.code === 'CLONE_DESTINATION_INVALID') setPlaceError(failure.message);
        if (failure.status === 403 || failure.status === 404 || failure.code === 'CLONE_SOURCE_INELIGIBLE') setUnavailable(true);
        setError(failure.message);
      } else {
        setError('The draft could not be confirmed. Retry to recover the same request.');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const locked = busy || Boolean(attempt);
  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busyRef.current) onClose(); }}>
    <div className="modal-card voya-experience-ux" ref={panel} role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1} onKeyDown={handleKeys}>
      <div className="modal-head">
        <div><h3 id={headingId}>Clone Activity</h3><p className="muted">{source.productName} · {[source.cityName, source.stateName, source.countryName].filter(Boolean).join(', ')} · {revisionLabel[source.status]} version {source.versionNumber}</p></div>
        <button type="button" className="modal-close" onClick={onClose} disabled={busy} aria-label="Close Clone Activity">×</button>
      </div>
      {source.hasUnpublishedEdits && <p>This copies the published version. Unpublished edits stay with the original.</p>}
      <p>The new draft includes listing details, eligible media, options, rates, schedules and policies. Bookings and sales history stay with the original.</p>
      <form onSubmit={event => void submit(event)} noValidate>
        <Field label="New activity name *" error={nameError}>
          <input ref={input} value={name} maxLength={80} disabled={locked} onChange={event => { setName(event.target.value); setNameError(''); }} />
        </Field>
        <DestinationPicker form={place} catalogue={catalogue} locked={locked || catalogue.loading || Boolean(catalogue.error)}
          fieldErrors={{ cityName: placeError }} onChange={(key, value) => { placeTouched.current = true; setPlace(old => ({ ...old, [key]: value })); setPlaceError(''); }} />
        {error && <p className="alert error" role="alert" ref={feedback} tabIndex={-1}>{error}</p>}
        {attempt && !attempt.result && !error && !busy && <p role="status">Retry this request to recover the draft from your earlier attempt.</p>}
        <div className="modal-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || unavailable || (!attempt && !sourceStale && (catalogue.loading || Boolean(catalogue.error)))}>
            {busy ? 'Working…' : attempt?.result ? 'Open saved draft' : sourceStale ? 'Refresh source' : attempt ? 'Retry clone' : 'Create draft'}
          </button>
        </div>
      </form>
    </div>
  </div>;
}
