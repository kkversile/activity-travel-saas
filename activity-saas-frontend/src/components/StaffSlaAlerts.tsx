import { useEffect, useState } from 'react';
import { api } from '../api';
import { ErrorBox } from './Ui';
import { staffAlertsChanged } from '../layouts/adminAlerts';

type Alert = { id: string; title: string; workType: string; referenceId: string; createdAt: string; workingMinutes: number; readAt?: string | null };

export default function StaffSlaAlerts({ onShowOverdue, onOpenFlaggedBoost }: {
  onShowOverdue: () => void; onOpenFlaggedBoost: (id: string) => void;
}) {
  const [items, setItems] = useState<Alert[]>([]);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function refresh() {
    const result = await api.request<{ items: Alert[]; unread: number }>('/admin/work-queue/alerts');
    setItems(result.items);
    setUnread(result.unread);
  }
  useEffect(() => {
    const update = () => { void refresh().catch(() => undefined); };
    update();
    const interval = window.setInterval(update, 60_000);
    return () => window.clearInterval(interval);
  }, []);
  async function read(id?: string) {
    setBusy(true);
    setError('');
    try {
      await api.request('/admin/work-queue/alerts/' + (id ? id + '/' : '') + 'read', { method: 'PATCH' });
      window.dispatchEvent(new Event(staffAlertsChanged));
      await refresh();
    }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', hour12: false, timeZone: 'Asia/Kolkata' });
  return <details className="advanced-details staff-sla-alerts">
    <summary>Staff alerts {unread > 0 && <span className="queue-sla overdue" role="status">{unread} unread</span>}</summary>
    {error && <ErrorBox error={error} />}
    {items.length > 0 ? <>
      <div className="inline-fields">
        <button className="btn small" type="button" onClick={onShowOverdue}>Show overdue work</button>
        <button className="btn small" type="button" disabled={!unread || busy} onClick={() => void read()}>Mark all read</button>
      </div>
      <ul className="staff-sla-list">{items.map(item => {
        const handoff = item.workType === 'COMMISSION_BOOST_HANDOFF';
        return <li key={item.id}>
          <div><b>{item.title}</b><small>{!handoff && Math.floor(item.workingMinutes / 60) + ' working hours in queue · '}{date.format(new Date(item.createdAt))}</small></div>
          <div className="row-actions">
            {handoff && <button className="btn small" type="button" onClick={() => onOpenFlaggedBoost(item.referenceId)}>Open notice</button>}
            {!item.readAt && <button className="btn small" type="button" disabled={busy} onClick={() => void read(item.id)} aria-label={'Mark alert read for ' + item.title}>Mark read</button>}
          </div>
        </li>;
      })}</ul>
    </> : <p>No staff alerts.</p>}
  </details>;
}
