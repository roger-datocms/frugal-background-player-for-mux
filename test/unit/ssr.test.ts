import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const dist = fileURLToPath(new URL('../../dist/', import.meta.url));

describe('server-side import', () => {
  it.runIf(existsSync(`${dist}index.js`))('imports in Node without touching browser globals', () => {
    // A fresh Node process: no DOM, no window. Importing must neither throw nor load hls.js.
    const script = `
      const module = await import(${JSON.stringify(`${dist}index.js`)});
      module.defineSmarterBackgroundVideo();
      console.log(Object.keys(module).sort().join(','));`;
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(output.trim()).toBe('DEFAULT_TAG_NAME,defineSmarterBackgroundVideo');
  });
});
