// Measures the demo pages in real Safari, where Mux Player plays with Safari's own HLS player, which no
// Chromium run can show.
// The page runs its own timed steps (?plan=) and posts its readings back (?report=).
// - ios: `simctl openurl` opens the page in the iOS Simulator's Safari. The simulator needs no window for
//   this. safaridriver would open one on the Mac and take the keyboard focus at every session.
// - macos: safaridriver opens each page in a new automation window, which starts with an empty cache.
//   Safari suspends video in hidden windows, so that window must stay visible: unlock the screen and leave
//   the Mac alone. The run keeps the display awake.
// Safari offers no byte counts and no throttling. So this reads the seconds of video each player holds in
// its buffer: a lower bound of what Mux delivered. The connection is not throttled.
//   node scripts/demo-safari.mjs [--runs 5] [--platforms ios,macos] [--udid <simulator>]
// Writes demo/side-by-side/out/safari.json, which demo-video.mjs turns into a card. A run replaces the
// platforms it measured there and keeps the others.
// ios (the default) needs Xcode with an iOS Simulator runtime. macos needs `sudo safaridriver --enable`
// once, and "Allow remote automation" in Safari's Developer settings.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN = 'http://localhost:4173';
const REPORT_PORT = 4174;
const RESULTS = join(ROOT, 'demo/side-by-side/out/safari.json');
const XCODE = '/Applications/Xcode.app/Contents/Developer';
const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const runs = Number(valueOf('--runs') ?? 5);
const platformKeys = (valueOf('--platforms') ?? 'ios').split(',');
/** The desktop Safari window: a common laptop size. */
const DESKTOP_WINDOW = { x: 40, y: 40, width: 1440, height: 900 };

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

/** Safari in the iOS Simulator, booted for the run when it is not running yet. */
const openSimulator = async () => {
  const device = pickSimulator();
  const wasBooted = device.state === 'Booted';
  if (!wasBooted) {
    simctl('boot', device.udid);
    simctl('bootstatus', device.udid);
    // Safari's first launch after a boot takes seconds, which the first run would count as start-up time.
    simctl('openurl', device.udid, `${ORIGIN}/test/pages/blank.html`);
    await new Promise((done) => setTimeout(done, 15_000));
  }
  return {
    // "com.apple.CoreSimulator.SimDeviceType.iPhone-17" → "iPhone 17"
    name: `iOS Simulator (${device.deviceTypeIdentifier.split('.').at(-1).replaceAll('-', ' ')})`,
    open: async (url) => {
      const opened = simctl('openurl', device.udid, url);
      if (opened.status !== 0) throw new Error(`simctl openurl failed: ${opened.stderr.trim()}`);
    },
    close: async () => {
      if (!wasBooted) simctl('shutdown', device.udid);
    },
  };
};

/** Safari on this Mac, through safaridriver: one automation window per page. */
const openDesktop = async () => {
  if (spawnSync('ioreg', ['-n', 'Root', '-d1'], { encoding: 'utf8' }).stdout.includes('"CGSSessionScreenIsLocked"=Yes')) throw new Error('The screen is locked: unlock it, since Safari suspends video in windows nobody can see.');
  // A sleeping display locks the screen and hides every window.
  const awake = spawn('caffeinate', ['-d'], { stdio: 'ignore' });
  // Below 5060: fetch refuses that port and a few above it.
  const port = 4723 + Math.floor(Math.random() * 300);
  const driver = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
  const call = async (method, path, body) => {
    const response = await fetch(`http://localhost:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const { value } = await response.json();
    if (value?.error) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await fetch(`http://localhost:${port}/status`).then(() => true, () => false)) break;
    await new Promise((done) => setTimeout(done, 300));
  }
  let sessionId = null;
  const endSession = async () => {
    if (sessionId) await call('DELETE', `/session/${sessionId}`).catch(() => {});
    sessionId = null;
  };
  return {
    name: 'macOS',
    open: async (url) => {
      await endSession();
      ({ sessionId } = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } }));
      await call('POST', `/session/${sessionId}/window/rect`, DESKTOP_WINDOW);
      await call('POST', `/session/${sessionId}/url`, { url });
    },
    close: async () => {
      await endSession();
      driver.kill();
      awake.kill();
    },
  };
};
const PLATFORMS = { ios: openSimulator, macos: openDesktop };

/** One page load in Safari. Returns what the page reports when its plan ends. */
const measure = async (platform, player, scenario) => {
  const run = randomUUID();
  const query = new URLSearchParams({ player, scenario: scenario.key, run, report: `http://localhost:${REPORT_PORT}/`, plan: JSON.stringify(scenario.steps) });
  const reported = new Promise((resolve, reject) => {
    waiting.set(run, resolve);
    setTimeout(() => reject(new Error(`No report from the page after ${scenario.seconds + 40} s`)), (scenario.seconds + 40) * 1000);
  });
  await platform.open(`${ORIGIN}/demo/side-by-side/page.html?${query}`);
  return reported;
};

/** The numbers one run contributes, from its readings. */
const numbersOf = (scenario, { readings }) => {
  const [end] = readings.end;
  const start = scenario.key === 'below' ? (end.playingAt === null || end.visibleAt === null ? null : Math.max(0, end.playingAt - end.visibleAt) / 1000) : end.playingAt === null ? null : end.playingAt / 1000;
  return { buffered: end.buffered, start, preloaded: readings.beforeScroll?.[0].buffered ?? null, engine: end.engine };
};

const server = spawn(process.execPath, [join(ROOT, 'test/server.mjs')], { stdio: 'ignore' });
let platform = null;
try {
  for (const key of platformKeys) {
    if (!PLATFORMS[key]) throw new Error(`Unknown platform "${key}": use ios or macos.`);
    platform = await PLATFORMS[key]();
    const rows = [];
    let label = `Safari, ${platform.name}`;
    let viewport = null;
    for (const scenario of SCENARIOS) {
      const row = { scenario: scenario.key };
      for (const player of ['mux', 'smarter']) {
        const samples = [];
        for (let run = 0; run < runs; run += 1) {
          const report = await measure(platform, player, scenario);
          if (report.isHidden) throw new Error('The page was hidden, so its video did not play as it does for a visitor.');
          label = `Safari ${/Version\/(\S+)/.exec(report.userAgent)?.[1] ?? ''}, ${platform.name}`;
          viewport = `${report.width}×${report.height}`;
          samples.push(numbersOf(scenario, report));
          console.log(`${key} ${scenario.key} ${player} run ${run + 1}: ${JSON.stringify(samples.at(-1))}`);
        }
        const column = (name) => samples.map((sample) => sample[name]).filter((value) => value !== null);
        const summary = (name) => (column(name).length ? { median: median(column(name)), min: Math.min(...column(name)), max: Math.max(...column(name)), runs: column(name) } : null);
        row[player] = { buffered: summary('buffered'), start: summary('start'), preloaded: summary('preloaded'), engine: samples[0].engine, neverStarted: samples.filter((sample) => sample.start === null).length };
      }
      rows.push(row);
    }
    await platform.close();
    platform = null;
    // Written after each platform, so a failure in a later one loses nothing.
    const kept = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, 'utf8')).platforms.filter((entry) => entry.key !== key) : [];
    const platforms = [...kept, { key, label, viewport, runs, measuredAt: new Date().toISOString().slice(0, 10), rows }].sort((first, second) => first.key.localeCompare(second.key));
    mkdirSync(dirname(RESULTS), { recursive: true });
    writeFileSync(RESULTS, JSON.stringify({ platforms }, null, 2));
    console.log(`\n${label}, page ${viewport}\nWrote ${RESULTS}\n`);
  }
} finally {
  await platform?.close();
  collector.close();
  server.kill();
}
