import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { PRODUCT_PHOTO_MIN_WIDTH, PRODUCT_PHOTO_MIN_HEIGHT } from '../common/product-photo';
import { prepareWebPhoto, verifyWebPhoto, webCandidate, webUrl, type PhotoActor } from './web-photo';
import type { WebImage } from './providers/openai.provider';
import { photoSearchTerms, rankPhotos, MAX_SUGGESTED_PHOTOS, PhotoSelection, SuggestedPhoto, WebPhotoResults } from '../common/suggested-photos';

const headers = { 'User-Agent': 'VoyaPhotoSearch/1.0 (https://demo.dhisoft.in/voya/)' };
const maxBytes = 20 * 1024 * 1024;
const maxPixels = 45_000_000;
type Page = {
  pageid: number; title: string; index?: number;
  imageinfo?: Array<{
    width: number; height: number; size: number; mime: string; sha1: string;
    url: string; thumburl: string; descriptionurl: string;
    extmetadata?: Record<string, { value: string }>;
  }>;
};
type Candidate = SuggestedPhoto & { original: string };
export type PreparedSuggestion = Pick<SuggestedPhoto, 'id' | 'title' | 'sourceUrl'> & {
  buffer: Buffer; license?: string; webSource?: string; credit?: string;
};

function candidate(page: Page): Candidate[] {
  const file = page.imageinfo?.[0];
  const license = file?.extmetadata?.LicenseShortName?.value;
  if (!file || (license !== 'CC0' && license !== 'Public domain') ||
      file.extmetadata?.AttributionRequired?.value !== 'false' ||
      !/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//.test(file.url) ||
      !/^https:\/\/(?:upload|thumb)\.wikimedia\.org\//.test(file.thumburl) ||
      !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(file.descriptionurl) ||
      !/^[a-f0-9]{40}$/.test(file.sha1) || !/^image\/(jpeg|png|webp)$/.test(file.mime) ||
      file.width < PRODUCT_PHOTO_MIN_WIDTH || file.height < PRODUCT_PHOTO_MIN_HEIGHT ||
      file.width * file.height > maxPixels || file.size > maxBytes ||
      file.width / file.height > 2.56 || file.height / file.width > 1.7) return [];
  const title = page.title.replace(/^File:/, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ').slice(0, 140);
  if (/logo|locator map|diagram|flag of|coat of arms|collage/i.test(title)) return [];
  const description = file.extmetadata?.ImageDescription?.value?.slice(0, 1500)
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 380);
  return [{ description, id: page.pageid + ':' + file.sha1, title, license, sourceUrl: file.descriptionurl,
    original: file.url, previewUrl: file.thumburl, width: file.width, height: file.height }];
}

async function commons(params: Record<string, string>) {
  const query = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2',
    prop: 'imageinfo', iiprop: 'url|size|mime|sha1|extmetadata', iiurlwidth: '500',
    iiextmetadatafilter: 'LicenseShortName|AttributionRequired|ImageDescription', ...params });
  const result = await fetch('https://commons.wikimedia.org/w/api.php?' + query, {
    headers, redirect: 'error', signal: AbortSignal.timeout(9500),
  });
  if (!result.ok) throw new Error('Photo lookup unavailable');
  const data = await result.json() as { query?: { pages: Page[] }; error?: unknown };
  if (data.error) throw new Error('Photo lookup unavailable');
  return (data.query?.pages || []).sort((a, b) => (a.index || 0) - (b.index || 0)).flatMap(candidate);
}

export async function searchPhotos(text: string, city = '', attempts = 3) {
  const clean = (s: string) => s.replace(/[^\p{L}\p{N}\s]/gu, ' ').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const terms = clean(text);
  if (!terms.length) throw new BadRequestException('Enter an activity or place to search.');
  const { place, locations, subject, focus } = photoSearchTerms(text, city);
  // Try the subject with the local name and its alternate spelling before
  // broadening. Keep the subject in the fallback instead of searching two city names.
  const phrases = [...new Set([
    [...locations, ...focus].join(' '),
    [...place, ...subject.slice(0, 1)].join(' '),
    [...locations].slice(-1).concat(focus.slice(0, 1)).join(' '),
    terms.slice(0, 2).join(' '),
  ].filter(Boolean))];
  let succeeded = false;
  for (const phrase of phrases.slice(0, attempts)) {
    try {
      const matches = await commons({ generator: 'search', gsrnamespace: '6', gsrlimit: '30',
        gsrsearch: phrase + ' filetype:bitmap incategory:CC-Zero|PD-self' });
      succeeded = true;
      const unique = new Map(matches.map(photo => [photo.id.split(':')[1], photo]));
      const eligible = [...unique.values()].map(({ original, ...photo }) => photo);
      const photos = rankPhotos(eligible, text, city).slice(0, 8);
      if (photos.length) return { photos, matched: phrase };
    } catch { /* Try a simpler query if the provider is busy. */ }
  }
  if (!succeeded) throw new ServiceUnavailableException('Photo search is busy. Try again or upload your own photos.');
  return { photos: [], matched: '' };
}

// Resolve known Commons files through the existing licence check.
function commonsFile(image: URL, source: URL) {
  const path = image.hostname === 'upload.wikimedia.org'
    ? image.pathname.match(/^\/wikipedia\/commons\/(?:thumb\/)?[a-f0-9]\/[a-f0-9]{2}\/([^/]+)/)?.[1]
    : undefined;
  try {
    const title = path ? 'File:' + decodeURIComponent(path)
      : source.hostname === 'commons.wikimedia.org' ? decodeURIComponent(source.pathname.replace(/^\/wiki\//, '')) : '';
    if (/^File:[^|#?/\x00-\x1f]{1,235}\.(jpe?g|png|webp)$/i.test(title)) return title.replace(/_/g, ' ');
  } catch { /* A malformed file name cannot be imported. */ }
}

export async function webPhotoResults(
  result: { images: WebImage[]; phrase: string }, query: string, city = '', actor?: PhotoActor,
): Promise<WebPhotoResults> {
  const seen = new Set<string>();
  const hits = result.images.flatMap(hit => {
    const source = webUrl(hit.source_website_url);
    const image = webUrl(hit.image_url);
    if (!source || !image || seen.has(image.href)) return [];
    seen.add(image.href);
    const thumb = webUrl(hit.thumbnail_url);
    const previewUrl = thumb?.hostname === 'images.openai.com' ? thumb.href : undefined;
    const title = typeof hit.caption === 'string' && hit.caption.trim() ? hit.caption.trim().slice(0, 150) : source.hostname;
    return [{ file: commonsFile(image, source), image, source, hit, reference: { sourceUrl: source.href, title, previewUrl } }];
  });
  const files = [...new Set(hits.flatMap(hit => hit.file ? [hit.file] : []))];
  const phrase = result.phrase;
  const expand = phrase && phrase.toLowerCase() !== query.trim().toLowerCase();
  // Resolve exact matches first, then supplement with the model's refined search terms.
  const [exact, related] = await Promise.all([
    files.length ? commons({ titles: files.join('|') }).catch(() => []) : [],
    expand ? searchPhotos(phrase, city, 2).catch(() => null) : null,
  ]);
  const byFile = new Map(exact.map(p => [commonsFile(new URL(p.original), new URL(p.sourceUrl)), p]));
  const ordered = files.flatMap(file => {
    const match = byFile.get(file);
    if (!match) return [];
    const { original, ...safe } = match;
    return [safe];
  });
  const photos = new Map<string, SuggestedPhoto>();
  for (const p of [...ordered, ...(related?.photos || [])]) {
    const hash = p.id.split(':')[1];
    if (!photos.has(hash)) photos.set(hash, p);
  }
  const references: WebPhotoResults['references'] = [];
  for (const { file, image, source, reference, hit } of hits) {
    if (file && byFile.has(file)) continue;
    const photo = actor && !file && webCandidate(actor, image, source, reference.title, reference.previewUrl,
      hit.image_width, hit.image_height);
    if (photo) photos.set(photo.id, photo);
    else if (references.length < 8) references.push(reference);
  }
  return { photos: [...photos.values()], references, matched: related?.matched || query };
}

async function prepare(photo: Candidate): Promise<PreparedSuggestion> {
  const response = await fetch(photo.original, { headers, redirect: 'error', signal: AbortSignal.timeout(18000) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) throw new Error();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) throw new Error();
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  if (createHash('sha1').update(bytes).digest('hex') !== photo.id.split(':')[1]) throw new Error();
  const buffer = await sharp(bytes, { limitInputPixels: maxPixels, failOn: 'error' }).rotate()
    .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 89 }).toBuffer();
  return { ...photo, buffer };
}

export async function prepareSelection(selection: PhotoSelection, actor?: PhotoActor) {
  const { ids, coverId, confirmed } = selection;
  if (confirmed !== true || !Array.isArray(ids) || !ids.length || ids.length > MAX_SUGGESTED_PHOTOS ||
      ids.some(id => typeof id !== 'string' || !/^(?:\d{1,12}:[0-9a-f]{40}|web:[a-f0-9]{64})$/.test(id)) ||
      new Set(ids.map(id => id.split(':')[1])).size !== ids.length || (coverId != null && !ids.includes(coverId))) {
    throw new BadRequestException('Select up to five different photos and confirm their use.');
  }
  const commonsIds = ids.filter(id => !id.startsWith('web:'));
  const permissions = selection.web || [];
  if (!Array.isArray(permissions) || permissions.length !== ids.length - commonsIds.length ||
    permissions.some(item => !item || !ids.includes(item.id) || !item.id.startsWith('web:')) ||
    new Set(permissions.map(item => item.id)).size !== permissions.length || (permissions.length && !actor)) {
    throw new BadRequestException('Confirm usage rights for each selected web photo.');
  }
  const claims = new Map(permissions.map(item => [item.id, verifyWebPhoto(actor!, item)]));
  try {
    const pages = commonsIds.length ? await commons({ pageids: commonsIds.map(id => id.split(':')[0]).join('|') }) : [];
    const photos: PreparedSuggestion[] = [];
    const hashes = new Set<string>();
    for (const id of ids) {
      const claim = claims.get(id);
      const match = pages.find(p => p.id === id);
      const photo = claim ? await prepareWebPhoto(claim) : match ? await prepare(match) : undefined;
      if (!photo) throw new ConflictException('A selected photo changed or is no longer eligible. Search again.');
      const hash = createHash('sha256').update(photo.buffer).digest('hex');
      if (hashes.has(hash)) throw new ConflictException('Two selections contain the same photo. Choose different photos.');
      hashes.add(hash);
      photos.push(photo);
    }
    return photos;
  } catch (error) {
    if (error instanceof ConflictException) throw error;
    throw new ServiceUnavailableException('Could not verify or download the selected photos. Retry or choose different photos.');
  }
}
