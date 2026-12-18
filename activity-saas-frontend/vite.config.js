var __spreadArray = (this && this.__spreadArray) || function (to, from, pack) {
    if (pack || arguments.length === 2) for (var i = 0, l = from.length, ar; i < l; i++) {
        if (ar || !(i in from)) {
            if (!ar) ar = Array.prototype.slice.call(from, 0, i);
            ar[i] = from[i];
        }
    }
    return to.concat(ar || Array.prototype.slice.call(from));
};
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { buildRelease, releaseMetadata } from './scripts/vite-release.mjs';
export default defineConfig(function (_a) {
    var mode = _a.mode, command = _a.command;
    var env = loadEnv(mode, '.', '');
    var base = env.VITE_BASE_PATH || '/voya-new/';
    var release = buildRelease({ command: command, base: base, revision: env.VOYA_RELEASE_ID, hosted: env.VOYA_HOSTED_BUILD === '1' });
    return {
        base: base,
        define: { 'import.meta.env.VITE_VOYA_RELEASE_ID': JSON.stringify(release !== null && release !== void 0 ? release : '') },
        plugins: __spreadArray([react()], (release ? [releaseMetadata(release)] : []), true),
        build: {
            manifest: true,
            rollupOptions: { output: { manualChunks: function (id) {
                        if (id.replace(/\\/g, '/').indexOf('/node_modules/xlsx/') !== -1)
                            return 'spreadsheet';
                    } } },
        },
        server: {
            port: 3307,
            proxy: {
                '/voya-new/api': { target: env.VOYA_LOCAL_API || 'http://127.0.0.1:4407', rewrite: function (path) { return path.replace(/^\/voya-new/, ''); } },
            },
        },
        preview: {
            allowedHosts: true,
            proxy: {
                '/voya-new/api': { target: 'http://127.0.0.1:4407', rewrite: function (requestPath) { return requestPath.replace(/^\/voya-new/, ''); } },
                '/api': 'http://127.0.0.1:4407',
            },
        },
    };
});
