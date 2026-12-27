import { defineConfig } from 'vite';

// The build uses relative paths, so the same files work under
// lawrenceleejr.github.io/ddgeoviztools/ and at the root of a custom domain.
// The local servers keep the sub-path, which is the stricter of the two.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? './' : '/ddgeoviztools/',
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
    rolldownOptions: { input: ['index.html', 'vr/index.html', 'story.html'] },
  },
  server: { port: 5173, strictPort: true },
}));
