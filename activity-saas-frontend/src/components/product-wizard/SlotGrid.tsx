import { useLayoutEffect, useRef, useState } from 'react';
import { Field } from '../Ui';
import { TimePicker } from '../TimePicker';
import { vendorSlotLengths } from '../../../../activity-saas-backend/src/common/vendor-editor-rules';
import { generateSessions, sessionEnd, slotIssue, type SessionSlot, type SlotGeneration } from '../../../../activity-saas-backend/src/common/vendor-slot-grid';

function displayTime(time: string) {
  const hour = Number(time.slice(0, 2));
  return time ? String(hour % 12 || 12).padStart(2, '0') + time.slice(2, 5) + (hour < 12 ? ' AM' : ' PM') : '—';
}

type Props = {
  start: string; end: string; duration: number; capacity: string; unit: string;
  slots: SessionSlot[]; settings: SlotGeneration; error?: string; editing: boolean;
  onSettings: (value: SlotGeneration) => void; onSlots: (value: SessionSlot[]) => void;
  onEditing: (value: boolean) => void;
};

export default function SlotGrid({ start, end, duration, capacity, unit, slots, settings, error, editing, onSettings, onSlots, onEditing }: Props) {
  const [draft, setDraft] = useState<{ index: number; slot: SessionSlot }>();
  const [generationError, setGenerationError] = useState('');
  const editor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (editing) editor.current?.scrollIntoView?.({ block: 'nearest' });
  }, [editing]);
  const { interval, breaks } = settings;
  const total = slots.reduce((sum, slot) => sum + (slot.defaultCapacity ?? Number(capacity)), 0);
  const slot = draft?.slot;
  const problem = slot && (slots.some((s, i) => i !== draft.index && s.startTime === slot.startTime)
    ? 'A slot already starts at this time.' : slotIssue(slot, start, end, breaks));
  function change(next: SlotGeneration) {
    setGenerationError('');
    onSettings(next);
  }
  function addBreak() {
    const from = start < '12:00' && end > '12:00' && !breaks.length ? '12:00' : breaks.at(-1)?.to || start;
    const to = sessionEnd(from, 60);
    change({ interval, breaks: [...breaks, { from, to: !to || to > end ? end : to }] });
  }
  function generate() {
    const result = generateSessions(start, end, duration, settings);
    setGenerationError(result.error || '');
    if (result.error || (slots.length && !window.confirm('Replace current slots and their capacity overrides with the generated schedule?'))) return;
    onSlots(result.slots.map(item => {
      const original = slots.find(s => s.startTime === item.startTime);
      return original ? { ...item, slotCode: original.slotCode, label: original.label } : item;
    }));
  }
  function edit(index: number) {
    const next = slots[index] ?? generateSessions(start, end, duration, settings).slots
      .find(candidate => !slots.some(s => s.startTime === candidate.startTime)) ??
      { startTime: start, endTime: sessionEnd(start, duration), slotCode: start };
    setGenerationError('');
    setDraft({ index, slot: next });
    onEditing(true);
  }
  function close() {
    setDraft(undefined);
    onEditing(false);
  }
  function update() {
    if (!draft || !slot || problem) return;
    const next = slots.filter((_, i) => i !== draft.index);
    const code = slot.startTime === slots[draft.index]?.startTime ? slot.slotCode : slot.startTime;
    next.push({ ...slot, slotCode: code });
    onSlots(next.sort((a, b) => a.startTime.localeCompare(b.startTime)));
    close();
  }
  return <div className="slot-grid-editor" data-invalid-field={Boolean(error)}>
    <div className="slot-tools">
      <Field label="Start interval"><select value={interval} disabled={editing} onChange={e => change({ ...settings, interval: Number(e.target.value) })}>
        {vendorSlotLengths.map(n => <option key={n} value={n}>{n} min</option>)}
      </select></Field>
      <span className="slot-hint">{duration > 0 ? duration + ' min per session' : 'Set the activity duration above'}
        {duration > interval && ' · Generated sessions may overlap'}</span>
      <button type="button" className="btn" onClick={generate} disabled={editing}>Generate slots</button>
    </div>
    <label className="wizard-check"><input type="checkbox" checked={!!breaks.length} disabled={editing}
      onChange={e => e.target.checked ? addBreak() : change({ interval, breaks: [] })} /> Exclude break times</label>
    {breaks.map((pause, i) => <div className="slot-tools" key={i}>
      {(['from', 'to'] as const).map(key => <TimePicker key={key} label={'Break ' + (i + 1) + ' ' + key}
        disabled={editing} value={pause[key]} onChange={time => change({ interval, breaks: breaks.map((b, j) => j === i ? { ...b, [key]: time } : b) })} />)}
      <button className="link-button" type="button" disabled={editing} onClick={() => change({ interval, breaks: breaks.filter((_, j) => i !== j) })}>Remove break {i + 1}</button>
    </div>)}
    {!!breaks.length && <div className="slot-actions">
      <button className="btn small" type="button" disabled={editing || breaks.length >= 60} onClick={addBreak}>+ Add break</button>
      <span className="slot-hint">Generate again or edit slots to keep the whole break free.</span>
    </div>}
    {(generationError || error) && <span role="alert" className="field-error">{generationError || error}</span>}
    <div className="slot-actions">
      <strong>{slots.length} {slots.length === 1 ? 'slot' : 'slots'} · {total} {unit} a day</strong>
      <button type="button" className="btn small" disabled={editing || slots.length >= 60} onClick={() => edit(-1)}>+ Add slot</button>
    </div>
    <div className="slot-chips">
      {slots.map((s, i) => {
        const label = displayTime(s.startTime);
        const info = label + ' – ' + displayTime(s.endTime) + ' · ' + (s.defaultCapacity ?? capacity) + ' ' + unit;
        return <div key={s.slotCode} className="slot-chip" data-selected={draft?.index === i}
          data-error={!!slotIssue(s, start, end, breaks)}>
          <button type="button" title={info} aria-label={'Edit ' + info} disabled={editing} onClick={() => edit(i)}>
            {label}{s.defaultCapacity != null && <span> · {s.defaultCapacity}</span>}
          </button>
          <button type="button" disabled={editing} aria-label={'Remove slot ' + label}
            onClick={() => onSlots(slots.filter((_, j) => j !== i))}>×</button>
        </div>;
      })}
    </div>
    {editing && draft && slot && <div ref={editor} className="plan-inset slot-edit" role="group" aria-label="Slot details">
      <strong>{draft.index < 0 ? 'Add slot' : 'Edit slot'}</strong>
      <div className="slot-tools">
        <TimePicker label="Slot starts" value={slot.startTime} onChange={time => setDraft({ ...draft, slot: { ...slot, startTime: time, endTime: sessionEnd(time, duration) } })} />
        <TimePicker label="Slot ends" hint="Calculated from duration. Adjust for exceptions." value={slot.endTime} onChange={time => setDraft({ ...draft, slot: { ...slot, endTime: time } })} />
        <Field label={'Slot ' + unit}><input type="number" min="0" max="100000" placeholder={capacity} value={slot.defaultCapacity ?? ''}
          onChange={e => setDraft({ ...draft, slot: { ...slot, defaultCapacity: e.target.value === '' ? undefined : Number(e.target.value) } })} /></Field>
      </div>
      {problem && <span className="field-error" role="alert">{problem}</span>}
      <div className="slot-actions">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button type="button" className="btn primary" disabled={!!problem} onClick={update}>{draft.index < 0 ? 'Add slot' : 'Update slot'}</button>
      </div>
    </div>}
  </div>;
}
