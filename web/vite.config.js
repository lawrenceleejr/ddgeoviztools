import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

/** The detector and the events start loading with the script, and not when it asks for them: the same
 *  addresses as in detector.js and main.js, or they would be loaded twice. */
const early = {
  name: 'early',
  transformIndexHtml: {
    order: 'post',
    handler(html, { path }) {
      if (!path.endsWith('/vr/index.html')) return [];
      const { version } = JSON.parse(readFileSync(new URL('src/vr/detector.json', import.meta.url)));
      const files = [`detector.bin?v=${version}`, ...Array.from({ length: 10 }, (_, i) => `events/event_000${i}.json`)];
      return files.map((f) => ({ tag: 'link', attrs: { rel: 'preload', as: 'fetch', crossorigin: '', href: `./${f}` }, injectTo: 'head' }));
    },
  },
};

// The build uses relative paths, so the same files work under
// lawrenceleejr.github.io/ddgeoviztools/ and at the root of a custom domain.
// The local servers keep the sub-path, which is the stricter of the two.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/ddgeoviztools/',
  plugins: [early],
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['index.html', 'vr/index.html'] },
  },
  server: { port: 5173, strictPort: true },
}));
