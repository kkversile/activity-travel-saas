import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { buildRelease, releaseMetadata } from './scripts/vite-release.mjs';

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, '.', '');
  const base = env.VITE_BASE_PATH || '/voya-new/';
  const release = buildRelease({ command, base, revision: env.VOYA_RELEASE_ID, hosted: env.VOYA_HOSTED_BUILD === '1' });
  return {
    base,
    define: { 'import.meta.env.VITE_VOYA_RELEASE_ID': JSON.stringify(release ?? '') },
    plugins: [react(), ...(release ? [releaseMetadata(release)] : [])],
    build: {
      manifest: true,
      rollupOptions: { output: { manualChunks(id) {
        if (id.replace(/\\/g, '/').indexOf('/node_modules/xlsx/') !== -1) return 'spreadsheet';
      } } },
    },
    server: {
      port: 3307,
      proxy: {
        '/voya-new/api': { target: env.VOYA_LOCAL_API || 'http://127.0.0.1:4407', rewrite: path => path.replace(/^\/voya-new/, '') },
      },
    },
    preview: {
      allowedHosts: true,
      proxy: {
        '/voya-new/api': { target: 'http://127.0.0.1:4407', rewrite: (requestPath: string) => requestPath.replace(/^\/voya-new/, '') },
        '/api': 'http://127.0.0.1:4407',
      },
    },
  };
});
