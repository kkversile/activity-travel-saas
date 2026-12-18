import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dist, revision] = process.argv.slice(2);
assert(revision && /^[a-f0-9]{40}$/.test(revision), 'Expected the validated deployment Git SHA');
assert.equal(readFileSync(join(dist, 'release.txt'), 'utf8'), revision + '\n', 'Release marker mismatch');
const index = readFileSync(join(dist, 'index.html'), 'utf8');
assert(index.includes(`<meta name="voya-release" content="${revision}">`), 'Frontend HTML release mismatch');
const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
const entry = manifest['index.html']?.file;
assert(/^assets\/[\w.-]+\.js$/.test(entry ?? ''), 'Frontend entry missing from the Vite manifest');
assert(index.includes(`src="/voya/${entry}"`), 'Frontend entry is not served under /voya/');
assert(readFileSync(join(dist, entry), 'utf8').includes(JSON.stringify(revision)), 'Frontend bundle release mismatch');
