import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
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
