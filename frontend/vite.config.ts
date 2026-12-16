import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Writes /asset-manifest.json listing every built file, so the service worker knows which cached
 * files belong to the current version (including code loaded later, like the local AI and readers).
 */
function assetManifest(): Plugin {
  return {
    name: 'nexus-asset-manifest',
    apply: 'build',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/') && !f.endsWith('.map'))
        .map((f) => `/${f}`)
        .sort();
      this.emitFile({ type: 'asset', fileName: 'asset-manifest.json', source: JSON.stringify(files) });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), assetManifest()],
  server: {
    port: 5173,
    strictPort: true,
  },
});
