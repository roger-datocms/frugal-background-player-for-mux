#!/usr/bin/env node
// Serves one app for Playwright's `webServer`:  node serve.mjs <app> <start|dev> <port>
// Stays alive while the server runs, also for servers that detach themselves (Astro), and stops the server and
// everything it spawned when Playwright stops this process.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPS, ENV } from './apps.mjs';

const [name, mode, portText] = process.argv.slice(2);
const app = APPS[name];
const port = Number(portText);
const cwd = join(fileURLToPath(new URL('.', import.meta.url)), name === 'html' ? '.' : name);
const command = mode === 'dev' ? app.dev(port) : app.start(port);
const stopCommand = mode === 'dev' ? app.stopDev : app.stopStart;

// The server's output goes through this process: a server that detaches itself would otherwise hold Playwright's
// pipe open, and Playwright would wait for it after the tests.
const child = spawn(command[0], command.slice(1), { cwd, env: { ...ENV, PORT: String(port) }, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
child.stderr.pipe(process.stderr);
const stop = () => {
  if (stopCommand) spawnSync(stopCommand[0], stopCommand.slice(1), { cwd, env: ENV });
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Already gone.
  }
  process.exit(0);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
child.on('exit', (code) => {
  // A detaching server exits 0 and keeps serving; anything else is a failure.
  if (code !== 0) process.exit(code ?? 1);
});
// Keeps the process alive after a detaching server's launcher exits.
setInterval(() => {}, 1 << 30);
