import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { fetch } from 'undici';
import sharp from 'sharp';
import type { AuthUser } from '../common/auth.types';
import { PRODUCT_PHOTO_MIN_HEIGHT, PRODUCT_PHOTO_MIN_WIDTH } from '../common/product-photo';
import { WEB_RIGHTS, type SuggestedPhoto, type WebPhotoPermission } from '../common/suggested-photos';
import { publicDispatcher } from './public-https';

export type PhotoActor = Pick<AuthUser, 'tenantId' | 'sub'>;
export function webUrl(raw?: string) {
  if (!raw || typeof raw !== 'string' || raw.length > 4096) return;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return;
    if (url.protocol !== 'https:' || url.port) return;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
        /(^|\.)(google\.[a-z.]+|googleusercontent\.com|gstatic\.com|goo\.gl|local|internal)$/i.test(url.hostname)) return;
    return url;
  } catch { return; }
}

const restricted = /(^|\.)(?:googleapis\.com|ggpht\.com|localguidesconnect\.com|googleusercontent\.com|openai\.com|wikimedia\.org|wikipedia\.org|shutterstock\.com|istockphoto\.com|gettyimages\.[a-z.]+|alamy\.com|stock\.adobe\.com|ftcdn\.net|dreamstime\.com|depositphotos\.com|pinimg\.com|pinterest\.[a-z.]+|facebook\.com|fbcdn\.net|instagram\.com|cdninstagram\.com|tripadvisor\.[a-z.]+|tacdn\.com|booking\.com|bstatic\.com)$/i;
const maxBytes = 20 * 1024 * 1024;
const maxPixels = 45_000_000;

function permitted(url: URL) {
  return !restricted.test(url.hostname) &&
    ![...url.searchParams.keys()].some(key => /token|signature|auth|credential|api[-_]?key|^sig$|^x-amz-/i.test(key)) &&
    !/watermark|\/preview\/|\.(?:gif|svg|pdf|mp4)$/i.test(url.pathname);
}

type Claim = { imageUrl: string; sourceUrl: string; title: string; expires: number };
const idFor = (imageUrl: string) => 'web:' + createHash('sha256').update(imageUrl).digest('hex');

function signature(actor: PhotoActor, payload: string) {
  const secret = process.env.JWT_SECRET;
  if (!secret || !actor.tenantId || !actor.sub) throw new ServiceUnavailableException('Photo import unavailable.');
  return createHmac('sha256', secret)
    .update(JSON.stringify(['voya.web-photo.v1', actor.tenantId, actor.sub, WEB_RIGHTS, payload])).digest();
}

// The browser may choose among provider results, but cannot substitute a URL, source or caption.
export function webCandidate(actor: PhotoActor, image: URL, source: URL, title: string,
  previewUrl: string | undefined, width = 0, height = 0): SuggestedPhoto | undefined {
  if (!previewUrl || !permitted(image) || !permitted(source)) return;
  if ((width && width < PRODUCT_PHOTO_MIN_WIDTH) || (height && height < PRODUCT_PHOTO_MIN_HEIGHT)
    || width * height > maxPixels) return;
  image.hash = '';
  const claim: Claim = { imageUrl: image.href, sourceUrl: source.href, title, expires: Date.now() + 3600000 };
  const payload = Buffer.from(JSON.stringify(claim)).toString('base64url');
  const proof = payload + '.' + signature(actor, payload).toString('base64url');
  return { id: idFor(image.href), title, sourceUrl: source.href, previewUrl, width, height,
    license: 'Vendor permission', web: { proof, imageUrl: image.href } };
}

export function verifyWebPhoto(actor: PhotoActor, item: WebPhotoPermission) {
  const invalid = new BadRequestException('This web photo is invalid or expired. Remove it and search again.');
  const parts = typeof item.proof === 'string' ? item.proof.split('.') : [];
  if (parts.length !== 2 || !/^[\w-]{43}$/.test(parts[1])) throw invalid;
  const expected = signature(actor, parts[0]).toString('base64url');
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(parts[1]))) throw invalid;
  const claim = JSON.parse(Buffer.from(parts[0], 'base64url').toString()) as Claim;
  const image = webUrl(claim.imageUrl);
  const source = webUrl(claim.sourceUrl);
  if (claim.expires <= Date.now() || !image || !source || !permitted(image) || !permitted(source)
    || idFor(image.href) !== item.id) throw invalid;
  const credit = item.credit?.trim().replace(/\s+/g, ' ');
  return { ...claim, image, id: item.id, credit };
}

async function readImage(url: URL) {
  const signal = AbortSignal.timeout(12000);
  const dispatcher = await publicDispatcher(url);
  if (!dispatcher) throw new Error();
  try {
    const response = await fetch(url, { dispatcher, signal, redirect: 'error',
      headers: { 'User-Agent': 'VoyaPhotoImport/1.0', Accept: 'image/jpeg,image/png,image/webp' } });
    if (response.status !== 200 || !response.body || !/^image\/(?:jpeg|png|webp)\b/i.test(response.headers.get('content-type') || '')
      || Number(response.headers.get('content-length')) > maxBytes) throw new Error();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    await dispatcher.destroy();
  }
}

// Search the public CC0 library alongside web results. It uses the same signed
// selection, rights declaration and original-file checks as every other web publisher.
export async function directoryPhotos(actor: PhotoActor, city: string, phrase: string) {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const place = new Set(words(city));
  const subject = words(phrase).filter(w => !place.has(w) && !/^(a|of|the|guided|walk|tour|trip|in|morning|evening|sunrise|sunset|unsplash|site|com|org)$/.test(w));
  const search = [...place, ...subject.slice(0, place.size ? 1 : 2)].join(' ').trim();
  if (!search) return [];
  const params = new URLSearchParams({ search, per_page: '8', _embed: 'wp:featuredmedia' });
  const response = await globalThis.fetch('https://wordpress.org/photos/wp-json/wp/v2/photos?' + params, {
    signal: AbortSignal.timeout(5000), redirect: 'error', headers: { 'User-Agent': 'VoyaPhotoSearch/1.0' },
  });
  if (!response.ok) return [];
  type Entry = { link: string; title?: { rendered: string }; 'photo-thumbnail-url': string;
    _embedded?: { 'wp:featuredmedia'?: { source_url: string; media_details?: {
      width: number; height: number; filesize: number;
    } }[] } };
  const rows = await response.json() as Entry[];
  return rows.slice(0, 8).flatMap(row => {
    const media = row._embedded?.['wp:featuredmedia']?.[0];
    const info = media?.media_details;
    const image = webUrl(media?.source_url);
    const preview = webUrl(row['photo-thumbnail-url']);
    const page = webUrl(row.link);
    if (!info || !info.width || !info.height || info.filesize > maxBytes ||
        image?.hostname !== 'pd.w.org' || preview?.hostname !== 'pd.w.org' ||
        page?.hostname !== 'wordpress.org' || !page.pathname.startsWith('/photos/photo/')) return [];
    const title = row.title?.rendered?.replace(/&hellip;/g, '…').replace(/&amp;/g, '&').slice(0, 140) || search;
    const photo = webCandidate(actor, image, page, title, preview.href, info.width, info.height);
    return photo ? [{ ...photo, license: 'CC0' as const }] : [];
  }).slice(0, 5);
}

export async function prepareWebPhoto(claim: ReturnType<typeof verifyWebPhoto>) {
  const { id, image, sourceUrl, title, credit } = claim;
  try {
    const bytes = await readImage(image);
    const pipeline = sharp(bytes, { limitInputPixels: maxPixels, failOn: 'error' });
    const meta = await pipeline.metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format) || (meta.pages || 1) > 1) throw new Error();
    const { data: buffer, info } = await pipeline.rotate().resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 89 }).toBuffer({ resolveWithObject: true });
    if (info.width < PRODUCT_PHOTO_MIN_WIDTH || info.height < PRODUCT_PHOTO_MIN_HEIGHT) {
      throw new ConflictException('“' + title + '” is too small. Choose a photo of at least 1500 × 1000 pixels.');
    }
    return { id, title, sourceUrl: image.href, webSource: sourceUrl, credit, buffer };
  } catch (e) {
    if (e instanceof ConflictException) throw e;
    throw new ConflictException('Could not import “' + title + '”. Choose another photo or upload the original in Details & photos.');
  }
}
