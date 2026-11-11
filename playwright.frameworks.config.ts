import { defineConfig, devices } from '@playwright/test';
// @ts-expect-error: a plain ES module shared with the Node scripts of the suite.
import { APPS, selectedApps } from './test/frameworks/apps.mjs';

/**
 * The framework suite: the same page in plain HTML, Next.js, Nuxt, SvelteKit and Astro, written with the tag and
 * with each framework's component. Run `node test/frameworks/prepare.mjs` first (`npm run test:frameworks` does).
 * Needs the network: the pages play videos from the DatoCMS test project in `test/videos.ts`.
 */
const apps = selectedApps() as string[];
const viewport = { width: 1280, height: 720 };
const server = (name: string, mode: 'start' | 'dev', port: number) => ({
  command: `node test/frameworks/serve.mjs ${name} ${mode} ${port}`,
  url: `http://localhost:${port}/`,
  timeout: 120_000,
  reuseExistingServer: false,
  stdout: 'ignore' as const,
  stderr: 'pipe' as const,
  // SIGTERM lets serve.mjs stop servers that detach themselves; SIGKILL would leave them running.
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 15_000 },
});

export default defineConfig({
  testDir: 'test/frameworks',
  testMatch: '*.spec.ts',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  workers: 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { viewport },
  webServer: apps.flatMap((name) => {
    const app = APPS[name];
    return [server(name, 'start', app.port), ...(app.dev ? [server(name, 'dev', app.port + 1)] : [])];
  }),
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport } },
  ],
});
