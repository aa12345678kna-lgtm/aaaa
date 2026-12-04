import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: './app',
  base: '/aaaa/',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: ['5173-if4v1pcav6wv7ufnzpmen-623a14b3.us5.manus.computer'],
  },
  preview: {
    allowedHosts: ['4173-if4v1pcav6wv7ufnzpmen-623a14b3.us5.manus.computer'],
  },
});
