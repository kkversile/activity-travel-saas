import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(function (_a) {
    var mode = _a.mode;
    var env = loadEnv(mode, '.', '');
    return {
        base: env.VITE_BASE_PATH || '/voya-new/',
        plugins: [react()],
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
                '/voya-new/api': { target: 'http://127.0.0.1:4407', rewrite: function (path) { return path.replace(/^\/voya-new/, ''); } },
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
