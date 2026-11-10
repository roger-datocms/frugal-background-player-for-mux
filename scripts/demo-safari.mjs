// Measures the demo pages in real Safari in the iOS Simulator, where Mux Player plays with Safari's own HLS
// player, which no Chromium run can show.
// It uses no WebDriver: safaridriver opens a simulator window on the Mac and takes the keyboard focus at
// every session. Instead, `simctl openurl` opens the page in the simulator's Safari, the page runs its own
// timed steps (?plan=), and posts its readings back (?report=). The simulator needs no window for this.
// Safari offers no byte counts and no throttling. So this reads the seconds of video each player holds in
// its buffer: a lower bound of what Mux delivered. The connection is not throttled.
//   node scripts/demo-safari.mjs [--runs 5] [--udid <simulator>]
// Writes demo/side-by-side/out/safari.json, which demo-video.mjs turns into a card.
// Needs Xcode with an iOS Simulator runtime.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN = 'http://localhost:4173';
const REPORT_PORT = 4174;
const XCODE = '/Applications/Xcode.app/Contents/Developer';
const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const runs = Number(valueOf('--runs') ?? 5);

const median = (values) => [...values].sort((first, second) => first - second)[Math.floor(values.length / 2)];
const simctl = (...simctlArgs) => spawnSync('xcrun', ['simctl', ...simctlArgs], { encoding: 'utf8', env: { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR ?? XCODE } });
const SWIPES = [0.25, 0.5, 0.75, 1].map((targetShare, index) => ({ at: 6000 + index * 1300, targetShare }));

// `steps` run inside the page, timed from the start of its load: scroll, store a probe() reading, or report.
const SCENARIOS = [
  { key: 'hero', seconds: 24, steps: [{ at: 8000, scrollTop: 1700 }, { at: 24000, read: 'end', report: true }] },
  { key: 'below', seconds: 22, steps: [{ at: 5800, read: 'beforeScroll' }, ...SWIPES, { at: 22000, read: 'end', report: true }] },
];

/** The simulator to use: --udid, else a booted iPhone, else the newest available iPhone. */
const pickSimulator = () => {
  const devices = Object.entries(JSON.parse(simctl('list', 'devices', 'available', '--json').stdout).devices)
    .filter(([runtime]) => runtime.includes('iOS'))
    .flatMap(([, entries]) => entries)
    .filter((device) => device.name.startsWith('iPhone'));
  const requested = valueOf('--udid');
  const device = requested ? devices.find((entry) => entry.udid === requested) : (devices.find((entry) => entry.state === 'Booted') ?? devices.at(-1));
  if (!device) throw new Error('No iPhone simulator found.');
  return device;
};

// The pages post their readings here.
const waiting = new Map();
const collector = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => {
    body += chunk;
  });
  request.on('end', () => {
    response.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end();
    if (request.method !== 'POST') return;
    const report = JSON.parse(body);
    waiting.get(report.run)?.(report);
  });
}).listen(REPORT_PORT);

/** One page load in the simulator's Safari. Returns what the page reports when its plan ends. */
const measure = async (udid, player, scenario) => {
  const run = randomUUID();
  const query = new URLSearchParams({ player, scenario: scenario.key, run, report: `http://localhost:${REPORT_PORT}/`, plan: JSON.stringify(scenario.steps) });
  const reported = new Promise((resolve, reject) => {
    waiting.set(run, resolve);
    setTimeout(() => reject(new Error(`No report from the page after ${scenario.seconds + 40} s`)), (scenario.seconds + 40) * 1000);
  });
  const opened = simctl('openurl', udid, `${ORIGIN}/demo/side-by-side/page.html?${query}`);
  if (opened.status !== 0) throw new Error(`simctl openurl failed: ${opened.stderr.trim()}`);
  return reported;
};

/** The numbers one run contributes, from its readings. */
const numbersOf = (scenario, { readings }) => {
  const [end] = readings.end;
  const start = scenario.key === 'below' ? (end.playingAt === null || end.visibleAt === null ? null : Math.max(0, end.playingAt - end.visibleAt) / 1000) : end.playingAt === null ? null : end.playingAt / 1000;
  return { buffered: end.buffered, start, preloaded: readings.beforeScroll?.[0].buffered ?? null, engine: end.engine };
};

const server = spawn(process.execPath, [join(ROOT, 'test/server.mjs')], { stdio: 'ignore' });
const device = pickSimulator();
const wasBooted = device.state === 'Booted';
try {
  if (!wasBooted) {
    simctl('boot', device.udid);
    simctl('bootstatus', device.udid);
  }
  const rows = [];
  let label = 'Safari, iOS Simulator';
  let viewport = null;
  for (const scenario of SCENARIOS) {
    const row = { scenario: scenario.key };
    for (const player of ['mux', 'smarter']) {
      const samples = [];
      for (let run = 0; run < runs; run += 1) {
        const report = await measure(device.udid, player, scenario);
        if (report.isHidden) console.warn('The page was hidden: playback numbers are not valid.');
        label = `Safari ${/Version\/(\S+)/.exec(report.userAgent)?.[1] ?? ''}, iOS Simulator (${device.name})`;
        viewport = `${report.width}×${report.height}`;
        samples.push(numbersOf(scenario, report));
        console.log(`${scenario.key} ${player} run ${run + 1}: ${JSON.stringify(samples.at(-1))}`);
      }
      const column = (name) => samples.map((sample) => sample[name]).filter((value) => value !== null);
      const summary = (name) => (column(name).length ? { median: median(column(name)), min: Math.min(...column(name)), max: Math.max(...column(name)), runs: column(name) } : null);
      row[player] = { buffered: summary('buffered'), start: summary('start'), preloaded: summary('preloaded'), engine: samples[0].engine, neverStarted: samples.filter((sample) => sample.start === null).length };
    }
    rows.push(row);
  }
  const out = join(ROOT, 'demo/side-by-side/out');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'safari.json'), JSON.stringify({ measuredAt: new Date().toISOString().slice(0, 10), runs, platforms: [{ label, viewport, rows }] }, null, 2));
  console.log(`\n${label}, page ${viewport}\nWrote ${join(out, 'safari.json')}`);
} finally {
  if (!wasBooted) simctl('shutdown', device.udid);
  collector.close();
  server.kill();
}
