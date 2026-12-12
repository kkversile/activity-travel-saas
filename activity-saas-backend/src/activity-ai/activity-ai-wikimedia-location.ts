import { validMeetingPin } from '../common/single-product-qc';
import { normalizeVenueName } from './activity-ai-location-evidence';
import type { PublishedLocationCandidate, PublishedLocationLead } from './activity-ai-location';

type Article = {
  title: string;
  fullurl?: string;
  extract?: string;
  pageprops?: { disambiguation?: string };
  coordinates?: Array<{ lat: number; lon: number; globe?: string; primary?: boolean }>;
};

const userAgent = 'VOYA Vendor Portal/1.0 (https://demo.dhisoft.in/voya) venue lookup';

function hasPhrase(text: string, phrase: string) {
  return ` ${text} `.includes(` ${phrase} `);
}

function titleMatches(title: string, name: string) {
  const expected = normalizeVenueName(name);
  return Boolean(expected) && (normalizeVenueName(title) === expected ||
    normalizeVenueName(title.split(/[,()]/)[0]) === expected);
}

async function queryArticles(params: Record<string, string>, name: string) {
  const url = new URL('https://en.wikipedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', prop: 'coordinates|extracts|info|pageprops',
    coprimary: 'all', exintro: '1', explaintext: '1', exlimit: '8', inprop: 'url', ppprop: 'disambiguation', ...params,
  }).toString();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500), headers: { 'User-Agent': userAgent } });
    if (!response.ok) return [];
    const data = await response.json() as { query?: { pages?: Article[]; redirects?: Array<{ from: string; to: string }> } };
    return (data.query?.pages ?? []).filter(article => article.pageprops?.disambiguation === undefined &&
      (titleMatches(article.title, name) || data.query?.redirects?.some(item =>
        titleMatches(item.from, name) && item.to === article.title)) &&
      article.fullurl?.startsWith('https://en.wikipedia.org/wiki/'));
  } catch {
    return [];
  }
}

async function findArticles(name: string, context: string[]) {
  if (!name.trim()) return [];
  const terms = [name.replace(/"/g, ' '), ...context].join(' ').slice(0, 255);
  return queryArticles({ generator: 'search', gsrnamespace: '0', gsrsearch: terms, gsrlimit: '8' }, name);
}

function articleCoordinates(article: Article, primaryOnly: boolean) {
  const coordinates = (article.coordinates ?? []).filter(c => (!primaryOnly || c.primary) &&
    (!c.globe || c.globe === 'earth') && validMeetingPin(c.lat, c.lon));
  const primary = coordinates.find(c => c.primary);
  return primary ?? (coordinates.length === 1 ? coordinates[0] : null);
}

export async function searchWikimediaVenue(query: string, lead?: PublishedLocationLead | null): Promise<PublishedLocationCandidate[]> {
  const [name, ...qualifiers] = query.split(',').map(part => part.trim()).filter(Boolean);
  if (!name || !qualifiers.length) return [];
  const names = [name, ...(lead && normalizeVenueName(lead.name) !== normalizeVenueName(name) ? [lead.name] : [])];
  const articles = await Promise.all([
    queryArticles({ titles: name, redirects: '1' }, name),
    ...names.map(term => findArticles(term, qualifiers)),
  ]);
  const locality = qualifiers.map(normalizeVenueName).filter(Boolean);
  const matches = new Map<string, PublishedLocationCandidate>();
  for (const article of articles.flat()) {
    const context = normalizeVenueName([article.title, article.extract].join(' '));
    if (!locality.some(phrase => hasPhrase(context, phrase))) continue;
    const point = articleCoordinates(article, false);
    if (!point || !article.fullurl) continue;
    matches.set(article.fullurl, {
      name: article.title, lat: point.lat, lon: point.lon,
      source: { title: `${article.title} · Wikipedia`, url: article.fullurl },
      evidence: `Published latitude ${point.lat} · Longitude ${point.lon}`,
    });
  }
  return [...matches.values()];
}

export async function findLocationCodeReference(query: string, lead: PublishedLocationLead) {
  const [, ...explicit] = query.split(',').map(part => part.trim()).filter(Boolean);
  const published = lead.address.split(/[,;]/).map(part => part.trim().replace(/\s+\d{4,10}$/, '')).filter(part => /^[\p{L}][\p{L}\p{M} ]{2,45}$/u.test(part));
  const localities = explicit.length ? explicit : published;
  const hints = [...explicit, ...published].map(normalizeVenueName).filter(Boolean);
  for (const locality of localities.slice(0, 2)) {
    const key = normalizeVenueName(locality);
    const context = hints.filter(hint => hint !== key).slice(-2);
    let articles = await findArticles(locality, context);
    if (!articles.length && context.length) articles = await findArticles(locality, []);
    const viable = articles.filter(article => articleCoordinates(article, true) &&
      (!context.length || context.some(phrase => hasPhrase(normalizeVenueName([article.title, article.extract].join(' ')), phrase))));
    if (viable.length === 1) return articleCoordinates(viable[0], true);

    // Exact, unambiguous locality articles remain useful when the source omits the district or state.
    const exact = articles.filter(article => normalizeVenueName(article.title) === key && articleCoordinates(article, true));
    if (exact.length === 1) return articleCoordinates(exact[0], true);
  }
  return null;
}
