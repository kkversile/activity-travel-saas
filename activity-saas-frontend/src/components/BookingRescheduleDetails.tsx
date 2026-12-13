import type { BookingRescheduleRequest, RescheduleSession } from '../api';

const serviceDay = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
const statusLabels = {
  PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Declined', WITHDRAWN: 'Withdrawn',
};

export function rescheduleSessionLabel(session: RescheduleSession) {
  return [rescheduleDayLabel(session), session.localStartTime, session.timezone].filter(Boolean).join(' · ');
}

export function rescheduleDayLabel(session: RescheduleSession) {
  return serviceDay.format(new Date(session.serviceDate));
}

export default function BookingRescheduleDetails({ request }: { request: BookingRescheduleRequest }) {
  return <>
    <p role="status">{statusLabels[request.status]}</p>
    <dl className="booking-facts">
      <dt>Original departure</dt><dd>{rescheduleSessionLabel(request.originalSession)}</dd>
      <dt>Requested departure</dt><dd>{rescheduleSessionLabel(request.requestedSession)}</dd>
      <dt>Request reason</dt><dd>{request.reason}</dd>
      {request.decisionNote && <><dt>Decision note</dt><dd>{request.decisionNote}</dd></>}
    </dl>
  </>;
}
