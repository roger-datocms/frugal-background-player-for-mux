// Static server for the tests and the demo. Serves the repository root.
//   /slow/<kbps>/<path>   the same file, throttled to that many kilobits per second
//   /slow/<kbps>@<n,m>/<path>  the same, but only segments n and m are throttled
//   /missing/...          always 404
//   /cached/<path>        the same file, with segments cacheable for a week as Mux serves them
//   /cached-<key>/<path>  the same, and counts the segments sent in full; /deliveries/<key> returns the counts
// Otherwise responses are never cached, so every re-request of a segment is visible to the tests. JavaScript is gzipped, as
// production hosts serve it, so script sizes and timings measured here hold elsewhere.
import { spawn } from 'node:child_process';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT ?? 4173);
// This machine only, unless HOST says otherwise: the server serves the whole repository.
const HOST = process.env.HOST ?? '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.m4s': 'video/iso.segment',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
};

/** Pipes a file to the response at a fixed rate, in 50 ms slices. */
const throttle = (stream, response, kbps) => {
  const bytesPerSlice = Math.max(1, Math.floor((kbps * 1000) / 8 / 20));
  let queue = Buffer.alloc(0);
  let isEnded = false;
  stream.on('data', (chunk) => {
    queue = Buffer.concat([queue, chunk]);
  });
  stream.on('end', () => {
    isEnded = true;
  });
  const timer = setInterval(() => {
    if (queue.length) {
      response.write(queue.subarray(0, bytesPerSlice));
      queue = queue.subarray(bytesPerSlice);
    } else if (isEnded) {
      clearInterval(timer);
      response.end();
    }
  }, 50);
  response.on('close', () => clearInterval(timer));
};

/** Segments sent under each /cached-<key>/ prefix, by path: what a CDN would bill, unlike requests a cache answered. */
const deliveries = new Map();

createServer((request, response) => {
  const url = new URL(request.url, `http://${request.headers.host}`);
  let path = decodeURIComponent(url.pathname);
  const deliveriesKey = path.match(/^\/deliveries\/([\w-]+)$/)?.[1];
  if (deliveriesKey) {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(deliveries.get(deliveriesKey) ?? {}));
    return;
  }
  // Like Mux's segments, cacheable for a week: the browser's cache may answer a repeat request.
  const cached = path.match(/^\/cached(?:-([\w-]+))?(\/.*)$/);
  const isCacheable = Boolean(cached);
  if (cached) path = cached[2];
  const key = cached?.[1];
  // Counted once sent in full: a download the player abandons halfway (hls.js's emergency switch down) isn't.
  if (key && /\.(ts|m4s)$/.test(path)) {
    const countedPath = path;
    response.on('finish', () => {
      const counts = deliveries.get(key) ?? {};
      counts[countedPath] = (counts[countedPath] ?? 0) + 1;
      deliveries.set(key, counts);
    });
  }
  const slowMatch = path.match(/^\/slow\/(\d+)(?:@([\d,]+))?(\/.*)$/);
  if (slowMatch) path = slowMatch[3];
  const segment = path.match(/seg(\d+)\.(?:ts|m4s)$/)?.[1];
  // Without a list, every file is throttled; with one, only those segments.
  const slow = slowMatch && (!slowMatch[2] || (segment !== undefined && slowMatch[2].split(',').includes(segment))) ? slowMatch : null;
  const file = normalize(join(ROOT, path === '/' ? '/demo/index.html' : path));
  let size;
  try {
    if (!file.startsWith(ROOT) || path.startsWith('/missing/') || /\/\./.test(path)) throw new Error('outside root');
    const info = statSync(file);
    if (!info.isFile()) throw new Error('not a file');
    size = info.size;
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' }).end('Not found');
    return;
  }
  const headers = {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': isCacheable && !/\.m3u8$/.test(path) ? 'max-age=604800' : 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
  };
  const range = request.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && !slow) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    response.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    createReadStream(file, { start, end }).pipe(response);
    return;
  }
  if (!slow && /\.m?js$/.test(file) && /\bgzip\b/.test(request.headers['accept-encoding'] ?? '')) {
    const body = gzipSync(readFileSync(file));
    response.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': body.length, Vary: 'Accept-Encoding' }).end(body);
    return;
  }
  response.writeHead(200, { ...headers, 'Content-Length': size });
  if (slow) throttle(createReadStream(file), response, Number(slow[1]));
  else createReadStream(file).pipe(response);
}).listen(PORT, HOST, () => {
  console.log(`http://localhost:${PORT}/`);
  if (process.argv.includes('--open')) spawn('open', [`http://localhost:${PORT}/`], { stdio: 'ignore' });
});
