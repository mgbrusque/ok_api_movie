import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/static/tv/',
  build: { target: 'chrome68', cssTarget: 'chrome68', outDir: '../static/tv', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:5000' } }
});
