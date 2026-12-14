import './guest-reviews.css';

export type Feedback = {
  reviewerName?: string | null; rating: number; comment?: string | null; reviewedAt: string;
  photos?: string[]; topics?: string[]; vendorReply?: string | null;
};
export type PrivateLink = { url: string; qr: string; expiresAt: string };

export function ReviewLink({ link }: { link: PrivateLink }) {
  return <div className="gr-link">
    <img src={link.qr} alt="Private guest review QR code" width="194" height="194" />
    <div><strong>Private review invitation</strong><p>Only share with the guest. One review per booking. Expires {new Date(link.expiresAt).toLocaleDateString('en-IN')}.</p>
      <a href={link.url} target="_blank" rel="noreferrer">Open review form ↗</a> · <a download="guest-review.png" href={link.qr}>Download QR</a>
    </div>
  </div>;
}

export function GuestExtras({ item }: { item: Pick<Feedback, 'topics' | 'photos'> }) {
  return <>
    {!!item.topics?.length && <div className="gr-tags">{item.topics.map(topic => <span key={topic}>{topic}</span>)}</div>}
    {!!item.photos?.length && <div className="gr-photos">{item.photos.map((src, index) =>
      <details key={index}><summary><img src={src} loading="lazy" alt={'Guest photo ' + (index + 1)} /></summary>
        <img src={src} alt="Expanded guest photo" /></details>)}</div>}
  </>;
}

export function GuestFeedback({ reviews }: { reviews?: Feedback[] }) {
  if (!reviews?.length) return null;
  return <details className="gr-public">
    <summary>Verified guest reviews ({reviews.length})</summary>
    {reviews.length === 6 && <small>Showing the six most recent reviews</small>}
    {reviews.map((item, i) => <div className="gr-comment" key={i}>
      <b>{item.reviewerName || 'Guest'}</b> · <span aria-label={item.rating + ' out of 5'}>{'★'.repeat(item.rating)}{'☆'.repeat(5 - item.rating)}</span>
      <small> · {new Date(item.reviewedAt).toLocaleDateString('en-IN')}</small>
      <p>{item.comment}</p>
      <GuestExtras item={item} />
      {item.vendorReply && <blockquote><strong>Host reply</strong><p>{item.vendorReply}</p></blockquote>}
    </div>)}
  </details>;
}
