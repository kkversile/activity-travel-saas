const roles = ['Super Admin', 'Supply', 'QC', 'Ops & Support', 'Finance', 'Revenue', 'Agent mgr'];

const permissionRows = [
  ['Approve vendors & KYC', '✓', '✓', '—', '—', '—', 'View', '—'],
  ['Add vendor staff notes', '✓', '✓', '—', '✓', '—', '—', '—'],
  ['Approve products & edits', '✓', 'View', '✓', '—', '—', '—', '—'],
  ['Edit any product', '✓', '✓', '✓', '—', '—', '—', '—'],
  ['Set vendor commercial terms', '✓', 'Propose', '—', '—', 'View', 'Approve', '—'],
  ['Pricing & margin rules', '✓', 'View', '—', '—', 'Approve', 'Propose', '—'],
  ['Approve agents & credit', '✓', '—', '—', '—', 'Approve credit', 'View', '✓'],
  ['Cancel / amend bookings', '✓', 'View', '—', '✓', 'View', '—', 'View'],
  ['Refunds', '✓', '—', '—', 'Raise', 'Approve', '—', '—'],
  ['Release payouts (2 people)', '✓', '—', '—', '—', 'Maker / checker', '—', '—'],
  ['Coupons (Voya-funded)', 'Approve', '—', '—', '—', 'View', 'Propose', 'Propose'],
  ['Log in as vendor / agent', '✓', 'Vendor', '—', 'Vendor / agent', '—', '—', 'Agent'],
  ['Staff, roles & settings', '✓', '—', '—', '—', '—', '—', '—'],
] as const;

export default function AdminPermissionMatrix() {
  return <section className="overview-card staff-matrix" aria-labelledby="staff-matrix-title">
    <h3 id="staff-matrix-title">What each role can do</h3>
    <div className="table-wrap"><table>
      <thead><tr><th scope="col">Permission</th>{roles.map(role => <th scope="col" key={role}>{role}</th>)}</tr></thead>
      <tbody>{permissionRows.map(([label, ...values]) => <tr key={label}>
        <th scope="row">{label}</th>{values.map((value, index) => <td key={roles[index]} className={value === '—' ? 'muted' : undefined}>{value}</td>)}
      </tr>)}</tbody>
    </table></div>
  </section>;
}
