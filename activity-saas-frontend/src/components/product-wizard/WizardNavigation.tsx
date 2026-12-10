import { Fragment, useEffect, useRef } from 'react';
import type { WizardStep } from './types';

const defaultLabels = ['Basic info', 'Experience', 'Options', 'Rates & rules', 'Availability', 'Fulfilment', 'Review & submit'];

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
  locked: boolean;
  busy?: boolean;
  labels?: string[];
  score?: number;
  fulfilmentReady?: boolean | null;
  horizontal?: boolean;
};

export default function WizardNavigation({
  activeStep, completed, onSelect, locked, busy = false, labels = defaultLabels, score, fulfilmentReady, horizontal = false,
}: Props) {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector('[aria-current="step"]');
    if (!horizontal || !nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const bounds = nav.getBoundingClientRect();
    const step = active.getBoundingClientRect();
    const inset = 4;
    if (step.left < bounds.left + inset) nav.scrollLeft += step.left - bounds.left - inset;
    else if (step.right > bounds.right - inset) nav.scrollLeft += step.right - bounds.right + inset;
  }, [activeStep, horizontal]);

  return (
    <nav ref={navRef} className="experience-wizard-nav" aria-label="Experience setup steps">
      {!horizontal && <div className="experience-wizard-counter">Step {activeStep} of {labels.length}</div>}
      {labels.map((label, index) => {
        const step = (index + 1) as WizardStep;
        const done = completed.has(step) && step !== activeStep;
        const stepClass = 'experience-wizard-step' + (activeStep === step ? ' active' : '') + (done ? ' completed' : '');
        return (
          <Fragment key={label}>
            {labels.length === 9 && index % 3 === 0 && <div className="experience-nav-group">
              {['Tell the story', 'Make it bookable', 'Prepare for guests'][Math.floor(index / 3)]}
            </div>}
            <button type="button" className={stepClass} onClick={() => onSelect(step)}
              aria-label={horizontal ? String(step) + ". " + label : undefined}
              disabled={busy || (locked && step < labels.length)} aria-current={activeStep === step ? 'step' : undefined}>
              {horizontal
                ? <span>{label}</span>
                : <><span className="experience-step-number">{done ? '✓' : step}</span><span>{label}</span></>}
            </button>
          </Fragment>
        );
      })}
      {!horizontal && score != null && <WizardProgress score={score} fulfilmentReady={fulfilmentReady} />}
    </nav>
  );
}
