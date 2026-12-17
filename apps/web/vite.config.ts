import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { PRODUCT_NAME } from '../../packages/shared/src/brand.ts';

// %VITE_PRODUCT_NAME% in index.html: the tab's title before the app knows the studio.
process.env.VITE_PRODUCT_NAME = PRODUCT_NAME;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The browser calls /api/..., Vite forwards to the API and removes the /api prefix. The Host
    // header is kept (no changeOrigin): the API reads the studio from it, as in rao.localhost:5173.
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
