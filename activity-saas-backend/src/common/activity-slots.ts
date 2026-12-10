export type SlotPattern = { from: string; to: string; interval: number };
export type ActivitySlot = { slotCode: string; startTime: string; endTime?: string; label?: string };

export const defaultSlotPattern: SlotPattern = { from: '09:00', to: '17:00', interval: 30 };
const clockTime = /^([01]\d|2[0-3]):[0-5]\d$/;

export function timeMinutes(time: string) {
  if (!clockTime.test(time)) throw new Error('Enter a valid start time for each slot.');
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}
export function slotTime(minutes: number) {
  return String(Math.floor((minutes % 1440) / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

export function generateActivitySlots(pattern: SlotPattern): ActivitySlot[] {
  const first = timeMinutes(pattern.from);
  const last = timeMinutes(pattern.to);
  if (last <= first) throw new Error('The last slot time must be after the first.');
  if (!Number.isInteger(pattern.interval) || pattern.interval < 5 || pattern.interval > 240)
    throw new Error('Enter an interval between 5 and 240 minutes.');
  const count = Math.floor((last - first) / pattern.interval) + 1;
  if (count > 60) throw new Error('Choose at most 60 time slots.');
  return Array.from({ length: count }, (_, index) => {
    const time = slotTime(first + index * pattern.interval);
    return { slotCode: time, startTime: time };
  });
}

export function assertActivitySlots(slots: ActivitySlot[]) {
  if (slots.length < 1 || slots.length > 60) throw new Error('Choose between 1 and 60 time slots.');
  slots.forEach(slot => timeMinutes(slot.startTime));
  if (new Set(slots.map(slot => slot.startTime)).size !== slots.length) throw new Error('Each slot must have a unique start time.');
}
