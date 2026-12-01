import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const DEFAULT_API_PORT = 3000;

// Vite transpiles syntax for these but never polyfills APIs, so the source must not call
// anything newer.
const SUPPORTED_BROWSERS = ['chrome111', 'firefox114', 'safari16.4'];

export default defineConfig({
  // The router plugin must run before react so generated routes are transformed too.
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react()],
  build: {
    target: SUPPORTED_BROWSERS,
    // Without it the entry chunk, which holds zod-config, runs after the shared chunk that
    // builds the contract schemas, so zod probes for eval before jitless is set.
    rolldownOptions: { output: { strictExecutionOrder: true } },
  },
  server: {
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.API_PORT ?? DEFAULT_API_PORT}`,
        changeOrigin: false,
      },
    },
  },
});
