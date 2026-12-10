import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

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
  plugins: [htmlPartials()],
});

// Vitest reads the same config.
export { } // keep vitest's type augmentation for `test` in scope
