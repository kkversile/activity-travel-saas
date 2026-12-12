import { Panel } from './Ui';

const permissionRows = [
  ['Approve vendors', '✓', '✓', '—', '—', '—', '—', '—'],
  ['Approve activities and changes', '✓', '✓', '✓', '—', '—', '—', '—'],
  ['Edit any activity', '✓', '✓', '✓', '—', '—', '—', '—'],
  ['Vendor commission', '✓', 'Propose', '—', 'Approve', 'View', '—', '—'],
  ['Pricing rules', '✓', 'View', '—', 'Propose', 'Approve', '—', '—'],
  ['Approve agents, agent commission', '✓', '—', '—', 'View', '—', '✓', '—'],
  ['Release payouts', '✓', '—', '—', '—', 'Maker / checker', '—', '—'],
  ['Refunds', '✓', '—', '—', '—', 'Approve', '—', 'Raise'],
  ['Cancel or amend bookings', '✓', 'View', '—', '—', 'View', 'View', '✓'],
  ['Log in as vendor or agent', '✓', '✓', '—', '—', '—', '✓', '✓'],
  ['Configuration and staff', '✓', '—', '—', '—', '—', '—', '—'],
] as const;

export default function AdminPermissionMatrix() {
  return (
    <Panel title="Permission matrix">
      <div className="table-wrap"><table><thead><tr><th>Permission</th><th>Super admin</th><th>Supply manager</th><th>QC / content</th><th>Revenue</th><th>Finance</th><th>Agent manager</th><th>Support</th></tr></thead><tbody>{permissionRows.map((row) => <tr key={row[0]}><td><strong>{row[0]}</strong></td>{row.slice(1).map((value, index) => <td key={`${row[0]}-${index}`} className={value === '—' ? 'muted' : undefined}>{value}</td>)}</tr>)}</tbody></table></div>
    </Panel>
  );
}
