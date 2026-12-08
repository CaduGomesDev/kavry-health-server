import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// O build vai direto para ../public, que o Express ja serve (icones, logo e manifest ficam la).
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  build: { outDir: '../public', emptyOutDir: false, assetsDir: 'assets', chunkSizeWarningLimit: 900 },
  server: { proxy: { '/api': 'http://localhost:3000', '/agent': 'http://localhost:3000' } },
});
