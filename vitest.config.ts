import type { Plugin } from 'vite';
import { defineConfig as defineVitestConfig } from 'vitest/config';

// In tests, a `?script` import resolves to a fixed built script name instead of asking crxjs.
function fixedScriptFileName(): Plugin {
  return {
    name: 'script-file-name', // identifies this small test-only plugin
    enforce: 'pre', // run before the other plugins
    resolveId(id) {
      return id.endsWith('?script') ? `\0script:${id}` : null;
    },
    load(id) {
      if (!id.startsWith('\0script:')) return null;
      const baseName = id.split('/').pop()?.replace('?script', '');
      return `export default ${JSON.stringify(`assets/${baseName}-loader.js`)};`;
    },
  };
}

export default defineVitestConfig({
  plugins: [fixedScriptFileName()],
  test: {
    include: ['tests/**/*.test.tsx', 'tests/**/*.test.ts'], // every unit test
    environment: 'node', // unit tests run in plain Node
    // UI tests (`@vitest-environment happy-dom`) run on an extension page address.
    environmentOptions: {
      happyDOM: { url: 'chrome-extension://test-extension/src/ui/export-page/index.html' }, // page origin
    },
  },
});
