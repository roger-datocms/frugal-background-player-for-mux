// Records a side-by-side video: Mux Player as the DatoCMS components configure it, next to
// <smarter-background-video>, in several visitor scenarios. Both run in Chromium on a 2× phone-sized
// page, throttled to DevTools' "Fast 4G" preset, with the browser cache on. Needs ffmpeg.
// The main number is streaming time billed (see delivery.mjs); megabytes are what the visitor downloads.
//   npm run demo-video                          every scenario, to demo/side-by-side/out/side-by-side.mp4
//   npm run demo-video -- --only hero,cards     some scenarios
//   npm run demo-video -- --out ~/demo.mp4      another output file
import { chromium } from '@playwright/test';
import { trackDelivery } from './delivery.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN = 'http://localhost:4173';
const STAGE = { width: 960, height: 960 };
const PHONE = { width: 400, height: 800 };
const STRIP_HEIGHT = 120;
const FRAME_RATE = 30;
/** Seconds each scenario holds its last frame, so viewers can read the numbers. */
const HOLD_SECONDS = 4;
/** Chrome DevTools' "Fast 4G" preset: latency in ms, throughput in bytes per second. */
const FAST_4G = { offline: false, latency: 60, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 };
/** Every clip uses the same codec settings and colour range, so they join cleanly. */
const ENCODE = ['-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-color_range', 'tv'];
const CONDITIONS = 'Chromium · Fast 4G (9 Mbit/s, 60 ms latency) · 400 px wide page on a 2× screen';

const SIDES = [
  { player: 'mux', tag: 'Today', name: 'Mux Player 3.14.1, DatoCMS defaults', accent: '#ff8a5c' },
  { player: 'smarter', tag: 'New', name: '<smarter-background-video>', accent: '#4ade80' },
];

const SCENARIOS = [
  {
    key: 'hero',
    title: 'A 62-second hero video',
    subtitle: 'The visitor watches for a few seconds, then scrolls on.',
    seconds: 24,
    maxBilled: 70,
    maxAhead: 60,
    steps: [{ at: 8, event: 'The visitor scrolls on', run: (page) => page.evaluate(() => window.scrollTo({ top: 1700, behavior: 'smooth' })) }],
  },
  {
    key: 'below',
    title: 'A video three screens down',
    subtitle: 'The visitor reads the top of the page, then scrolls down to the video.',
    seconds: 22,
    startMode: 'visible',
    maxBilled: 20,
    maxAhead: 12,
    // Four swipes, as a reader scrolls. The last one centers the video.
    steps: [0.25, 0.5, 0.75, 1].map((share, index) => ({
      at: 6 + index * 1.3,
      event: 'The visitor scrolls down',
      run: (page) =>
        page.evaluate((part) => {
          const slot = document.querySelector('.slot');
          window.scrollTo({ top: (slot.offsetTop - (innerHeight - slot.offsetHeight) / 2) * part, behavior: 'smooth' });
        }, share),
    })),
  },
  {
    key: 'cards',
    title: 'Four card videos on screen',
    subtitle: 'Each card is 182 px wide.',
    seconds: 24,
    isMany: true,
    maxBilled: 160,
    maxAhead: 120,
  },
  {
    key: 'loop',
    title: 'A 26-second loop, left playing',
    subtitle: 'It plays three times in 80 seconds, in a 400 px wide box.',
    seconds: 80,
    speed: 4,
    maxBilled: 45,
    maxAhead: 30,
  },
];

const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const only = valueOf('--only')?.split(',');
const output = resolve(valueOf('--out') ?? join(ROOT, 'demo/side-by-side/out/side-by-side.mp4'));
const scenarios = SCENARIOS.filter(({ key }) => !only || only.includes(key));
const workDir = mkdtempSync(join(tmpdir(), 'demo-video-'));

const sleep = (milliseconds) => new Promise((done) => setTimeout(done, Math.max(0, milliseconds)));
const escapeHtml = (text) => text.replace(/[&<>]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);

/** Runs ffmpeg and throws with its last output when it fails. */
const ffmpeg = (...ffmpegArgs) => {
  const result = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...ffmpegArgs], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr.slice(-2000)}`);
};

const CARD_STYLE = `
  html, body { margin: 0; height: 100%; }
  body { font: 28px/1.3 system-ui, sans-serif; color: #f2f3f5; background: #0e1014; box-sizing: border-box; }
  .pill { display: inline-block; padding: 4px 14px; border-radius: 8px; font-size: 0.6em; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #0e1014; background: #ffd166; white-space: nowrap; }
  .muted { color: #9aa0ab; }
  .today { color: #ff8a5c; }
  .new { color: #4ade80; }`;

/** Renders HTML to a PNG of the given size. */
const shoot = async (browser, body, size, file) => {
  const page = await browser.newPage({ viewport: size });
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${CARD_STYLE}</style>${body}`);
  await page.screenshot({ path: file });
  await page.close();
};

/** The banner above both halves while a scenario plays. */
const stripHtml = (scenario, number) => `
  <body style="display:flex;align-items:center;gap:24px;padding:0 40px;border-bottom:2px solid #23262e">
    <span class="pill">${number} of ${scenarios.length}</span>
    <div style="flex:1"><b style="font-size:34px">${escapeHtml(scenario.title)}</b><div class="muted" style="font-size:22px">${escapeHtml(scenario.subtitle)}</div></div>
    <div class="muted" style="font-size:19px;text-align:right">${CONDITIONS}${scenario.speed ? `<br><b style="color:#ffd166">Shown at ${scenario.speed}× speed</b>` : ''}</div>
  </body>`;

/** The full-screen card before a scenario. */
const titleHtml = (scenario, number) => `
  <body style="display:flex;flex-direction:column;justify-content:center;padding:0 160px">
    <div><span class="pill" style="font-size:26px">Scenario ${number} of ${scenarios.length}</span></div>
    <h1 style="font-size:84px;margin:28px 0 12px">${escapeHtml(scenario.title)}</h1>
    <div class="muted" style="font-size:40px">${escapeHtml(scenario.subtitle)}</div>
  </body>`;

const introHtml = () => `
  <body style="display:flex;flex-direction:column;justify-content:center;padding:0 160px">
    <h1 style="font-size:76px;margin:0 0 28px">Background video on a phone, over 4G</h1>
    <div style="font-size:40px"><span class="today">Left: Mux Player 3.14.1, as the DatoCMS video components set it up</span><br><span class="new">Right: ${escapeHtml('<smarter-background-video>')}</span></div>
    <div style="font-size:30px;margin-top:40px">DatoCMS bills streaming time: every second of video that Mux delivers, watched or not.<br>Megabytes are what the visitor's connection carries. Up to 1080p, they don't change the bill.</div>
    <div class="muted" style="font-size:26px;margin-top:32px">${CONDITIONS}<br>Browser cache on. Both sides run at the same time, on the same videos.</div>
  </body>`;

/** The closing card: one row of final numbers per scenario. */
const summaryHtml = (results) => `
  <body style="display:flex;flex-direction:column;justify-content:center;padding:0 110px">
    <h1 style="font-size:60px;margin:0 0 30px">Measured in this recording</h1>
    <table style="border-collapse:collapse;width:100%;font-size:29px">
      <tr class="muted" style="text-align:left;font-size:22px"><th style="padding:10px 0">Scenario</th><th class="today">Mux Player, DatoCMS defaults</th><th class="new">${escapeHtml('<smarter-background-video>')}</th></tr>
      ${results
        .map(
          ({ scenario, sides }) => `
      <tr style="border-top:2px solid #23262e;vertical-align:top">
        <td style="padding:16px 24px 16px 0"><b>${escapeHtml(scenario.title)}</b><div class="muted" style="font-size:21px">${scenario.startMode === 'visible' ? 'start = after scrolling into view' : 'start = after the page began to load'}</div></td>
        ${sides
          .map(
            (side, index) => `
        <td style="padding:16px 24px 16px 0"><b class="${index ? 'new' : 'today'}">${side.billed.toFixed(0)} s billed</b> · ${side.megabytes.toFixed(1)} MB
          <div class="muted" style="font-size:21px">start ${side.started} · ${side.quality}</div></td>`,
          )
          .join('')}
      </tr>`,
        )
        .join('')}
    </table>
    <div class="muted" style="font-size:21px;margin-top:30px">Billed = seconds of video delivered by Mux, which DatoCMS bills as streaming time. Estimated from the segments each page fetched.<br>${CONDITIONS} · browser cache on · ${new Date().toISOString().slice(0, 10)}<br>Hero footage: Sintel, © Blender Foundation | durian.blender.org, CC BY 3.0</div>
  </body>`;

/**
 * Starts a JPEG screencast of a page. Returns its frames (file and wall-clock time) and a stop function.
 * Chromium sends a frame only when the page changes. So `everyNthFrame` above 1 can drop the last change of a
 * page that then stays still; use it only for pages that keep changing.
 */
const screencast = async (cdp, size, everyNthFrame, framesDir) => {
  mkdirSync(framesDir, { recursive: true });
  const frames = [];
  const writes = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = join(framesDir, `${String(frames.length).padStart(6, '0')}.jpg`);
    frames.push({ file, time: metadata.timestamp });
    writes.push(writeFile(file, Buffer.from(data, 'base64')));
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: size.width, maxHeight: size.height, everyNthFrame });
  return {
    frames,
    stop: async () => {
      await cdp.send('Page.stopScreencast');
      await Promise.all(writes);
    },
  };
};

/**
 * Opens one half: the real page (phone-sized, throttled, bytes counted) and the stage with the live numbers.
 * Each gets its own screencast; `composeScenario` lays the page over the stage's phone screen.
 */
const openSide = async (browser, side, scenario, dir) => {
  const phoneContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2 });
  const phone = await phoneContext.newPage();
  const phoneCdp = await phoneContext.newCDPSession(phone);
  await phoneCdp.send('Network.enable');
  await phoneCdp.send('Network.emulateNetworkConditions', FAST_4G);

  const delivery = trackDelivery(phoneCdp);

  const stageContext = await browser.newContext({ viewport: STAGE });
  const stage = await stageContext.newPage();
  await stage.goto(`${ORIGIN}/demo/side-by-side/stage.html`);
  await stage.evaluate((options) => window.setup(options), {
    tag: side.tag,
    name: side.name,
    accent: side.accent,
    startMode: scenario.startMode ?? 'load',
    isMany: Boolean(scenario.isMany),
    maxBilled: scenario.maxBilled,
    maxAhead: scenario.maxAhead,
  });

  /** Copies the page's player states and the byte count to the stage. */
  const relay = async () => {
    const players = await phone.evaluate(() => window.probe?.() ?? null).catch(() => null);
    await stage.evaluate(([probed, totals]) => window.update(probed, totals), [players, delivery.totals()]).catch(() => {});
  };
  let isRelaying = true;
  const relayLoop = (async () => {
    while (isRelaying) {
      await relay();
      await sleep(80);
    }
  })();

  const phoneCast = await screencast(phoneCdp, PHONE, 1, join(dir, 'phone'));
  const stageCast = await screencast(await stageContext.newCDPSession(stage), STAGE, 2, join(dir, 'stage'));

  return {
    phone,
    stage,
    phoneFrames: phoneCast.frames,
    stageFrames: stageCast.frames,
    start: () => Promise.all([stage.evaluate(() => window.start()), phone.goto(`${ORIGIN}/demo/side-by-side/page.html?player=${side.player}&scenario=${scenario.key}`, { waitUntil: 'commit' })]),
    finish: async () => {
      isRelaying = false;
      await relayLoop;
      await relay();
      return stage.evaluate((clock) => window.finish(clock), `${scenario.seconds.toFixed(1)} s`);
    },
    close: async () => {
      await Promise.all([phoneCast.stop(), stageCast.stop()]);
      await Promise.all([phoneContext.close(), stageContext.close()]);
    },
  };
};

/** Turns screencast frames between two wall-clock times into a constant-frame-rate video of the given size. */
const encodeFrames = (frames, beganAt, endedAt, size, file) => {
  const firstIndex = Math.max(0, frames.findLastIndex(({ time }) => time <= beganAt));
  const used = frames.slice(firstIndex).filter(({ time }) => time < endedAt);
  const lines = ['ffconcat version 1.0'];
  used.forEach((frame, index) => {
    const end = index + 1 < used.length ? used[index + 1].time : endedAt;
    lines.push(`file '${frame.file}'`, `duration ${(end - Math.max(frame.time, beganAt)).toFixed(4)}`);
  });
  // The concat demuxer ignores the last duration unless the file is listed once more.
  lines.push(`file '${used.at(-1).file}'`);
  writeFileSync(`${file}.txt`, lines.join('\n'));
  ffmpeg('-f', 'concat', '-safe', '0', '-i', `${file}.txt`, '-vf', `fps=${FRAME_RATE},scale=${size.width}:${size.height}:flags=lanczos:in_range=pc:out_range=tv,format=yuv420p`, '-t', (endedAt - beganAt).toFixed(3), ...ENCODE, '-crf', '12', file);
};

/** A still image as a video clip. */
const stillClip = (image, seconds, file) => {
  ffmpeg('-loop', '1', '-framerate', String(FRAME_RATE), '-t', String(seconds), '-i', image, '-vf', 'scale=out_range=tv,format=yuv420p', ...ENCODE, '-crf', '16', file);
};

/** Records both halves of one scenario at the same time and returns its clips and final numbers. */
const recordScenario = async (browser, scenario, number) => {
  const dir = join(workDir, scenario.key);
  const sides = await Promise.all(SIDES.map((side) => openSide(browser, side, scenario, join(dir, side.player))));

  // Where the stage draws the phone screen, and a mask of its rounded shape.
  const screen = await sides[0].stage.evaluate(() => {
    const { x, y } = document.getElementById('screen').getBoundingClientRect();
    return { x, y };
  });
  const maskPage = await browser.newPage({ viewport: STAGE });
  await maskPage.goto(`${ORIGIN}/demo/side-by-side/stage.html`);
  await maskPage.addStyleTag({ content: 'body { background: #000 !important; } body * { visibility: hidden; box-shadow: none !important; } #screen { visibility: visible; }' });
  const mask = join(dir, 'mask.png');
  await maskPage.screenshot({ path: mask });
  await maskPage.close();

  await sleep(500);
  const beganAt = Date.now();
  await Promise.all(sides.map((side) => side.start()));
  for (const step of scenario.steps ?? []) {
    await sleep(beganAt + step.at * 1000 - Date.now());
    await Promise.all(sides.map(({ phone, stage }) => Promise.all([stage.evaluate((text) => window.setEvent(text), step.event), step.run(phone)])));
  }
  await sleep(beganAt + scenario.seconds * 1000 - Date.now());
  const numbers = await Promise.all(sides.map((side) => side.finish()));
  await sleep(400);
  const endedAt = Date.now();
  await Promise.all(sides.map((side) => side.close()));

  const inputs = sides.flatMap(({ stageFrames, phoneFrames }, index) => {
    const stageFile = join(dir, `${SIDES[index].player}-stage.mp4`);
    const phoneFile = join(dir, `${SIDES[index].player}-phone.mp4`);
    encodeFrames(stageFrames, beganAt / 1000, endedAt / 1000, STAGE, stageFile);
    encodeFrames(phoneFrames, beganAt / 1000, endedAt / 1000, PHONE, phoneFile);
    return ['-i', stageFile, '-i', phoneFile];
  });
  const strip = join(dir, 'strip.png');
  await shoot(browser, stripHtml(scenario, number), { width: STAGE.width * 2, height: STRIP_HEIGHT }, strip);
  const title = join(dir, 'title.png');
  await shoot(browser, titleHtml(scenario, number), { width: STAGE.width * 2, height: STAGE.height + STRIP_HEIGHT }, title);
  stillClip(title, 3, join(dir, 'title.mp4'));
  const clip = join(dir, 'clip.mp4');
  const seconds = ((endedAt - beganAt) / 1000).toFixed(3);
  const still = (file) => ['-loop', '1', '-framerate', String(FRAME_RATE), '-t', seconds, '-i', file];
  const half = (stageInput, phoneInput, maskLabel, label) =>
    `[${phoneInput}:v]pad=${STAGE.width}:${STAGE.height}:${Math.round(screen.x)}:${Math.round(screen.y)},format=gbrp[phone${label}];[${stageInput}:v]format=gbrp[stage${label}];[stage${label}][phone${label}][${maskLabel}]maskedmerge[${label}]`;
  ffmpeg(
    ...inputs,
    ...still(mask),
    ...still(strip),
    ...[
      '-filter_complex',
      [
        '[4:v]format=gbrp,split[mask0][mask1]',
        half(0, 1, 'mask0', 'left'),
        half(2, 3, 'mask1', 'right'),
        `[left][right]hstack,scale=out_range=tv,format=yuv420p[row];[5:v]scale=out_range=tv,format=yuv420p[strip];[strip][row]vstack=shortest=1[v]`,
      ].join(';'),
    ],
    ...['-map', '[v]', ...ENCODE, '-crf', '12', join(dir, 'composite.mp4')],
  );
  // A second pass: in the graph above, tpad adds nothing after the looped stills end.
  ffmpeg('-i', join(dir, 'composite.mp4'), '-vf', `setpts=PTS/${scenario.speed ?? 1},tpad=stop_mode=clone:stop_duration=${HOLD_SECONDS},fps=${FRAME_RATE}`, ...ENCODE, '-crf', '16', clip);
  return { scenario, sides: numbers, clips: [join(dir, 'title.mp4'), clip] };
};

const server = spawn(process.execPath, [join(ROOT, 'test/server.mjs')], { stdio: 'ignore' });
await sleep(1000);
const browser = await chromium.launch();
try {
  const results = [];
  for (const [index, scenario] of scenarios.entries()) {
    console.log(`Recording "${scenario.title}" (${scenario.seconds} s)…`);
    const result = await recordScenario(browser, scenario, index + 1);
    result.sides.forEach((side, sideIndex) => console.log(`  ${SIDES[sideIndex].name}: ${side.billed.toFixed(1)} s billed, ${side.megabytes.toFixed(1)} MB, ${side.segments} segments, ${side.unknown} unknown, start ${side.started}, ${side.quality}, ${side.ahead.toFixed(0)} s ahead`));
    results.push(result);
  }
  const frame = { width: STAGE.width * 2, height: STAGE.height + STRIP_HEIGHT };
  await shoot(browser, introHtml(), frame, join(workDir, 'intro.png'));
  stillClip(join(workDir, 'intro.png'), 5, join(workDir, 'intro.mp4'));
  await shoot(browser, summaryHtml(results), frame, join(workDir, 'summary.png'));
  stillClip(join(workDir, 'summary.png'), 10, join(workDir, 'summary.mp4'));
  const clips = [join(workDir, 'intro.mp4'), ...results.flatMap(({ clips: scenarioClips }) => scenarioClips), join(workDir, 'summary.mp4')];
  writeFileSync(join(workDir, 'clips.txt'), clips.map((clip) => `file '${clip}'`).join('\n'));
  mkdirSync(dirname(output), { recursive: true });
  ffmpeg('-f', 'concat', '-safe', '0', '-i', join(workDir, 'clips.txt'), ...ENCODE, '-crf', '20', '-preset', 'slow', '-movflags', '+faststart', output);
  writeFileSync(output.replace(/\.mp4$/, '.json'), JSON.stringify(results.map(({ scenario, sides }) => ({ scenario: scenario.title, mux: sides[0], smarter: sides[1] })), null, 2));
  console.log(`\nWrote ${output}`);
} finally {
  await browser.close();
  server.kill();
  if (!args.includes('--keep')) rmSync(workDir, { recursive: true, force: true });
  else console.log(`Kept ${workDir}`);
}
