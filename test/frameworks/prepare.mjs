#!/usr/bin/env node
// Prepares the apps of the framework suite, as a user would get the package:
//   1. builds this package and packs it with `npm pack`
//   2. installs each app's dependencies, then replaces this package (declared as `file:../../..`, so framework
//      plugins see it as a dependency) with the packed tarball
//   3. builds each app for production
// An app whose sources and package tarball match its last build is skipped (`.prepared` holds their hash).
// Then `playwright test -c playwright.frameworks.config.ts` serves and checks them. `$FRAMEWORKS` selects apps.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPS, ENV, selectedApps } from './apps.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Runs a command to completion; throws with its output when it fails. */
const run = (command, cwd) => {
  const result = spawnSync(command[0], command.slice(1), { cwd, env: ENV, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command.join(' ')} failed in ${cwd}:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
};

run(['npm', 'run', 'build'], ROOT);
const packDir = mkdtempSync(join(tmpdir(), 'smarter-background-video-'));
run(['npm', 'pack', '--pack-destination', packDir], ROOT);
const tarball = join(packDir, readdirSync(packDir).find((name) => name.endsWith('.tgz')));

/** Hash of the tarball and of the app's own files (tracked or not, minus ignored build output). */
const fingerprint = (name) => {
  const hash = createHash('sha256').update(readFileSync(tarball));
  const files = run(['git', 'ls-files', '-co', '--exclude-standard', name], HERE).split('\n').filter((file) => file && file !== `${name}/.prepared`);
  for (const file of files.sort()) hash.update(file).update(readFileSync(join(HERE, file)));
  return hash.digest('hex');
};

for (const name of selectedApps()) {
  const app = APPS[name];
  if (!app.build) continue;
  const cwd = join(HERE, name);
  const stamp = join(cwd, '.prepared');
  const hash = fingerprint(name);
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) {
    console.log(`${app.label}: unchanged, skipped`);
    continue;
  }
  run(['npm', 'install', '--no-audit', '--no-fund'], cwd);
  run(['npm', 'install', '--no-save', '--no-audit', '--no-fund', tarball], cwd);
  const declared = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const shown = Object.keys({ ...declared.dependencies, ...declared.devDependencies })
    .filter((dependency) => !dependency.startsWith('@sveltejs/adapter') && !dependency.includes('vite-plugin'))
    .map((dependency) => `${dependency} ${JSON.parse(readFileSync(join(cwd, 'node_modules', dependency, 'package.json'), 'utf8')).version}`);
  console.log(`${app.label}: ${shown.join(', ')}`);
  run(app.build, cwd);
  writeFileSync(stamp, hash);
}
