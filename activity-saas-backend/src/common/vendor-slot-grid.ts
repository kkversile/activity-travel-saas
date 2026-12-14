import { slotTime, timeMinutes } from './activity-slots';
import { vendorSlotLengths } from './vendor-editor-rules';

export type BreakWindow = { from: string; to: string };
export type SlotGeneration = { interval: number; breaks: BreakWindow[] };
export type SessionSlot = { slotCode: string; startTime: string; endTime: string; defaultCapacity?: number | null; label?: string };

export function breakIssue(start: string, end: string, breaks: BreakWindow[]) {
  const sorted = [...breaks].sort((a, b) => a.from.localeCompare(b.from));
  for (const [i, item] of sorted.entries()) {
    if (!item.from || !item.to || item.from >= item.to || item.from < start || item.to > end)
      return 'Choose a break inside operating hours with an end after its start.';
    if (i && item.from < sorted[i - 1].to) return 'Breaks cannot overlap.';
  }
}

export function slotIssue(slot: Pick<SessionSlot, 'startTime' | 'endTime' | 'defaultCapacity'>, start: string, end: string, breaks: BreakWindow[]) {
  if (!slot.startTime || slot.startTime < start || slot.startTime >= end) return 'Choose a start inside operating hours.';
  if (!slot.endTime || slot.endTime <= slot.startTime || slot.endTime > end) return 'End after the start and no later than closing.';
  if (breaks.some(b => slot.startTime < b.to && slot.endTime > b.from)) return 'This slot overlaps a break.';
  const count = slot.defaultCapacity;
  if (count != null && (!Number.isInteger(count) || count < 0 || count > 100000)) return 'Enter a whole capacity between 0 and 100,000.';
}

export function sessionEnd(start: string, duration: number) {
  if (!start || !Number.isInteger(duration) || duration <= 0) return '';
  const end = timeMinutes(start) + duration;
  return end < 1440 ? slotTime(end) : '';
}

export function generateSessions(start: string, end: string, duration: number, settings: SlotGeneration) {
  const slots: SessionSlot[] = [];
  if (!start || !end || start >= end) return { slots, error: 'Choose valid operating hours.' };
  if (!Number.isInteger(duration) || duration < 1) return { slots, error: 'Enter an activity duration in whole minutes first.' };
  if (!vendorSlotLengths.some(n => n === settings.interval)) return { slots, error: 'Select a start interval.' };
  const error = breakIssue(start, end, settings.breaks);
  if (error) return { slots, error };
  const closing = timeMinutes(end);
  for (let at = timeMinutes(start); at + duration <= closing; at += settings.interval) {
    const startTime = slotTime(at);
    const slot = { slotCode: startTime, startTime, endTime: slotTime(at + duration) };
    if (!slotIssue(slot, start, end, settings.breaks)) slots.push(slot);
  }
  if (!slots.length) return { slots, error: 'No full activity fits. Check the duration, opening hours and breaks.' };
  if (slots.length > 60) return { slots, error: 'Choose a longer interval to generate at most 60 slots.' };
  return { slots };
}
