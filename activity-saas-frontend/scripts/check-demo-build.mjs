import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoBuildEnvironment } from './build-demo.mjs';
import { buildRelease, releaseMetadata } from './vite-release.mjs';

const fixture = ['VITE_API_BASE_URL=/voya/api', ...['VENDOR', 'SUPER_ADMIN', 'ADMIN', 'AGENT'].flatMap((role) => [
  `VITE_DEMO_${role}_EMAIL=${role.toLowerCase()}@fixtures.invalid`,
  `VITE_DEMO_${role}_PASSWORD="FixtureOnly#123"`,
])].join('\n');

test('loads all role shortcuts explicitly and parses quoted passwords', () => {
  const env = demoBuildEnvironment(`${fixture}\nVITE_BASE_PATH=/voya/\nJWT_SECRET=must-not-load`, { PATH: 'retained', VITE_DEMO_VENDOR_EMAIL: 'stale@fixtures.invalid' });
  assert.equal(env.VITE_DEMO_VENDOR_EMAIL, 'vendor@fixtures.invalid');
  assert.equal(env.VITE_DEMO_AGENT_PASSWORD, 'FixtureOnly#123');
  assert.equal(env.VITE_BASE_PATH, '/voya/');
  assert.equal(env.VITE_API_BASE_URL, '/voya/api');
  assert.equal(env.PATH, 'retained');
  assert.equal(env.NODE_ENV, 'production');
  assert.equal(env.JWT_SECRET, undefined);
});

test('fails before building when deployment credentials were omitted', () => {
  assert.throws(() => demoBuildEnvironment('VITE_API_BASE_URL=/voya/api', {}), /VITE_DEMO_VENDOR_EMAIL/);
  assert.throws(() => demoBuildEnvironment(fixture.replace('VITE_DEMO_AGENT_PASSWORD="FixtureOnly#123"', 'VITE_DEMO_AGENT_PASSWORD=  '), { VITE_DEMO_AGENT_PASSWORD: 'inherited' }), /VITE_DEMO_AGENT_PASSWORD/);
});

test('keeps the deployment SHA supplied by the host and emits matching metadata', () => {
  const revision = '0123456789abcdef'.repeat(2) + '01234567';
  const env = demoBuildEnvironment(`${fixture}\nVOYA_RELEASE_ID=ignored\nVITE_BASE_PATH=/voya/`, { VOYA_RELEASE_ID: revision });
  const release = buildRelease({ command: 'build', base: env.VITE_BASE_PATH, revision: env.VOYA_RELEASE_ID, hosted: env.VOYA_HOSTED_BUILD === '1' });
  assert.equal(release, revision);
  const plugin = releaseMetadata(release);
  assert.deepEqual(plugin.transformIndexHtml()[0].attrs, { name: 'voya-release', content: revision });
  const files = [];
  plugin.generateBundle.call({ emitFile: asset => files.push(asset) });
  assert.deepEqual(files, [{ type: 'asset', fileName: 'release.txt', source: revision + '\n' }]);
});

test('versions standalone builds and leaves development and older demo hosts inactive', () => {
  assert.equal(buildRelease({ command: 'serve', base: '/voya-new/', revision: 'a'.repeat(40) }), undefined);
  assert.equal(buildRelease({ command: 'build', base: '/voya/' }), undefined);
  assert.equal(buildRelease({ command: 'build', base: '/voya-new/', hosted: true }), undefined);
  const standalone = buildRelease({ command: 'build', base: '/voya-new/' });
  const docker = buildRelease({ command: 'build', base: '/' });
  assert.match(standalone, /^[0-9a-f]{40}$/);
  assert.match(docker, /^[0-9a-f]{40}$/);
  assert.notEqual(standalone, docker);
  assert.throws(() => buildRelease({ command: 'build', base: '/voya/', revision: 'abc' }), /full Git SHA/);
});
