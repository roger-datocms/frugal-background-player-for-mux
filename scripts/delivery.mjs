// Counts the video a page pulls from Mux, in the unit DatoCMS bills: seconds of video delivered.
// Mux counts every segment it sends, watched or not, in proportion to the bytes sent. DatoCMS reads those
// seconds from Mux's delivery report and bills them as streaming time. Renditions up to 1080p count once;
// 1440p and 2160p count three times.

/** How many billed seconds one delivered second costs above 1080p. */
const HIGH_RESOLUTION_MULTIPLIER = 3;

/**
 * Follows a page's Mux requests through a CDP session whose Network domain is enabled.
 *
 * @param cdp - The page's CDP session
 * @returns `totals()`: bytes and whole segments that came over the network, the seconds of video they hold
 *   (`delivered`), and those seconds as billed (`seconds`). `cached` counts segments the browser cache served,
 *   which cost nothing. `unknown` counts segments that no playlist listed. `heights` lists the rendition
 *   heights fetched.
 */
export const trackDelivery = (cdp) => {
  const playlistUrls = new Map();
  const durations = new Map();
  // Rendition playlist URL → its frame size, from the master playlist.
  const sizes = new Map();
  const requests = new Map();
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (/\.mux\.com\/v1\/chunk\//.test(request.url)) requests.set(requestId, { url: request.url, encoded: 0, body: 0, length: 0, isFinished: false, isCached: false });
    else if (/\.m3u8(\?|$)/.test(request.url)) playlistUrls.set(requestId, request.url);
  });
  cdp.on('Network.requestServedFromCache', ({ requestId }) => {
    const entry = requests.get(requestId);
    if (entry) entry.isCached = true;
  });
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    const entry = requests.get(requestId);
    if (!entry) return;
    const header = Object.entries(response.headers).find(([name]) => name.toLowerCase() === 'content-length');
    entry.length = Number(header?.[1]) || 0;
    if (response.fromDiskCache) entry.isCached = true;
  });
  cdp.on('Network.dataReceived', ({ requestId, dataLength, encodedDataLength }) => {
    const entry = requests.get(requestId);
    if (!entry) return;
    entry.body += dataLength;
    entry.encoded += encodedDataLength;
  });
  cdp.on('Network.loadingFinished', async ({ requestId, encodedDataLength }) => {
    const entry = requests.get(requestId);
    if (entry) {
      entry.encoded = encodedDataLength;
      entry.isFinished = true;
      return;
    }
    const playlistUrl = playlistUrls.get(requestId);
    if (!playlistUrl) return;
    const { body = '', base64Encoded = false } = await cdp.send('Network.getResponseBody', { requestId }).catch(() => ({}));
    const lines = (base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body).split('\n').map((line) => line.trim());
    const size = sizes.get(playlistUrl) ?? { width: 0, height: 0 };
    let duration = null;
    let variant = null;
    for (const line of lines) {
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const [, width, height] = /RESOLUTION=(\d+)x(\d+)/.exec(line) ?? [];
        variant = { width: Number(width) || 0, height: Number(height) || 0 };
      } else if (line.startsWith('#EXTINF:')) duration = Number.parseFloat(line.slice(8));
      else if (line && !line.startsWith('#') && variant) {
        sizes.set(new URL(line, playlistUrl).href, variant);
        variant = null;
      } else if (line && !line.startsWith('#') && duration !== null) {
        durations.set(new URL(line, playlistUrl).href, { duration, ...size });
        duration = null;
      }
    }
  });

  return {
    totals: () => {
      const totals = { bytes: 0, segments: 0, delivered: 0, seconds: 0, cached: 0, unknown: 0, heights: [] };
      for (const entry of requests.values()) {
        if (entry.isCached || (entry.isFinished && entry.encoded === 0)) {
          totals.cached += 1;
          continue;
        }
        totals.bytes += entry.encoded;
        if (entry.isFinished) totals.segments += 1;
        const segment = durations.get(entry.url);
        if (segment === undefined) {
          totals.unknown += 1;
          continue;
        }
        const share = entry.isFinished ? 1 : entry.length ? Math.min(1, entry.body / entry.length) : 0;
        // Mux's 1440p and 2160p tiers start above 1080p's frame size.
        const isHighResolution = Math.max(segment.width, segment.height) > 1920 || Math.min(segment.width, segment.height) > 1080;
        totals.delivered += segment.duration * share;
        totals.seconds += segment.duration * share * (isHighResolution ? HIGH_RESOLUTION_MULTIPLIER : 1);
        const height = Math.min(segment.width, segment.height);
        if (height && !totals.heights.includes(height)) totals.heights.push(height);
      }
      totals.heights.sort((first, second) => first - second);
      return totals;
    },
  };
};
