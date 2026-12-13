import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Public files are copied verbatim, but the service worker needs a distinct
 * cache name per deploy so devices pick up new hashed assets instead of
 * serving yesterday's shell against today's files.
 */
function swBuildId(): Plugin {
  return {
    name: 'sw-build-id',
    apply: 'build',
    closeBundle() {
      const file = resolve('dist/sw.js');
      writeFileSync(file, readFileSync(file, 'utf8').replace('__BUILD_ID__', Date.now().toString(36)));
    },
  };
}

/**
 * `{{> name }}` in any .html file is replaced with partials/<name>.html at
 * build time. Zero-dependency stand-in for vite-plugin-handlebars: we only
 * need file inclusion, no per-page data context.
 */
function htmlPartials(): Plugin {
  return {
    name: 'mf-web-html-partials',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, name: string) =>
          readFileSync(resolve('partials', `${name}.html`), 'utf8'),
        );
      },
    },
  };
}

export default defineConfig({
  base: './',
  server: { host: true },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: {
        main: resolve('index.html'),
        transactions: resolve('transactions.html'),
        manage: resolve('manage.html'),
        stats: resolve('stats.html'),
        simulation: resolve('simulation.html'),
        stepup: resolve('stepup.html'),
        login: resolve('login.html'),
      },
      output: {
        advancedChunks: {
          groups: [
            { name: 'firebase', test: /node_modules[\/\\](@firebase|firebase)[\/\\]/ },
            { name: 'apexcharts', test: /node_modules[\/\\]apexcharts[\/\\]/ },
            { name: 'unpoly', test: /node_modules[\/\\]unpoly[\/\\]/ },
          ],
        },
      },
    },
  },
  plugins: [htmlPartials(), swBuildId()],
});

// Vitest reads the same config.
export { } // keep vitest's type augmentation for `test` in scope
