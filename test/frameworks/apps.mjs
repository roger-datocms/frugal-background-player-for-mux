// The apps the framework suite checks, and how to build and serve each one. Shared by prepare.mjs, serve.mjs and
// playwright.frameworks.config.ts.

/**
 * @typedef {object} App
 * @property {string} label
 * @property {Record<string, string>} pages - Home page path → variant (`tag` writes the tag, `wrapper` uses the component)
 * @property {string} micro - A page that imports the micro engine
 * @property {boolean} [isMicroLate] - The element is registered app-wide, so the page's micro import runs after it
 * @property {number} port - Production server; the dev server takes the next port
 * @property {string[] | null} build - Null for an app without a build step
 * @property {(port: number) => string[]} start
 * @property {((port: number) => string[]) | null} dev - Null for an app without a dev server
 * @property {string[]} [stopStart] - For a server that detaches itself: the command that stops it
 * @property {string[]} [stopDev]
 */

/** @type {Record<string, App>} */
export const APPS = {
  html: {
    label: 'Plain HTML',
    pages: { '/test/frameworks/html/index.html': 'tag' },
    micro: '/test/frameworks/html/micro.html',
    port: 4310,
    build: null,
    // The repository's static test server; the page loads dist/standalone.
    start: () => ['node', '../server.mjs'],
    dev: null,
  },
  next: {
    label: 'Next.js',
    pages: { '/': 'tag', '/wrapper': 'wrapper' },
    micro: '/micro',
    port: 4311,
    build: ['npx', 'next', 'build'],
    start: (port) => ['npx', 'next', 'start', '-p', String(port)],
    dev: (port) => ['npx', 'next', 'dev', '-p', String(port)],
  },
  nuxt: {
    label: 'Nuxt',
    pages: { '/': 'tag', '/wrapper': 'wrapper' },
    micro: '/micro',
    isMicroLate: true,
    port: 4313,
    build: ['npx', 'nuxt', 'build'],
    start: () => ['node', '.output/server/index.mjs'],
    dev: (port) => ['npx', 'nuxt', 'dev', '--port', String(port)],
  },
  sveltekit: {
    label: 'SvelteKit',
    pages: { '/': 'tag', '/wrapper': 'wrapper' },
    micro: '/micro',
    isMicroLate: true,
    port: 4315,
    build: ['npx', 'vite', 'build'],
    start: () => ['node', 'build'],
    dev: (port) => ['npx', 'vite', 'dev', '--port', String(port), '--strictPort'],
  },
  astro: {
    label: 'Astro',
    pages: { '/': 'tag', '/wrapper': 'wrapper' },
    micro: '/micro',
    port: 4317,
    build: ['npx', 'astro', 'build'],
    start: (port) => ['npx', 'astro', 'preview', '--port', String(port)],
    dev: (port) => ['npx', 'astro', 'dev', '--port', String(port)],
    // Without a terminal, Astro 7 moves its servers to the background and exits; they need an explicit stop.
    stopStart: ['npx', 'astro', 'preview', 'stop'],
    stopDev: ['npx', 'astro', 'dev', 'stop'],
  },
};

/** The apps named in `$FRAMEWORKS` (comma-separated), or all of them. */
export const selectedApps = () => {
  const names = (process.env.FRAMEWORKS ?? '').split(',').filter(Boolean);
  for (const name of names) if (!(name in APPS)) throw new Error(`Unknown app "${name}" in FRAMEWORKS; known: ${Object.keys(APPS).join(', ')}`);
  return names.length ? names : Object.keys(APPS);
};

/** Frameworks phone home by default; a test run must not. */
export const ENV = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1' };
