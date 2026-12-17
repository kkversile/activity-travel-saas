import { useState } from 'react';
import { API_BASE } from '../api';
import './marketplace-photo.css';

export type MarketplaceMedia = {
  id: string;
  kind: 'IMAGE' | 'VIDEO';
  url: string | null;
  description?: string | null;
  aiGenerated?: boolean;
};

type Props = {
  media?: MarketplaceMedia | null;
  productName: string;
  gallery?: boolean;
};

export default function MarketplacePhoto({ media, productName, gallery = false }: Props) {
  const url = media?.kind === 'VIDEO' ? '' : media?.url?.trim() || '';
  const src = url.startsWith('/api/') ? API_BASE + url.slice(4) : url;
  const [failedSrc, setFailedSrc] = useState<string>();

  return (
    <div className={gallery ? 'marketplace-photo marketplace-photo-gallery' : 'marketplace-photo listing-thumb'}>
      {src && failedSrc !== src ? (
        <>
        {media?.aiGenerated && <span className="illustration-disclosure">AI illustration</span>}
        <img
          src={src}
          width={gallery ? 220 : 64}
          height={gallery ? 140 : 56}
          loading="lazy"
          decoding="async"
          alt={media?.description?.trim() || productName}
          onError={() => setFailedSrc(src)}
        />
        </>
      ) : (
        <span className="marketplace-photo-empty" role="img" aria-label={`No photo available for ${productName}`}>
          <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <circle cx="9" cy="9" r="1.6" />
            <path d="m3 17 4-4 3 3 5-5 6 6" />
          </svg>
          {gallery && 'No photo available'}
        </span>
      )}
    </div>
  );
}
