export const productQcChecks = [
  { key: 'CONTENT', label: 'Title and description are accurate, with no contact details or links' },
  { key: 'IMAGES', label: 'Photos are original, show the real activity and have no watermarks' },
  { key: 'INCLUSIONS_AND_PRICE', label: 'Inclusions and exclusions match the price, inventory and cutoff' },
  { key: 'RATE_PARITY', label: 'The vendor’s own site does not undercut the Voya price' },
  { key: 'VENUE_AND_TRANSFERS', label: 'Meeting point pin, directions and transfers are correct' },
  { key: 'CANCELLATION_AND_SAFETY', label: 'Cancellation, safety limits and voucher instructions are appropriate' },
  { key: 'ACTIVITY_LICENCE', label: 'Licence covers this activity' },
] as const;
