import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const MOBILE_SPEC = /mobile\.spec\.ts/;

export default defineConfig({
  testDir: 'test/e2e',
  globalSetup: './test/e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 720 },
  },
  webServer: {
    command: 'node test/server.mjs',
    port: PORT,
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'chromium', testIgnore: MOBILE_SPEC, use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 } } },
    { name: 'firefox', testIgnore: MOBILE_SPEC, use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 720 } } },
    { name: 'webkit', testIgnore: MOBILE_SPEC, use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 720 } } },
    // Phone screens, pixel density, touch and user agent on the desktop engines; not real phones.
    { name: 'mobile-chrome', testMatch: MOBILE_SPEC, use: { ...devices['Pixel 7'] } },
    { name: 'mobile-safari', testMatch: MOBILE_SPEC, use: { ...devices['iPhone 15'] } },
  ],
});
