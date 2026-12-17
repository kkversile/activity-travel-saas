import type { SessionSlot } from '../../../../activity-saas-backend/src/common/vendor-slot-grid';

export const weekdays = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function shortTime(value: string) {
  const hour = Number(value.slice(0, 2));
  const minute = value.slice(3, 5);
  return (hour % 12 || 12) + (minute === '00' ? '' : ':' + minute) + (hour < 12 ? ' am' : ' pm');
}

function serviceDays(days: string[]) {
  const selected = weekdays.filter(day => days.includes(day));
  if (selected.length === 7) return 'Daily';
  const labels = selected.map(day => day[0] + day.slice(1).toLowerCase());
  if (selected.length > 2 && weekdays.indexOf(selected.at(-1)!) - weekdays.indexOf(selected[0]) === selected.length - 1) {
    return labels[0] + '–' + labels.at(-1);
  }
  return labels.join(', ');
}

const timeMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function RatePlanSchedulePreview({ mode, days, start, end, inventoryLabel, capacity, slots, validityDays,
  dailyTicketSalesLimit, dailyVisitorLimit }: {
  mode: 'TIMED' | 'DATE' | 'OPEN'; days: string[]; start: string; end: string;
  inventoryLabel: string; capacity: string; slots: SessionSlot[]; validityDays?: number;
  dailyTicketSalesLimit?: number; dailyVisitorLimit?: number;
}) {
  const week = serviceDays(days);
  const unit = (count: number) => count === 1 ? inventoryLabel.slice(0, -1) : inventoryLabel;
  const configuredCapacity = /^\d+$/.test(capacity) ? Number(capacity) : undefined;
  let description: string;
  let departures: { start: string; capacity?: number }[] = [];
  if (mode === 'OPEN') {
    const duration = validityDays ?? 90;
    description = Number.isInteger(duration) && duration >= 1 && duration <= 365
      ? 'Buy without choosing a date. Valid for ' + duration + (duration === 1 ? ' day' : ' days') + ' from purchase.'
      : 'Buy without choosing a date. Ticket validity needs review.';
    if (dailyTicketSalesLimit) description += ' Up to ' + dailyTicketSalesLimit + (dailyTicketSalesLimit === 1 ? ' ticket sold' : ' tickets sold') + ' per day.';
    if (dailyVisitorLimit) description += ' Up to ' + dailyVisitorLimit + (dailyVisitorLimit === 1 ? ' visitor' : ' visitors') + ' per day.';
  } else if (!week) {
    description = 'Choose the operating days to preview what guests can book.';
  } else if (mode === 'DATE') {
    description = !start || !end || start >= end ? 'Set valid operating hours to preview entry times.' :
      week + ', choose a date and arrive any time from ' + shortTime(start) + ' to ' + shortTime(end) + '.' +
      (configuredCapacity === undefined ? '' : ' ' + configuredCapacity + ' ' + unit(configuredCapacity) + ' per day.');
  } else {
    departures = slots.filter(slot => slot.startTime).map(slot => ({
      start: slot.startTime, capacity: slot.defaultCapacity ?? configuredCapacity,
    })).sort((a, b) => a.start.localeCompare(b.start));
    if (!departures.length) description = 'Add departure times to preview what guests can book.';
    else {
      const first = departures[0], last = departures.at(-1)!;
      const interval = departures.length > 1 ? timeMinutes(departures[1].start) - timeMinutes(first.start) : 0;
      const regular = departures.length > 2 && interval > 0 && departures.every((slot, index) =>
        timeMinutes(slot.start) - timeMinutes(first.start) === index * interval);
      const constantCapacity = departures.every(slot => slot.capacity === first.capacity);
      const times = regular ? (interval === 60 ? 'every hour' : 'every ' + interval + ' minutes') +
        ' from ' + shortTime(first.start) + ' to ' + shortTime(last.start) :
        departures.length <= 3 ? 'at ' + departures.map(slot => shortTime(slot.start)).join(', ') :
          departures.length + ' departures from ' + shortTime(first.start) + ' to ' + shortTime(last.start);
      description = week + ', ' + times +
        (constantCapacity && first.capacity !== undefined ? ', ' + first.capacity + ' ' + unit(first.capacity) + ' per departure' :
          constantCapacity ? '' : ', capacity varies by departure') + '.';
      if (constantCapacity && (regular || departures.length <= 3)) departures = [];
    }
  }
  return <section className="plan-inset plan-schedule-preview" aria-label="Schedule preview">
    <strong>{({ TIMED: 'Timed tickets', DATE: 'Date-only tickets', OPEN: 'Open-dated tickets' })[mode]}</strong>
    <p>{description}</p>
    {departures.length > 0 && <details className="advanced-details">
      <summary>Departure times</summary>
      <ul>{departures.map(slot => <li key={slot.start}>{shortTime(slot.start)}
        {slot.capacity !== undefined && ' · ' + slot.capacity + ' ' + unit(slot.capacity)}</li>)}</ul>
    </details>}
  </section>;
}
