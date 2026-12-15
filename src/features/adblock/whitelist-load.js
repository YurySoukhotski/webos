// The whitelist-load: pre-fetch the user's whitelist-channel videos (an InnerTube
// search per whitelist word) into a pool, so that when the forbidden-word filter
// removes a video, a whitelist video is inserted in its place by default.
//
// Runs at page load (async). The pool is consumed by the fallback prune
// (fallback.js pruneWebContent): a removed videoRenderer is swapped, in place,
// for the next whitelist videoRenderer. Config: videoWhitelistWords (+ the
// built-in DEFAULT_WHITELIST_WORDS), so the default whitelist is fetched on its own.
import { configGetAll } from '../../core/config.js';
import { effectiveWhitelistWords } from './title-filter.js';

const POOL_SIZE = 30;
const pool = { videos: [], taken: 0, loading: false, ready: false };

// A complete WEB InnerTube context (the minimal one is rejected with 400), used
// when the page's ytcfg / ytInitialData context is absent. The public WEB API
// key (embedded in every YouTube page) is the fallback when ytcfg is absent.
const WEB_API_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
function webContext() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || 'Mozilla/5.0';
  return {
    client: {
      clientName: 'WEB',
      clientVersion: '2.20240101.00.00',
      hl: 'ru',
      gl: 'RU',
      remoteHost: 'www.youtube.com',
      platform: 'DESKTOP',
      clientFormFactor: 'UNKNOWN_FORM_FACTOR',
      userAgent: ua + ' gzip',
      browserName: 'Chrome',
      browserVersion: '120.0.0.0'
    }
  };
}

function ytcfg() {
  return (typeof window !== 'undefined' && window.ytcfg) || {};
}

// The whitelist words to search (built-in + config, deduped).
function whitelistWords() {
  const cfg = configGetAll();
  return effectiveWhitelistWords(cfg.videoWhitelistWords);
}

function innerTubeContext() {
  const fromCfg = ytcfg().INNERTUBE_CONTEXT;
  if (fromCfg) return fromCfg;
  const rc = typeof window !== 'undefined' && window.ytInitialData && window.ytInitialData.responseContext;
  if (rc && rc.client) return { client: rc.client };
  return webContext();
}

function innerTubeApiKey() {
  return ytcfg().INNERTUBE_API_KEY || WEB_API_KEY;
}

// The InnerTube context (a minimal one is rejected with 400) is read from the
// page: window.ytcfg.INNERTUBE_CONTEXT, or — when ytcfg is absent — the real
// client from window.ytInitialData.responseContext. Wait until either is ready.
function contextAvailable() {
  if (ytcfg().INNERTUBE_CONTEXT) return true;
  const rc = typeof window !== 'undefined' && window.ytInitialData && window.ytInitialData.responseContext;
  return !!(rc && rc.client);
}

function waitForContext(timeoutMs) {
  return new Promise(function (resolve) {
    const start = Date.now();
    (function poll() {
      if (contextAvailable() || Date.now() - start >= timeoutMs) resolve();
      else setTimeout(poll, 100);
    })();
  });
}

// Collect the videoRenderer items from a (web) search response, in order, up to
// `limit`. The web search nests them arbitrarily deep, so this walks it.
function collectVideos(node, out, limit) {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length && out.length < limit; i++) {
      const item = node[i];
      if (item && item.videoRenderer) out.push(item.videoRenderer);
      else collectVideos(item, out, limit);
    }
    return;
  }
  const keys = Object.keys(node);
  for (let i = 0; i < keys.length && out.length < limit; i++) {
    collectVideos(node[keys[i]], out, limit);
  }
}

// One InnerTube search for `query`, resolving to an array of videoRenderer.
function searchVideos(query) {
  const key = innerTubeApiKey();
  const url =
    'https://www.youtube.com/youtubei/v1/search?prettyPrint=false' +
    (key ? '&key=' + encodeURIComponent(key) : '');
  const body = { context: innerTubeContext(), query: query, params: 'EgIQAQ%3D%3D' };
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
    .then((r) => {
      if (!r || !r.ok) return null;
      return r.json();
    })
    .then((data) => {
      const out = [];
      collectVideos(data, out, POOL_SIZE);
      return out;
    })
    .catch(() => []);
}

/**
 * Fetches the whitelist videos (searches each whitelist word in parallel, then
 * combines and dedupes by videoId). Idempotent: runs once until reload().
 */
export function loadWhitelistVideos() {
  if (pool.loading || pool.ready) return;
  const words = whitelistWords();
  if (!words.length) return;
  pool.loading = true;
  waitForContext(2000)
    .then(() => Promise.all(words.map(searchVideos)))
    .then((all) => {
      const seen = {};
      const out = [];
      for (let i = 0; i < all.length; i++) {
        const list = all[i] || [];
        for (let j = 0; j < list.length && out.length < POOL_SIZE; j++) {
          const video = list[j];
          const id = video && video.videoId;
          if (!id || seen[id]) continue;
          seen[id] = true;
          out.push(video);
        }
      }
      if (out.length > 0) {
        pool.videos = out;
        pool.taken = 0;
        pool.ready = true;
      }
    })
    .catch(() => {});
}

/**
 * The next whitelist videoRenderer (cycling through the pool), or null when the
 * pool is empty (not fetched yet). Repeats once the pool is cycled through.
 */
export function takeWhitelistVideo() {
  if (!pool.ready || pool.videos.length === 0) return null;
  const video = pool.videos[pool.taken % pool.videos.length];
  pool.taken++;
  return video;
}

if (typeof window !== 'undefined') {
  // Runtime API: inspect/reload the pool without a page reload.
  window.__ytafWhitelistPool = {
    size: () => pool.videos.length,
    ready: () => pool.ready,
    reload: () => {
      pool.ready = false;
      pool.loading = false;
      pool.videos = [];
      pool.taken = 0;
      loadWhitelistVideos();
    }
  };
}
