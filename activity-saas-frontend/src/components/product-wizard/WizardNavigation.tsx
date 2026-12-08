import { Fragment } from 'react';
import type { WizardStep } from './types';

const defaultLabels = ['Basic info', 'Experience', 'Options', 'Rates & rules', 'Availability', 'Fulfilment', 'Review & submit'];

export default function WizardNavigation({ activeStep, completed, onSelect, locked, busy = false, labels = defaultLabels, steps, score, fulfilmentReady }: { activeStep: WizardStep; completed: Set<number>; onSelect: (step: WizardStep) => void; locked: boolean; busy?: boolean; labels?: string[]; steps?: WizardStep[]; score?: number; fulfilmentReady?: boolean | null }) {
  return <nav className="experience-wizard-nav" aria-label="Experience setup steps">
    <div className="experience-wizard-counter">Step {steps ? steps.indexOf(activeStep) + 1 : activeStep} of {labels.length}</div>
    {labels.map((label, index) => { const step = steps?.[index] ?? (index + 1) as WizardStep; const done = completed.has(step) && step !== activeStep; return <Fragment key={label}>{labels.length === 9 && index % 3 === 0 && <div className="experience-nav-group">{['Tell the story', 'Make it bookable', 'Prepare for guests'][Math.floor(index / 3)]}</div>}<button type="button" key={label} className={`experience-wizard-step ${activeStep === step ? 'active' : ''} ${done ? 'completed' : ''}`} onClick={() => onSelect(step)} disabled={busy || (locked && index < labels.length - 1)} aria-current={activeStep === step ? 'step' : undefined}><span className="experience-step-number">{done ? '✓' : index + 1}</span><span>{label}</span></button></Fragment>; })}
    {score != null && <div className="experience-score-card" aria-label={`Setup progress ${score} percent`}><div><b>Setup progress</b><strong>{score}%</strong></div><span>Saved content and fulfilment setup</span><span>{fulfilmentReady === true ? 'Fulfilment configured' : fulfilmentReady === false ? 'Fulfilment needs attention in final review' : 'Fulfilment readiness has not been checked'}</span><div className="experience-score-track"><i style={{ width: `${Math.min(100, Math.max(0, score))}%` }} /></div></div>}
  </nav>;
}
