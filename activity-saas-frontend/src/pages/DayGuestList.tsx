import type { GuestListLocation, SavedPickupDetails } from '../../../activity-saas-backend/src/common/booking-pickup';

type GuestListBooking = {
  bookingCode: string;
  pax: number;
  leadTravellerName: string | null;
  pickup: SavedPickupDetails | null;
  pnrReference: string | null;
  voucherStatus: string;
  checkInStatus: string;
};

export type GuestManifest = {
  sessions: {
    sessionId: string;
    localStartTime: string | null;
    product: { productName?: string };
    variant: { name?: string };
    pickupGroups: { key: string; location: GuestListLocation; bookings: GuestListBooking[] }[];
  }[];
};

export default function DayGuestList({ manifest }: { manifest: GuestManifest | null }) {
  if (!manifest?.sessions.length) return <p className="empty">No bookings on this guest list.</p>;

  return <div className="table-wrap" role="region" aria-label="Guest list by pickup address" tabIndex={0}><table className="guest-manifest" role="table">
    <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Time</th><th role="columnheader" scope="col">Product / Variant</th><th role="columnheader" scope="col">Booking</th>
      <th role="columnheader" scope="col">Lead traveller</th><th role="columnheader" scope="col" className="r">Guests</th><th role="columnheader" scope="col">Pickup contact</th>
      <th role="columnheader" scope="col">PNR</th><th role="columnheader" scope="col">Voucher</th><th role="columnheader" scope="col">Check-in</th></tr></thead>
    {manifest.sessions.flatMap(session => session.pickupGroups.map(group => (
      <tbody role="rowgroup" key={JSON.stringify([session.sessionId, group.key])}>
        <tr role="row" className="guest-manifest-location"><th role="rowheader" colSpan={9} scope="rowgroup">
          <span>{group.location.kind === 'pickup'
            ? group.location.address ? <>Pickup · {group.location.address}</> : 'Pickup address unavailable'
            : group.location.address ? <>Meet at venue · {group.location.address}</> : 'Common meeting point'}
            {group.location.postalCode && <> · PIN {group.location.postalCode}</>}
          </span>
        </th></tr>
        {group.bookings.map(row => <tr role="row" key={row.bookingCode}>
          <td role="cell" data-label="Time">{session.localStartTime || '—'}</td>
          <td role="cell" data-label="Product / Variant">{[session.product.productName, session.variant.name].filter(Boolean).join(' / ') || '—'}</td>
          <td role="cell" data-label="Booking" className="mono">{row.bookingCode}</td><td role="cell" data-label="Lead traveller">{row.leadTravellerName || '—'}</td><td role="cell" data-label="Guests" className="r">{row.pax}</td>
          <td role="cell" data-label="Pickup contact" className="guest-manifest-contact">
            {row.pickup?.landmark && <div><b>Landmark</b> {row.pickup.landmark}</div>}
            {row.pickup?.phone && <div><b>Phone</b> {row.pickup.phone}</div>}
            {!row.pickup?.landmark && !row.pickup?.phone && '—'}
          </td>
          <td role="cell" data-label="PNR">{row.pnrReference || '—'}</td><td role="cell" data-label="Voucher">{row.voucherStatus}</td><td role="cell" data-label="Check-in">{row.checkInStatus}</td>
        </tr>)}
      </tbody>
    )))}
  </table></div>;
}
