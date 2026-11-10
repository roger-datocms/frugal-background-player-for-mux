// Builds two flavours:
// - dist/index.js and dist/element.js: ES modules for bundlers. hls.js stays an external import, so a page that
//   also uses Mux Player (which imports the same hls.js) ships it once.
// - dist/standalone/: self-contained ES modules for a <script type="module"> tag. hls.js becomes a separate chunk
//   that loads only when the first video comes near the viewport.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
const shared = { bundle: true, format: 'esm', target: 'es2022', sourcemap: true, logLevel: 'info' };
await build({ ...shared, entryPoints: ['src/index.ts', 'src/element.ts'], outdir: 'dist', external: ['hls.js'], splitting: true });
await build({
  ...shared,
  entryPoints: { 'smarter-background-video': 'src/index.ts' },
  outdir: 'dist/standalone',
  splitting: true,
  minify: true,
  chunkNames: 'chunks/[name]-[hash]',
});
