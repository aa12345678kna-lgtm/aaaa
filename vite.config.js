import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    allowedHosts: ['3000-iesjj7uf8491rswoy8th8-998ea56d.us5.manus.computer'],
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
  },
  build: {
    rollupOptions: {
      input: {
        home: resolve(import.meta.dirname, 'index.html'),
        studio: resolve(import.meta.dirname, 'studio/index.html'),
        guide: resolve(import.meta.dirname, 'guide/index.html'),
        notice: resolve(import.meta.dirname, 'notice/index.html'),
      },
    },
  },
});
