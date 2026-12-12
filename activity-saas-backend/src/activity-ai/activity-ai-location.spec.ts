import { decodeLocationCode, findPublishedLocationCodes } from './activity-ai-plus-code';
import { findPublishedLocation, parsePublishedGeoCoordinates } from './activity-ai-geo-coordinates';
import { publishedLocationCandidate, publishedLocationLead } from './activity-ai-location';
import type { AiProviderResult } from './providers/ai-provider.interface';

const source = { url: 'https://example.org/venues/museum', title: 'Museum visitor information' };
const evidence = 'Latitude 9.98514° ... Longitude -76.26759°';
const reply = (excerpt = evidence): AiProviderResult => ({
  content: { text: `NAME: Museum\nCOORDINATES: 9.98514, -76.26759\nEVIDENCE: "${excerpt}"` },
  model: 'test-model',
  metadata: { webSearch: true },
  webSources: [source],
});

describe('publishedLocationCandidate', () => {
  it('accepts a web citation and evidence that matches both signed coordinates', () => {
    expect(publishedLocationCandidate(reply())).toEqual({
      name: 'Museum', lat: 9.98514, lon: -76.26759, evidence: `"${evidence}"`, source,
    });
  });

  it('uses coordinates and an address from one cited response without another OpenAI search', async () => {
    const address = 'Museum Road, Munnar, Kerala, India';
    const generate = jest.fn().mockResolvedValue({
      ...reply(),
      content: { text: `NAME: Museum\nCOORDINATES: 9.98514, -76.26759\nADDRESS: ${address}\nEVIDENCE: "${evidence}"` },
    });
    await expect(findPublishedLocation({ generate }, 'Museum')).resolves.toMatchObject({
      candidate: { name: 'Museum', address, lat: 9.98514, lon: -76.26759, source },
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it.each<AiProviderResult>([
    { ...reply(), metadata: { webSearch: false } },
    { ...reply(), webSources: [] },
    { ...reply(), webSources: [source, { ...source, url: 'https://example.org/another' }] },
    { ...reply(), webSources: [{ ...source, url: 'https://maps.google.com/venue' }] },
    { ...reply(), content: { text: 'NO_MATCH' } },
    { ...reply(), content: { text: 'NAME: Museum\nCOORDINATES: 99.98, 76.26\nEVIDENCE: 99.98, 76.26' } },
    reply('Latitude 9.98514° ... Longitude 76.26759°'),
    reply('A pin is available on the map.'),
  ])('rejects a result without valid published evidence (%#)', result => {
    expect(publishedLocationCandidate(result)).toBeNull();
  });
});

describe('publishedLocationLead', () => {
  const address = 'Panniyarkutty, Munnar, Kerala 685565, India';
  const lead = { ...reply(), content: { text: `NAME: Ripple Adventures\nADDRESS: ${address}` } };

  it('keeps a sourced name and address usable when no exact coordinates are available', () => {
    expect(publishedLocationLead(lead)).toEqual({ name: 'Ripple Adventures', address, source, sources: [source] });
    expect(publishedLocationCandidate(lead)).toBeNull();
  });

  it('requires a public citation for a lead', () => {
    expect(publishedLocationLead({ ...lead, webSources: [] })).toBeNull();
    expect(publishedLocationLead(reply())).toBeNull();
  });
});

describe('parsePublishedGeoCoordinates', () => {
  const name = 'Valley Zipline - Riverside';
  const entry = {
    '@type': 'TouristAttraction', name,
    geo: { '@type': 'GeoCoordinates', latitude: '9.984299', longitude: '77.061035' },
  };
  const html = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
  it('reads a venue pin from a JSON-LD graph regardless of the publisher', () => {
    const address = { '@type': 'PostalAddress', streetAddress: 'River Road', addressLocality: 'Munnar', postalCode: '685566' };
    expect(parsePublishedGeoCoordinates(html({ '@graph': [{ ...entry, address }] }), 'Valley Zipline Riverside', source))
      .toMatchObject({ lat: 9.984299, lon: 77.061035, address: 'River Road, Munnar, 685566', source });
    expect(parsePublishedGeoCoordinates(html({ mainEntity: entry }), name, source))
      .toMatchObject({ lat: 9.984299, lon: 77.061035 });
  });

  it('rejects a different attraction, invalid coordinates, comments and conflicting pins', () => {
    const conflicting = { ...entry, geo: { ...entry.geo, longitude: '75.12' } };
    expect(parsePublishedGeoCoordinates(html(entry), 'Nearby Waterfall', source)).toBeNull();
    expect(parsePublishedGeoCoordinates(html({ ...entry, geo: { ...entry.geo, latitude: '200' } }), name, source)).toBeNull();
    expect(parsePublishedGeoCoordinates(`<!-- ${html(entry)} -->`, name, source)).toBeNull();
    expect(parsePublishedGeoCoordinates(html([entry, conflicting]), name, source)).toBeNull();
  });
});

describe('additional published location formats', () => {
  it('checks hemisphere signs and DMS values against the proposed coordinates', () => {
    const response = {
      ...reply(),
      content: { text: 'NAME: Museum\nCOORDINATES: 29.920628, -78.138739\nEVIDENCE: 29°55′14.26″N, 78°08′19.46″W' },
    };
    expect(publishedLocationCandidate(response)).toMatchObject({ lat: 29.920628, lon: -78.138739 });
    expect(publishedLocationCandidate({
      ...response, content: { text: response.content.text.replace('08′19.46″W', '08′19.46″E') },
    })).toBeNull();
  });

  it('decodes a published short code only with a locality reference', () => {
    expect(findPublishedLocationCodes('Published G9J3+958, Tadadi.')).toEqual(['G9J3+958']);
    expect(decodeLocationCode('G9J3+958')).toBeNull();
    const decoded = decodeLocationCode('G9J3+958', { lat: 14.55, lon: 74.31667 });
    expect(decoded?.lat).toBeCloseTo(14.5309, 3);
    expect(decoded?.lon).toBeCloseTo(74.353, 3);
  });

  it('reads explicit HTML coordinates only from the matching venue page', () => {
    const page = '<title>Museum, Old Town</title><span class="geo">12.3456; -45.6789</span>';
    expect(parsePublishedGeoCoordinates(page, 'Museum', source)).toMatchObject({ lat: 12.3456, lon: -45.6789 });
    expect(parsePublishedGeoCoordinates(page, 'Different Museum', source)).toBeNull();
  });
});
