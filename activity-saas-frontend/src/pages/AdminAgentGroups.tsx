import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../api';
import { ErrorBox, Field } from '../components/Ui';
import type { TravelAgent } from './admin-agent-data';

export type AgentGroup = { id: string; code: string; name: string; active?: boolean; members: Array<{ agentTenant: { id: string; name: string } }> };

export default function AdminAgentGroups({ agents }: { agents: TravelAgent[] }) {
  const openOnLoad = useRef(new URLSearchParams(location.search).get('section') === 'groups');
  const panel = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(openOnLoad.current);
  const [groups, setGroups] = useState<AgentGroup[]>();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setGroups(await api.request<AgentGroup[]>('/admin/agent-groups'));
  }

  useEffect(() => {
    if (!opened || groups) return;
    void load().catch(error => setError((error as Error).message));
  }, [opened, groups]);

  useEffect(() => {
    if (openOnLoad.current) {
      panel.current?.scrollIntoView({ block: 'nearest' });
      panel.current?.querySelector('summary')?.focus();
    }
  }, []);

  async function update(path: string, method: string, message: string, body?: unknown) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.request(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
      setNotice(message);
      await load().catch(error => setError((error as Error).message));
      return true;
    } catch (error) {
      setError((error as Error).message);
      return false;
    } finally { setBusy(false); }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!code.trim() || !name.trim() || busy) return;
    if (await update('/admin/agent-groups', 'POST', 'Agent group created.', { code: code.trim(), name: name.trim() })) {
      setCode(''); setName('');
    }
  }

  const group = groups?.find(g => g.id === groupId);
  const availableAgents = agents.filter(agent => !group?.members.some(member => member.agentTenant.id === agent.id));
  async function add(event: FormEvent) {
    event.preventDefault();
    if (!group || !availableAgents.some(agent => agent.id === agentId) || busy) return;
    if (await update(`/admin/agent-groups/${group.id}/members`, 'POST', 'Agency added to the group.', { agentTenantId: agentId })) setAgentId('');
  }

  return <details ref={panel} className="admin-agent-groups" open={opened} onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>Agent groups</summary>
    {error && <ErrorBox error={error} />}
    {notice && <p role="status">{notice}</p>}
    {opened && !groups && !error && <p>Loading groups…</p>}
    {groups && <>
      <form className="form-grid three" onSubmit={event => void create(event)}>
        <Field label="Group code"><input value={code} required onChange={event => setCode(event.target.value)} /></Field>
        <Field label="Group name"><input value={name} required onChange={event => setName(event.target.value)} /></Field>
        <div><button type="submit" className="btn primary" disabled={busy || !code.trim() || !name.trim()}>Create group</button></div>
      </form>
      {groups.length ? <>
        <form className="form-grid three" onSubmit={event => void add(event)}>
          <Field label="Group"><select aria-label="Group" value={groupId} onChange={event => { setGroupId(event.target.value); setAgentId(''); }}>
            <option value="">Select group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select></Field>
          <Field label="Travel agency"><select aria-label="Travel agency" disabled={!group || group.active === false} value={agentId} onChange={event => setAgentId(event.target.value)}>
            <option value="">Select agency</option>{availableAgents.map(agent => <option key={agent.id} value={agent.id}>
              {agent.agentProfile?.legalBusinessName || agent.name}{agent.publicCode ? ` (${agent.publicCode})` : ''}
            </option>)}
          </select></Field>
          <div><button type="submit" className="btn" disabled={busy || !group || group.active === false || !agentId}>Add member</button></div>
        </form>
        {group && <div className="table-wrap"><table>
          <thead><tr><th scope="col">Agency</th><th scope="col">Action</th></tr></thead>
          <tbody>{group.members.length ? group.members.map(({ agentTenant }) => <tr key={agentTenant.id}>
            <td>{agentTenant.name}</td><td><button type="button" className="btn small" disabled={busy}
              aria-label={`Remove ${agentTenant.name} from ${group.name}`}
              onClick={() => void update(`/admin/agent-groups/${group.id}/members/${agentTenant.id}`, 'DELETE', 'Agency removed from the group.')}>Remove</button></td>
          </tr>) : <tr><td colSpan={2}>This group has no members.</td></tr>}</tbody>
        </table></div>}
      </> : <p className="muted">No agent groups yet.</p>}
    </>}
  </details>;
}
