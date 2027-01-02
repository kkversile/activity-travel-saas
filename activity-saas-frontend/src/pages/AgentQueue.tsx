import { Fragment, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import './agent-queue.css';

type Column<T> = {
  label: string;
  render: (row: T) => ReactNode;
};

export function AgentQueue<T>({ name, columns, rows, rowKey, replayAnimation }: {
  name: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  replayAnimation?: boolean;
}) {
  if (!rows.length) return null;
  return <div className="agent-table-wrap agent-records">
    <table className="agent-table" role="table" aria-label={name}>
      <thead role="rowgroup"><tr role="row">{columns.map(({ label }) =>
        <th key={label} scope="col" role="columnheader">{label}</th>
      )}</tr></thead>
      <tbody role="rowgroup" data-replay-animation={replayAnimation || undefined}>{rows.map((row, index) => <tr role="row" key={rowKey(row)}
        style={{ '--agent-record-delay': Math.min(index, 6) * 30 + 'ms' } as CSSProperties}>
        {columns.map(({ label, render }) => <td key={label} role="cell" className={label === 'Actions' ? 'agent-record-actions-cell' : undefined}>
          <span className="agent-record-label" aria-hidden="true">{label}</span>
          <div className="agent-record-value">{render(row)}</div>
        </td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function AgentQueuePager({ page, size, count, incomplete = false, busy, onPage, onSize, onMore, resultsHeading }: {
  page: number;
  size: number;
  count: number;
  incomplete?: boolean;
  busy?: boolean;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  onMore?: () => void;
  resultsHeading?: RefObject<HTMLHeadingElement | null>;
}) {
  const oldRange = useRef<{ page: number; size: number; count: number }>(null);
  useLayoutEffect(() => {
    if (busy || !oldRange.current) return;
    const previous = oldRange.current;
    oldRange.current = null;
    if (page === previous.page && size === previous.size && count === previous.count) return;
    const heading = resultsHeading?.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({
      behavior: window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'auto',
      block: 'start',
    });
  }, [page, size, count, busy, resultsHeading]);
  const moveToResults = (action: () => void) => {
    if (resultsHeading) oldRange.current = { page, size, count };
    action();
  };
  const last = Math.max(1, Math.ceil(count / size));
  const rangeEnd = Math.min(page * size, count);
  const range = count ? `Showing ${(page - 1) * size + 1}–${rangeEnd}` : 'Showing 0';
  const pages = last <= 7
    ? Array.from({ length: last }, (_, index) => index + 1)
    : [...new Set([1, Math.max(1, page - 1), page, Math.min(last, page + 1), last])];

  return <div className="agent-pagination agent-record-pager">
    <label>Rows per page <select value={size} onChange={event => moveToResults(() => onSize(Number(event.target.value)))}>
      {[5, 10, 20, 25, 50].map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
    <p className="agent-record-range" aria-live="polite" aria-atomic="true">
      {range}{!incomplete && ` of ${count}`} · Page {page}{!incomplete && ` of ${last}`}
    </p>
    <nav className="agent-record-pages" aria-label="Result pages">
      <button type="button" className="btn small" disabled={busy || page <= 1} onClick={() => moveToResults(() => onPage(page - 1))}>Previous</button>
      {pages.map((value, index) => <Fragment key={value}>
        {index > 0 && value - pages[index - 1] > 1 && <span aria-hidden="true">…</span>}
        <button type="button" className="btn small" aria-label={`Page ${value}`} aria-current={page === value ? 'page' : undefined}
          disabled={busy || page === value} onClick={() => moveToResults(() => onPage(value))}>{value}</button>
      </Fragment>)}
      <button type="button" className="btn small" disabled={busy || page >= last} onClick={() => moveToResults(() => onPage(page + 1))}>Next</button>
      {incomplete && onMore && <button type="button" className="btn small" disabled={busy} onClick={() => moveToResults(onMore)}>Search more bookings</button>}
    </nav>
  </div>;
}

export function AgentRecordDialog({ title, detail, children, onClose, returnFocusTo, closeDisabled = false,
  closeLabel = 'Close details', className = '' }: {
  title: string;
  detail?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
  closeDisabled?: boolean;
  closeLabel?: string;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closing = useRef<Promise<Animation>>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    const trigger = returnFocusTo ?? document.activeElement;
    element?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      closing.current = null;
      if (element?.open) element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [returnFocusTo]);

  const requestClose = () => {
    const element = dialog.current;
    if (!element || closeDisabled || closing.current != null) return;
    element.dataset.closing = 'true';
    const opacityTransition = element.getAnimations?.().find(animation =>
      'transitionProperty' in animation && animation.transitionProperty === 'opacity');
    if (!opacityTransition) {
      onClose();
      return;
    }

    element.inert = true;
    const finished = opacityTransition.finished;
    closing.current = finished;
    const completeClose = () => {
      if (closing.current === finished) onClose();
    };
    void finished.then(completeClose, completeClose);
  };

  return <dialog ref={dialog} className={`agent-record-detail ${className}`} aria-labelledby={titleId}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      requestClose();
    }}
    onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
    <div className="agent-record-detail-inner">
      <header>
        <div><h3 id={titleId}>{title}</h3>{detail}</div>
        <button ref={closeButton} type="button" className="btn small" disabled={closeDisabled} onClick={requestClose}>{closeLabel}</button>
      </header>
      <div className="agent-record-detail-body">{children}</div>
    </div>
  </dialog>;
}

export function AgentQueueDetail({ title, fields, onClose }: {
  title: string;
  fields: Array<[label: string, value: ReactNode]>;
  onClose: () => void;
}) {
  return <AgentRecordDialog title={title} onClose={onClose}>
    <dl>{fields.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>
  </AgentRecordDialog>;
}
