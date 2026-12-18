import { randomBytes } from 'node:crypto';

export function buildRelease({ command, base, revision, hosted }) {
  if (command !== 'build') return undefined;
  if (revision) {
    if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('VOYA_RELEASE_ID must be a full Git SHA.');
    return revision;
  }
  // Older demo deploy scripts publish a Git SHA but cannot embed it. Keep
  // polling off until the matching host script has been installed.
  return hosted || base.replace(/\/$/, '') === '/voya' ? undefined : randomBytes(20).toString('hex');
}

export function releaseMetadata(release) {
  return {
    name: 'voya-release-metadata',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { name: 'voya-release', content: release }, injectTo: 'head' },
    ],
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'release.txt', source: release + '\n' });
    },
  };
}
