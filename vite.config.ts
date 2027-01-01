import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  define: {
    __PORTABLE_BUILD__: 'false',
  },
  plugins: [react(), tailwindcss()],
  build: {
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/three/') || id.includes('\\three\\')) {
            return 'three';
          }
          if (
            id.includes('/postprocessing/') ||
            id.includes('\\postprocessing\\') ||
            id.includes('/n8ao/') ||
            id.includes('\\n8ao\\')
          ) {
            return 'postprocessing';
          }
          if (
            id.includes('/react/') ||
            id.includes('\\react\\') ||
            id.includes('/react-dom/') ||
            id.includes('\\react-dom\\') ||
            id.includes('/scheduler/') ||
            id.includes('\\scheduler\\') ||
            id.includes('/zustand/') ||
            id.includes('\\zustand\\') ||
            id.includes('/lucide-react/') ||
            id.includes('\\lucide-react\\')
          ) {
            return 'react-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4174',
        changeOrigin: true,
      },
      '/ws': {
        target: 'http://127.0.0.1:4174',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
