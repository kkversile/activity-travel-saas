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
    <button type="button" className="btn primary" onClick={() => setOpen(true)}>+ Create for a vendor</button>
    {open && <ExperienceWizardModal adminContext initialVendorId={initialVendorId} canPublishDirectly={canPublishDirectly}
      canManageMargins={canManageMargins} onChanged={onCreated} onDone={() => setOpen(false)} />}
  </>;
}
