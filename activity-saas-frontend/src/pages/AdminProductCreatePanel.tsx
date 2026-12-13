import { useEffect, useState } from 'react';
import ExperienceWizardModal from '../components/product-wizard/ExperienceWizardModal';

type Props = {
  onCreated: () => void;
  canPublishDirectly?: boolean;
  canManageMargins?: boolean;
  initialVendorId?: string;
  openOnLoad?: boolean;
};

export default function AdminProductCreatePanel({ onCreated, canPublishDirectly, canManageMargins, initialVendorId, openOnLoad }: Props) {
  const [open, setOpen] = useState(Boolean(openOnLoad));
  useEffect(() => { if (openOnLoad) setOpen(true); }, [initialVendorId, openOnLoad]);

  return <>
    <div className="admin-hero">
      <div><h2>Products</h2><p className="muted">All activities from all vendors, with channel status and margin.</p></div>
      <button type="button" className="btn primary" onClick={() => setOpen(true)}>+ Create for a vendor</button>
    </div>
    {open && <ExperienceWizardModal adminContext initialVendorId={initialVendorId} canPublishDirectly={canPublishDirectly}
      canManageMargins={canManageMargins} onChanged={onCreated} onDone={() => setOpen(false)} />}
  </>;
}
