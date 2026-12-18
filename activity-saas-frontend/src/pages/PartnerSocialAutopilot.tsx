import { TimePicker } from '../components/TimePicker';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Loading } from '../components/Ui';

const path = '/vendor/social/autopilot';
type Settings = { enabled: boolean; automatic: boolean; frequency: 3 | 5 | 7; time: string; tone: string; aiCaptions?: boolean;
  productIds: string[]; connectionIds: string[] };
type Overview = { settings: Settings; aiAvailable: boolean; products: { id: string; name: string }[] };
type Account = { id: string; name: string; platform: string };

export default function PartnerSocialAutopilot({ accounts, editable, onChanged }: {
  accounts: Account[]; editable: boolean; onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<Overview>();
  const [saved, setSaved] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    api.request<Overview>(path).then(value => { if (active) { setData(value); setSaved(value.settings); } })
      .catch(cause => { if (active) setError(cause.message); });
    return () => { active = false; };
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  }
  const settings = data?.settings;
  function update(value: Partial<Settings>) {
    setData(old => old && { ...old, settings: { ...old.settings, ...value } });
  }
  function toggle(list: string[], id: string) {
    return list.includes(id) ? list.filter(value => value !== id) : [...list, id];
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (!settings) return;
    void run(async () => {
      const updated = await api.request<Overview>(path, { method: 'PATCH', body: JSON.stringify(settings) });
      setData(updated); setSaved(updated.settings);
      setNotice(settings.enabled ? 'Autopilot settings saved.' : 'Autopilot paused. Pending automatic posts have been cancelled.');
      await onChanged();
    });
  }
  const changed = JSON.stringify(settings) !== JSON.stringify(saved);
  return <div>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status" className="alert success">{notice}</p>}
    {!settings && !error && <Loading text="Loading autopilot settings…" />}
    {settings && <form onSubmit={save} className="partner-growth-fields">
      <p className="muted">Plan a week of posts from live activities. Autopilot checks stock again before sending and uses your catalogue media.</p>
      <fieldset disabled={!editable || busy} className="partner-growth-fields">
        <div className="ms-autopilot-grid">
        <section className="ms-box ms-autopilot-card partner-growth-fields">
          <h2>How often &amp; how</h2>
          <label className="partner-social-channel"><input type="checkbox" checked={settings.enabled} onChange={event => update({ enabled: event.target.checked })} /> Enable autopilot</label>
        <div className="partner-post-time">
          <label>Posts per week<select value={settings.frequency} onChange={event => update({ frequency: Number(event.target.value) as Settings['frequency'] })}>
            <option value={3}>3 posts</option><option value={5}>5 posts</option><option value={7}>7 posts</option>
          </select></label>
          <TimePicker label="Posting time (India)" required value={settings.time} onChange={time => update({ time })} />
          <label>Approval<select value={String(settings.automatic)} onChange={event => update({ automatic: event.target.value === 'true', ...(event.target.value === 'true' && { aiCaptions: false }) })}>
            <option value="false">I approve each post</option><option value="true">Post automatically</option>
          </select></label>
        </div>
        </section>
        <section className="ms-box ms-autopilot-card partner-growth-fields">
          <h2>What we post</h2>
          <label>Tone<select value={settings.tone} onChange={event => update({ tone: event.target.value })}>
            <option value="FRIENDLY">Friendly</option><option value="ADVENTUROUS">Adventurous</option><option value="PREMIUM">Premium</option><option value="SIMPLE">Simple</option>
          </select></label>
        <fieldset className="partner-growth-fields"><legend>Promote these activities</legend>
          {data.products.length ? data.products.map(product => <label key={product.id} className="partner-social-channel">
            <input type="checkbox" checked={settings.productIds.includes(product.id)} onChange={() => update({ productIds: toggle(settings.productIds, product.id) })} />{product.name}
          </label>) : <p className="muted">Publish a product before creating a content plan.</p>}
        </fieldset>
        <fieldset className="partner-growth-fields"><legend>Post on these accounts</legend>
          <p className="muted">Google Business Profile and YouTube posts require approval before scheduling.</p>
          {accounts.length ? accounts.map(account => <label key={account.id} className="partner-social-channel">
            <input type="checkbox" checked={settings.connectionIds.includes(account.id)} onChange={() => update({ connectionIds: toggle(settings.connectionIds, account.id) })} />{account.platform} · {account.name}
          </label>) : <p className="muted">Connect at least one account above.</p>}
        </fieldset>
        <label className="partner-social-channel"><input type="checkbox" checked={settings.aiCaptions ?? false}
          disabled={!data.aiAvailable || settings.automatic} onChange={event => update({ aiCaptions: event.target.checked })} />
          Suggest AI captions for review{!data.aiAvailable ? ' · Setup required' : ''}</label>
        {settings.automatic && settings.enabled && <p className="muted">New autopilot posts will be sent at the scheduled time without individual approval.</p>}
        </section>
        </div>
        <div className="partner-page-actions">
          <button type="submit" className="btn primary" disabled={!changed || (settings.enabled && (!settings.productIds.length || !settings.connectionIds.length))}>Save autopilot</button>
          <button type="button" className="btn" disabled={changed || !saved?.enabled} onClick={() => void run(async () => {
            const result = await api.request<{ generated: number; scheduled: number; reason?: string }>(path + '/generate', { method: 'POST', body: '{}' });
            setNotice(result.reason || (result.generated ? result.generated + ' posts added to the calendar.' : 'The calendar is already planned or there are no eligible activities.'));
            await onChanged();
          })}>Generate next week</button>
        </div>
      </fieldset>
    </form>}
  </div>;
}
