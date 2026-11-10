#!/usr/bin/env node
// Checks the element inside real framework apps: Next.js (React), Nuxt (Vue), SvelteKit and Astro.
// Each app renders the tag on the server, then hydrates or navigates on the client.
//
//   node test/frameworks/run.mjs [next] [nuxt] [sveltekit] [astro] [--browsers chromium,firefox,webkit]
//
// For each app, the script:
//   1. installs the app's dependencies, and this package from an `npm pack` tarball (as a user would get it)
//   2. builds the app and serves the production build: checks server HTML, playback, bindings and navigation
//   3. starts the app's dev server: checks that hydration reports no mismatch (only dev builds report those)
//
// Needs the network: the apps play public videos from www.datocms.com, and npm installs the frameworks.
// Exit code 0 when every check passes, 1 otherwise.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ENGINES = { chromium, firefox, webkit };
/** Frameworks phone home by default; a test run must not. */
const ENV = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1' };

const APPS = {
  next: {
    label: 'Next.js',
    build: ['npx', 'next', 'build'],
    start: (port) => ['npx', 'next', 'start', '-p', String(port)],
    dev: (port) => ['npx', 'next', 'dev', '-p', String(port)],
  },
  nuxt: {
    label: 'Nuxt',
    build: ['npx', 'nuxt', 'build'],
    start: () => ['node', '.output/server/index.mjs'],
    dev: (port) => ['npx', 'nuxt', 'dev', '--port', String(port)],
  },
  sveltekit: {
    label: 'SvelteKit',
    build: ['npx', 'vite', 'build'],
    start: () => ['node', 'build'],
    dev: (port) => ['npx', 'vite', 'dev', '--port', String(port), '--strictPort'],
  },
  astro: {
    label: 'Astro',
    build: ['npx', 'astro', 'build'],
    start: (port) => ['npx', 'astro', 'preview', '--port', String(port)],
    dev: (port) => ['npx', 'astro', 'dev', '--port', String(port)],
    // Without a terminal, Astro 7 moves its servers to the background and exits; they need an explicit stop.
    stopStart: ['npx', 'astro', 'preview', 'stop'],
    stopDev: ['npx', 'astro', 'dev', 'stop'],
  },
};

const args = process.argv.slice(2);
const browsersFlag = args.indexOf('--browsers');
const browserNames = browsersFlag === -1 ? Object.keys(ENGINES) : args[browsersFlag + 1].split(',');
const appNames = args.filter((arg, index) => arg in APPS && (browsersFlag === -1 || index !== browsersFlag + 1));
const selected = appNames.length ? appNames : Object.keys(APPS);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
const check = (label, isOk, detail) => {
  if (!isOk) failures += 1;
  console.log(`  ${isOk ? '✓' : '✗'} ${label}${detail ? `  (${detail})` : ''}`);
};

/** Runs a command to completion; throws with its output when it fails. */
const run = (command, cwd) => {
  const result = spawnSync(command[0], command.slice(1), { cwd, env: ENV, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
};

/**
 * Starts a server in its own process group, and waits until it answers on the port.
 *
 * @param stopCommand - For a server that detaches itself: the command that stops it
 * @returns A function that stops the server and everything it spawned
 */
const serve = async (command, cwd, port, stopCommand) => {
  const child = spawn(command[0], command.slice(1), { cwd, env: { ...ENV, PORT: String(port) }, detached: true, stdio: 'ignore' });
  const stop = () => {
    if (stopCommand) spawnSync(stopCommand[0], stopCommand.slice(1), { cwd, env: ENV });
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
  };
  for (let attempt = 0; attempt < 240; attempt += 1) {
    if (await fetch(`http://localhost:${port}/`).then((response) => response.ok, () => false)) return stop;
    if (child.exitCode !== null && child.exitCode !== 0) break;
    await wait(500);
  }
  stop();
  throw new Error(`${command.join(' ')} did not answer on port ${port}`);
};

/** Reads one element's state from the page. */
const read = (page, id) =>
  page.evaluate((id) => {
    const element = document.getElementById(id);
    if (!element) return null;
    return { state: element.state, time: element.video?.currentTime ?? 0, isVideoPaused: element.video?.paused ?? null, hasPausedAttribute: element.hasAttribute('paused') && element.getAttribute('paused') !== 'false' };
  }, id);

/** Polls an element until the predicate holds or the time is up; returns the last reading. */
const until = async (page, id, predicate, timeout = 30_000) => {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await read(page, id).catch(() => null);
    if (predicate(last)) return last;
    await wait(200);
  }
  return last;
};

/** Opens a page that records console problems and video segment requests. */
const open = async (browser) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const problems = [];
  const segments = [];
  page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') problems.push(`${message.type()}: ${message.text()}`);
  });
  page.on('request', (request) => {
    if (/\.(ts|m4s)(\?|$)/.test(request.url())) segments.push(request.url());
  });
  return { context, page, problems, segments };
};

/** Production build: server HTML, playback, framework bindings, client-side navigation. */
const checkProduction = async (browserName, origin) => {
  const html = await fetch(`${origin}/`).then((response) => response.text());
  const serverTags = html.match(/<smarter-background-video[^>]*>/g) ?? [];
  check('the server renders both tags with their attributes', serverTags.length === 2 && serverTags.every((tag) => tag.includes('playback-id=')), `${serverTags.length} tags in the HTML`);
  check('the server HTML carries no shadow tree or player', !html.includes('<video'), '');

  const browser = await ENGINES[browserName].launch();
  try {
    const { page, problems, segments } = await open(browser);
    await page.goto(`${origin}/`);
    const playing = await until(page, 'hero', (now) => now?.state === 'playing' && now.time > 1);
    check('the hero plays after hydration', playing?.state === 'playing' && playing.time > 1, `state ${playing?.state}, t=${playing?.time.toFixed(1)}`);

    const overlay = await page.evaluate(() => {
      const overlay = document.getElementById('overlay');
      return { isChildOfHero: overlay?.parentElement?.id === 'hero', height: overlay?.getBoundingClientRect().height ?? 0, tags: document.querySelectorAll('smarter-background-video').length };
    });
    check('child content stays in place and visible', overlay.isChildOfHero && overlay.height > 0 && overlay.tags === 2, `${overlay.tags} tags, overlay ${overlay.height}px high`);

    const below = await until(page, 'below', (now) => now?.state === 'paused');
    check('the video below the fold preloads and stays paused', below?.state === 'paused' && below.isVideoPaused === true && below.time < 0.2, `state ${below?.state}`);

    const states = await page.locator('#states').textContent();
    check('a statechange listener receives events', (states ?? '').includes('playing'), `"${(states ?? '').trim()}"`);
    // Not a check: React 19 attaches `on<event>` props of server-rendered custom elements only at the first
    // re-render (react/react#35446). This line shows when React fixes it.
    const viaProp = await page.locator('#prop-states').textContent({ timeout: 500 }).catch(() => null);
    if (viaProp !== null) console.log(`  · React's onstatechange prop, before any re-render, saw: "${viaProp.trim()}"`);

    await page.click('#toggle');
    const paused = await until(page, 'hero', (now) => now?.state === 'paused');
    check('binding paused to true pauses', paused?.state === 'paused' && paused.hasPausedAttribute && paused.isVideoPaused === true, `state ${paused?.state}`);
    await page.click('#toggle');
    const resumed = await until(page, 'hero', (now) => now?.state === 'playing' && !now.hasPausedAttribute);
    check('binding paused to false resumes', resumed?.state === 'playing' && !resumed.hasPausedAttribute, `state ${resumed?.state}`);

    await page.click('#to-other');
    await page.waitForSelector('#to-home');
    await wait(1500);
    const requestsAfterLeaving = segments.length;
    await wait(4000);
    const left = await page.evaluate(() => ({ tags: document.querySelectorAll('smarter-background-video').length, videos: document.querySelectorAll('video').length }));
    check('navigating away removes the players and stops all downloads', left.tags === 0 && left.videos === 0 && segments.length === requestsAfterLeaving, `${left.tags} tags, ${segments.length - requestsAfterLeaving} requests after leaving`);

    await page.click('#to-home');
    const back = await until(page, 'hero', (now) => now?.state === 'playing' && now.time > 0.5);
    check('navigating back plays again', back?.state === 'playing', `state ${back?.state}`);

    check('no console errors or warnings', problems.length === 0, problems.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
  }
};

/** Dev server: frameworks report hydration mismatches only in development builds. */
const checkDevelopment = async (origin) => {
  const browser = await chromium.launch();
  try {
    const { page, problems } = await open(browser);
    await page.goto(`${origin}/`);
    const playing = await until(page, 'hero', (now) => now?.state === 'playing' && now.time > 1, 60_000);
    check('the hero plays on the dev server', playing?.state === 'playing', `state ${playing?.state}`);
    await page.click('#toggle');
    const paused = await until(page, 'hero', (now) => now?.state === 'paused');
    check('binding paused works on the dev server', paused?.state === 'paused', `state ${paused?.state}`);
    const mismatches = problems.filter((problem) => /hydrat|mismatch|did not match/i.test(problem));
    check('hydration reports no mismatch', mismatches.length === 0, mismatches.slice(0, 2).join(' | ').slice(0, 400));
    const others = problems.filter((problem) => !mismatches.includes(problem));
    check('no other console errors or warnings on the dev server', others.length === 0, others.slice(0, 3).join(' | ').slice(0, 400));
  } finally {
    await browser.close();
  }
};

run(['npm', 'run', 'build'], ROOT);
const packDir = mkdtempSync(join(tmpdir(), 'smarter-background-video-'));
run(['npm', 'pack', '--pack-destination', packDir], ROOT);
const tarball = join(packDir, readdirSync(packDir).find((name) => name.endsWith('.tgz')));

let port = 4300;
for (const name of selected) {
  const app = APPS[name];
  const cwd = join(HERE, name);
  run(['npm', 'install', '--no-audit', '--no-fund'], cwd);
  run(['npm', 'install', '--no-save', '--no-audit', '--no-fund', tarball], cwd);
  const declared = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const shown = Object.keys({ ...declared.dependencies, ...declared.devDependencies })
    .filter((dependency) => !dependency.startsWith('@sveltejs/adapter') && !dependency.includes('vite-plugin'))
    .map((dependency) => `${dependency} ${JSON.parse(readFileSync(join(cwd, 'node_modules', dependency, 'package.json'), 'utf8')).version}`);
  console.log(`\n${app.label} (${shown.join(', ')})`);

  run(app.build, cwd);
  port += 1;
  let stop = await serve(app.start(port), cwd, port, app.stopStart);
  try {
    for (const browserName of browserNames) {
      console.log(` production build, ${browserName}`);
      await checkProduction(browserName, `http://localhost:${port}`);
    }
  } finally {
    stop();
  }

  port += 1;
  stop = await serve(app.dev(port), cwd, port, app.stopDev);
  try {
    console.log(' dev server, chromium');
    await checkDevelopment(`http://localhost:${port}`);
  } finally {
    stop();
  }
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
