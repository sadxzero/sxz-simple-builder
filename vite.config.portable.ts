import fs from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

function renamePortableHtmlPlugin(outDir: string, targetFilename: string): Plugin {
  return {
    name: 'rename-portable-html',
    apply: 'build',
    async closeBundle() {
      const resolvedDir = path.resolve(outDir);
      const srcPath = path.join(resolvedDir, 'index.html');
      const dstPath = path.join(resolvedDir, targetFilename);
      try {
        await fs.access(srcPath);
      } catch {
        return;
      }
      await fs.rm(dstPath, { force: true }).catch(() => {});
      await fs.rename(srcPath, dstPath);
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __PORTABLE_BUILD__: 'true',
  },
  plugins: [
    react(),
    tailwindcss(),
    viteSingleFile({ removeViteModuleLoader: true }),
    renamePortableHtmlPlugin('portable', 'sxz-simple-builder-portable.html'),
  ],
  build: {
    outDir: 'portable',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
