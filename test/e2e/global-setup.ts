import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Generates the HLS fixtures on first run (they are not committed). */
export default (): void => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  if (existsSync(`${root}test/fixtures/loop30/master.m3u8`)) return;
  execFileSync('bash', [`${root}scripts/make-fixtures.sh`], { stdio: 'inherit' });
};
