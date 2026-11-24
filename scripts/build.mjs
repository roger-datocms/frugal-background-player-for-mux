// Builds three flavours:
// - dist/index.js, dist/element.js, dist/micro-playback-engine.js (the opt-in micro engine) and the framework wrappers (dist/react.js, dist/vue.js): ES modules for bundlers.
//   hls.js stays an external import, so a page that also uses Mux Player (which imports the same hls.js) ships it
//   once. The wrappers share the element's code through chunks, so importing several costs it once.
// - dist/svelte/ and dist/astro/: component sources, which the app's own Svelte or Astro compiler builds.
// - dist/standalone/: self-contained ES modules for a <script type="module"> tag. hls.js becomes a separate chunk
//   that loads only when the first video comes near the viewport.
import { build } from 'esbuild';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
const shared = { bundle: true, format: 'esm', target: 'es2022', sourcemap: true, logLevel: 'info' };
await build({
  ...shared,
  entryPoints: ['src/index.ts', 'src/element.ts', 'src/micro-playback-engine.ts', 'src/props.ts', 'src/react.ts', 'src/vue.ts'],
  outdir: 'dist',
  external: ['hls.js', 'react', 'vue'],
  splitting: true,
});
// esbuild drops module directives when bundling; React Server Components need this one to render the wrapper.
writeFileSync('dist/react.js', `'use client';\n${readFileSync('dist/react.js', 'utf8')}`);
for (const framework of ['svelte', 'astro']) cpSync(`src/${framework}`, `dist/${framework}`, { recursive: true });
await build({
  ...shared,
  entryPoints: { 'background-player': 'src/index.ts', 'micro-playback-engine': 'src/micro-playback-engine.ts' },
  outdir: 'dist/standalone',
  splitting: true,
  minify: true,
  chunkNames: 'chunks/[name]-[hash]',
});
