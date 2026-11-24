import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Generates the HLS fixtures on first run (they are not committed). */
export default (): void => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  // The newest fixture: an older checkout's fixtures get regenerated with it.
  if (existsSync(`${root}test/fixtures/hole3/master.m3u8`)) return;
  execFileSync('bash', [`${root}scripts/make-fixtures.sh`], { stdio: 'inherit' });
};
