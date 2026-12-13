import { useEffect, useRef } from 'react';
import type { WizardStep } from './types';

type ProgressProps = { score: number; fulfilmentReady?: boolean | null };

export function WizardProgress({ score, fulfilmentReady }: ProgressProps) {
  return (
    <div className="experience-score-card" aria-label={'Setup progress ' + score + ' percent'}>
      <div><b>Setup progress</b><strong>{score}%</strong></div>
      <span>Saved content and fulfilment setup</span>
      <span>{fulfilmentReady === true ? 'Fulfilment configured' : fulfilmentReady === false
        ? 'Fulfilment needs attention in final review' : 'Fulfilment readiness has not been checked'}</span>
      <div className="experience-score-track"><i style={{ width: Math.min(100, Math.max(0, score)) + '%' }} /></div>
    </div>
  );
}

type Props = {
  activeStep: WizardStep;
  completed: Set<number>;
  onSelect: (step: WizardStep) => void;
  busy: boolean;
  labels: string[];
};

export default function WizardNavigation({ activeStep, completed, onSelect, busy, labels }: Props) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector('[aria-current="step"]');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const bounds = nav.getBoundingClientRect();
    const step = active.getBoundingClientRect();
    const inset = 4;
    if (step.left < bounds.left + inset) nav.scrollLeft += step.left - bounds.left - inset;
    else if (step.right > bounds.right - inset) nav.scrollLeft += step.right - bounds.right + inset;
  }, [activeStep]);

  return (
    <nav ref={navRef} className="experience-wizard-nav" aria-label="Experience setup steps">
      {labels.map((label, index) => {
        const step = (index + 1) as WizardStep;
        const done = completed.has(step) && step !== activeStep;
        const stepClass = 'experience-wizard-step' + (activeStep === step ? ' active' : '') + (done ? ' completed' : '');
        return (
          <button key={label} type="button" className={stepClass} onClick={() => onSelect(step)}
            aria-label={String(step) + ". " + label} disabled={busy} aria-current={activeStep === step ? 'step' : undefined}>
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
