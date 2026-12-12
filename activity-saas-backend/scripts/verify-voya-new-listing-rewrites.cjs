// Run after starting the Voya New API on the dedicated acceptance database.
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');

const database = new URL(process.env.DATABASE_URL);
assert.equal(database.host + database.pathname, '127.0.0.1:55437/voya_new_local');
const db = new PrismaClient();
const api = 'http://127.0.0.1:4407/api';
const original = {
  title: '2 hours Munnar tea garden walking with guide tour QA',
  summary: 'Munnar tea garden you walk for 2 hours guide with you.',
  description: 'In Munnar this tour by walking of the tea garden is for 2 hours. Our guide goes with the group and talks of how the tea is grown. Guests meet at the visitor centre to start the walk.',
  highlights: 'Tea garden walking guided\n2 hours tour time\nTea growing learning',
  inclusion: 'Local guide included in walk\nTea garden entry fee included',
  exclusion: 'Transport to the visitor centre not covering\nMeals are not part tour',
};
const list = text => text.split(/[,\n]/).map(item => item.trim()).filter(Boolean);
const revisionFields = input => ({
  productName: input.title, shortDescription: input.summary, description: input.description,
  highlights: list(input.highlights), included: list(input.inclusion), notIncluded: list(input.exclusion),
});

async function request(path, { method = 'GET', body, token, status } = {}) {
  const response = await fetch(api + path, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (status) assert.equal(response.status, status, path + ' ' + JSON.stringify(data));
  else assert(response.ok, path + ' ' + response.status + ' ' + JSON.stringify(data));
  return data;
}

async function main() {
  const { accessToken: token } = await request('/auth/login', {
    method: 'POST', body: { email: 'vendor@voya.demo', password: process.env.DEMO_PASSWORD },
  });
  const outlet = await db.vendorOutlet.findFirstOrThrow({
    where: { status: 'ACTIVE', tenant: { users: { some: { email: 'vendor@voya.demo' } } } },
    select: { id: true },
  });
  const product = await request('/products/drafts?outletId=' + outlet.id, {
    method: 'POST', token,
    body: { ...revisionFields(original), type: 'ACTIVITY', subType: 'EXPERIENCE', category: 'ADVENTURE',
      subCategory: 'TREKKING_HIKING', cityName: 'Munnar', stateName: 'Kerala', countryName: 'India', currency: 'INR',
      sourcePayload: { editorVersion: 2 } },
  });
  const loadDraft = async () => (await request('/products/' + product.id, { token })).revisions.find(row => row.status === 'DRAFT');
  const draft = await loadDraft();
  const accepted = {};
  for (const [field, text] of Object.entries(original)) {
    const suggestion = await request('/activity-ai/rewrite', { method: 'POST', token, body: { field, text } });
    assert(suggestion.text && suggestion.text !== text, field + ' expected edited text');
    if (['highlights', 'inclusion', 'exclusion'].includes(field)) {
      assert.equal(list(suggestion.text).length, list(text).length, field + ' item count');
    }
    accepted[field] = suggestion.text;
    console.log(field + ' returned a rewrite');
  }
  assert(/munnar/i.test(accepted.title) && /(?:2|two)/i.test(accepted.title));
  assert(/munnar/i.test(accepted.summary) && /(?:2|two)/i.test(accepted.summary));
  const unchanged = await loadDraft();
  for (const [key, value] of Object.entries(revisionFields(original))) assert.deepEqual(unchanged[key], value);
  const edited = revisionFields(accepted);
  await request('/product-revisions/' + draft.id, { method: 'PATCH', token, body: edited });
  const saved = await db.productRevision.findUniqueOrThrow({ where: { id: draft.id } });
  const reloaded = await loadDraft();
  for (const [key, value] of Object.entries(edited)) {
    assert.deepEqual(saved[key], value, key + ' persisted in Postgres');
    assert.deepEqual(reloaded[key], value, key + ' returned on reload');
  }
  await request('/activity-ai/generate', {
    method: 'POST', token, status: 503, body: { activityName: 'QA full draft disabled check' },
  });
  console.log('All six rewrites passed through the API and the isolated database. No draft changes occurred until save.');
  console.log('Verified draft ' + product.id);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => db.$disconnect());
