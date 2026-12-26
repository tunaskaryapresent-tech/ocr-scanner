import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // scanic does not export its copy of the ONNX Runtime API, and any other version would not fit our runtime
      'scanic-ort': fileURLToPath(new URL('./node_modules/scanic/dist/scanic-ort.wasm.min.js', import.meta.url)),
    },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom'],
        },
      },
    },
  },
});
