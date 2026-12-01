import { expect, test } from '@playwright/test';
import { useEngineUnderTest } from './helpers';

/** Loads React and Vue from esm.sh, so it needs the network: tagged `@mux` with the other online tests. */
test('@mux plays as a plain tag in HTML, React 18, React 19 and Vue 3', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });
  await useEngineUnderTest(page);
  await page.goto('/test/pages/frameworks.html');
  await page.waitForFunction(() => (window as unknown as { frameworksReady?: boolean }).frameworksReady === true, null, { timeout: 60_000 });
  for (const host of ['html', 'react18', 'react19', 'vue']) {
    await expect
      .poll(() => page.evaluate((host) => (document.querySelector(`#${host} frugal-background-player`) as HTMLElement & { state: string } | null)?.state, host), { message: host, timeout: 30_000 })
      .toBe('playing');
  }
  // React 19 attaches listeners for custom events declared as `on<event>` props.
  expect(await page.evaluate(() => (window as unknown as { react19States: string[] }).react19States)).toContain('playing');
  expect(errors).toEqual([]);
});
