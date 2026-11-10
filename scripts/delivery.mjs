// Counts the video a page pulls from Mux, in the unit DatoCMS bills: seconds of video delivered.
// Mux counts every segment it sends, watched or not, in proportion to the bytes sent. DatoCMS reads those
// seconds from Mux's delivery report and bills them as streaming time. Renditions up to 1080p count once;
// 1440p and 2160p count three times, which this script ignores: its videos stop at 1080p.

/**
 * Follows a page's Mux requests through a CDP session whose Network domain is enabled.
 *
 * @param cdp - The page's CDP session
 * @returns `totals()`: bytes and whole segments that came over the network, and the seconds of video they hold.
 *   Responses from the browser cache count as zero. `unknown` counts segments that no playlist listed.
 */
export const trackDelivery = (cdp) => {
  const playlistUrls = new Map();
  const durations = new Map();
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
    let duration = null;
    for (const line of lines) {
      if (line.startsWith('#EXTINF:')) duration = Number.parseFloat(line.slice(8));
      else if (line && !line.startsWith('#') && duration !== null) {
        durations.set(new URL(line, playlistUrl).href, duration);
        duration = null;
      }
    }
  });

  return {
    totals: () => {
      const totals = { bytes: 0, segments: 0, seconds: 0, unknown: 0 };
      for (const entry of requests.values()) {
        if (entry.isCached || (entry.isFinished && entry.encoded === 0)) continue;
        totals.bytes += entry.encoded;
        if (entry.isFinished) totals.segments += 1;
        const duration = durations.get(entry.url);
        if (duration === undefined) totals.unknown += 1;
        else if (entry.isFinished) totals.seconds += duration;
        else if (entry.length) totals.seconds += duration * Math.min(1, entry.body / entry.length);
      }
      return totals;
    },
  };
};
