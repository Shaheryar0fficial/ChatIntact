import { crx as crxPlugin } from '@crxjs/vite-plugin';
import preactPlugin from '@preact/preset-vite';
import { defineConfig as defineViteConfig } from 'vite';
import extensionManifest from './src/manifest.ts';

// Pages the manifest does not reference directly still need their own build entry.
const pageEntries = {
  messages: 'src/ui/messages/index.html', // messages page
  search: 'src/ui/search/index.html', // search page
  export: 'src/ui/export-page/index.html', // export page
  takeout: 'src/ui/takeout/index.html', // Takeout page
  offscreen: 'src/offscreen/offscreen.html', // offscreen document
};

// The dev server keeps one fixed port so the extension can rely on it.
const devServerPort = 5173;

export default defineViteConfig({
  plugins: [preactPlugin(), crxPlugin({ manifest: extensionManifest })],
  build: {
    target: 'chrome120', // the oldest browser we build for
    rollupOptions: { input: pageEntries },
  },
  server: {
    port: devServerPort,
    strictPort: true, // fail instead of moving to another port
    hmr: { port: devServerPort },
  },
});
