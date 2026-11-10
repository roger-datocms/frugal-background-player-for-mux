import { requestPreloadSlot } from './coordinator.js';
import {
  canPlayNativeHls,
  createHlsEngine,
  createNativeEngine,
  loadHls,
  MAX_DPR,
  type Engine,
  type EngineEvents,
  type EngineOptions,
  type EngineStats,
} from './engine.js';
import { posterUrl } from './mux.js';
import { readOptions, SOURCE_ATTRIBUTES, type Options } from './options.js';
import { STYLES } from './styles.js';

/**
 * What the element is doing:
 * - `idle`: no player exists (far from the viewport, or no source)
 * - `static`: the visitor prefers reduced motion or saving data, so only the poster shows
 * - `loading`: a player exists and is fetching its first frame, or is about to play
 * - `paused`: the first frame is ready; waiting to be visible, or paused by the page
 * - `playing`
 * - `blocked`: the browser refused autoplay (for example iOS Low Power Mode); a tap anywhere retries
 * - `ended`: a video with `no-loop` reached its end
 * - `error`: playback failed; see the `error` event
 */
export type PlayerState = 'idle' | 'static' | 'loading' | 'paused' | 'playing' | 'blocked' | 'ended' | 'error';

export type Controller = {
  connect: () => void;
  disconnect: () => void;
  attributeChanged: (name: string) => void;
  state: () => PlayerState;
  video: () => HTMLVideoElement | null;
  stats: () => EngineStats | null;
};

const ALL_STATES: readonly PlayerState[] = ['idle', 'static', 'loading', 'paused', 'playing', 'blocked', 'ended', 'error'];
/** Attributes that rebuild the viewport observers. */
const OBSERVER_ATTRIBUTES = ['mount-margin', 'unload-margin', 'play-threshold'];
/** Attributes baked into a running player; changing one restarts it. */
const ENGINE_ATTRIBUTES = ['buffer', 'max-loop-memory', 'no-loop', 'preload'];
/** Visibility is re-evaluated at each of these shares, so any `play-threshold` is noticed within 5%. */
const VISIBILITY_STEPS = Array.from({ length: 21 }, (_, index) => index / 20);

let nextId = 1;

/**
 * Runs one background video: decides when a player exists, when it preloads, when it plays, and which poster shows.
 *
 * @param host - The custom element
 * @param internals - The element's internals, for CSS custom states (`:state(playing)`), when supported
 */
export const createController = (host: HTMLElement, internals: ElementInternals | null): Controller => {
  const id = nextId++;
  const shadow = host.attachShadow({ mode: 'open' });
  const sizer = document.createElement('div');
  const poster = document.createElement('img');

  let options: Options = readOptions(() => null);
  let isConnected = false;
  let currentState: PlayerState = 'idle';

  // Viewport facts, from the observers.
  let hasObserved = false;
  let isNear = false;
  let isWithinUnloadZone = true;
  let isVisible = false;

  // The player, while one exists.
  let video: HTMLVideoElement | null = null;
  let engine: Engine | null = null;
  let mountToken = 0;
  let releasePreloadSlot: (() => void) | null = null;
  let hasFirstFrame = false;
  let isPlayingNow = false;
  let isBlocked = false;
  let wantedPlay = false;

  // Failure handling.
  let hasFailed = false;
  let isNativeForced = false;

  let detectedRatio: { width: number; height: number } | null = null;
  let observers: { disconnect: () => void }[] = [];
  let resizeFrame = 0;
  let pendingRefresh: Set<string> | null = null;

  const reducedMotionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection ?? null;

  const log = (...args: unknown[]): void => {
    if (options.isDebug) console.debug(`[smarter-background-video #${id}]`, ...args);
  };

  /** Builds the shadow tree with DOM calls, so pages with a Trusted Types policy need no exemption. */
  const render = (): void => {
    const sheet = 'adoptedStyleSheets' in shadow && typeof CSSStyleSheet !== 'undefined' && 'replaceSync' in CSSStyleSheet.prototype ? new CSSStyleSheet() : null;
    if (sheet) {
      sheet.replaceSync(STYLES);
      shadow.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement('style');
      style.textContent = STYLES;
      shadow.append(style);
    }
    sizer.className = 'sizer';
    sizer.hidden = true;
    poster.alt = '';
    poster.decoding = 'async';
    poster.hidden = true;
    poster.setAttribute('part', 'poster');
    poster.addEventListener('load', () => {
      detectedRatio ??= { width: poster.naturalWidth, height: poster.naturalHeight };
      updateSizer();
    });
    poster.addEventListener('error', () => {
      poster.hidden = true;
    });
    shadow.append(document.createElement('slot'), sizer, poster);
  };

  /** True unless the visitor asked for less motion or less data and the page didn't overrule it. */
  const isMotionAllowed = (): boolean =>
    (options.reducedMotion === 'play' || !reducedMotionQuery?.matches) && (options.saveData === 'play' || !connection?.saveData);

  /** Reserves the element's height from its aspect ratio, but only when the page's CSS gives it none. */
  const updateSizer = (): void => {
    const ratio = options.aspectRatio ?? detectedRatio;
    sizer.hidden = true;
    if (!ratio?.width || !ratio.height || host.clientHeight > 0) return;
    sizer.style.aspectRatio = `${ratio.width} / ${ratio.height}`;
    sizer.hidden = false;
  };

  const updatePoster = (): void => {
    const url =
      options.poster === 'none' || !options.source
        ? null
        : (options.poster ?? posterUrl(options.source, host.clientWidth || 640, Math.min(globalThis.devicePixelRatio || 1, MAX_DPR)));
    if (!url) {
      poster.hidden = true;
      poster.removeAttribute('src');
      return;
    }
    poster.loading = options.isPriority ? 'eager' : 'lazy';
    poster.setAttribute('fetchpriority', options.isPriority ? 'high' : 'auto');
    poster.hidden = false;
    if (poster.getAttribute('src') !== url) poster.src = url;
  };

  const computeState = (): PlayerState => {
    if (hasFailed) return 'error';
    if (!options.source) return 'idle';
    if (!isMotionAllowed()) return 'static';
    if (!video) return 'idle';
    if (isBlocked) return 'blocked';
    if (video.ended && !options.isLooping) return 'ended';
    if (isPlayingNow) return 'playing';
    return hasFirstFrame && !wantedPlay ? 'paused' : 'loading';
  };

  const syncState = (): void => {
    const next = computeState();
    if (next === currentState) return;
    const previous = currentState;
    currentState = next;
    try {
      ALL_STATES.forEach((state) => internals?.states.delete(state));
      internals?.states.add(next);
    } catch {
      // Browsers with the older `--state` syntax reject plain names; the property and event still work.
    }
    log(`${previous} → ${next}`);
    host.dispatchEvent(new CustomEvent('statechange', { detail: { state: next, previous } }));
  };

  /** Pixels between the element and the viewport, 0 when it overlaps. */
  const distanceFromViewport = (): number => {
    const rect = host.getBoundingClientRect();
    return Math.max(0, rect.top - globalThis.innerHeight, -rect.bottom, rect.left - globalThis.innerWidth, -rect.right);
  };

  const retryAfterGesture = (): void => {
    isBlocked = false;
    update();
  };

  const stopWaitingForGesture = (): void => {
    document.removeEventListener('pointerdown', retryAfterGesture, true);
    document.removeEventListener('keydown', retryAfterGesture, true);
  };

  const tryPlay = async (target: HTMLVideoElement): Promise<void> => {
    try {
      await target.play();
    } catch (error) {
      // AbortError means a pause arrived first, which is expected when scrolling quickly.
      if (target !== video || (error as DOMException).name !== 'NotAllowedError') return;
      isBlocked = true;
      log('autoplay refused; waiting for a tap or key press');
      document.addEventListener('pointerdown', retryAfterGesture, { capture: true, once: true, passive: true });
      document.addEventListener('keydown', retryAfterGesture, { capture: true, once: true, passive: true });
      syncState();
    }
  };

  const createVideo = (): HTMLVideoElement => {
    const element = document.createElement('video');
    // Both the properties and the attributes: iOS reads the attributes when it decides whether autoplay is allowed.
    element.muted = true;
    element.defaultMuted = true;
    element.setAttribute('muted', '');
    element.playsInline = true;
    element.setAttribute('playsinline', '');
    element.loop = options.isLooping;
    element.preload = 'auto';
    element.controls = false;
    element.tabIndex = -1;
    element.disablePictureInPicture = true;
    // Required for ManagedMediaSource on iOS, which otherwise waits for an AirPlay alternative.
    element.disableRemotePlayback = true;
    element.setAttribute('aria-hidden', 'true');
    element.setAttribute('part', 'video');
    const isCurrent = (): boolean => element === video;
    // WebKit knows the video's size only at `loadeddata` (or `resize`), not yet at `loadedmetadata`.
    ['loadedmetadata', 'loadeddata', 'resize'].forEach((type) =>
      element.addEventListener(type, () => {
        if (!isCurrent() || detectedRatio || !element.videoWidth) return;
        detectedRatio = { width: element.videoWidth, height: element.videoHeight };
        updateSizer();
      }),
    );
    element.addEventListener('loadeddata', () => {
      if (!isCurrent()) return;
      hasFirstFrame = true;
      element.toggleAttribute('data-shown', true);
      syncState();
    });
    element.addEventListener('playing', () => {
      if (!isCurrent()) return;
      isPlayingNow = true;
      hasFirstFrame = true;
      element.toggleAttribute('data-shown', true);
      syncState();
    });
    ['pause', 'ended', 'waiting', 'loadstart', 'loadedmetadata', 'canplay'].forEach((type) =>
      element.addEventListener(type, () => {
        if (!isCurrent()) return;
        if (type === 'pause' || type === 'ended') isPlayingNow = false;
        // Re-evaluate: a play() made before the source was attached is rejected and must be repeated once it is
        // (native HLS attaches it late, and with `preload="metadata"` never reaches `canplay` on its own). And a
        // video without `loop` must stay on its last frame after `ended`.
        update();
      }),
    );
    return element;
  };

  const unmount = (): void => {
    mountToken += 1;
    releasePreloadSlot?.();
    releasePreloadSlot = null;
    stopWaitingForGesture();
    engine?.destroy();
    engine = null;
    video?.remove();
    video = null;
    hasFirstFrame = false;
    isPlayingNow = false;
    isBlocked = false;
    wantedPlay = false;
  };

  const fail = (reason: string): void => {
    log('failed:', reason);
    unmount();
    hasFailed = true;
    host.dispatchEvent(new CustomEvent('error', { detail: { reason } }));
    syncState();
  };

  const mount = async (): Promise<void> => {
    const source = options.source;
    if (!source) return;
    const token = ++mountToken;
    const element = createVideo();
    video = element;
    shadow.append(element);
    log('mounting', isNativeForced ? '(native HLS)' : '');

    const engineOptions: EngineOptions = {
      source,
      video: element,
      box: () => ({ width: host.clientWidth, height: host.clientHeight }),
      bufferSeconds: options.bufferSeconds,
      maxTier: options.maxTier,
      maxLoopMegabytes: options.maxLoopMegabytes,
      isLooping: options.isLooping,
      isNativeForced,
    };
    const events: EngineEvents = {
      log,
      onPreloaded: () => {
        if (token !== mountToken) return;
        releasePreloadSlot?.();
        releasePreloadSlot = null;
      },
      onFatal: (reason, canFallBackToNative) => {
        if (token !== mountToken) return;
        if (canFallBackToNative && !isNativeForced && canPlayNativeHls(element)) {
          log('hls.js failed, falling back to native HLS:', reason);
          isNativeForced = true;
          unmount();
          update();
          return;
        }
        fail(reason);
      },
    };

    const HlsClass = isNativeForced ? null : await loadHls();
    if (token !== mountToken) return;
    let created: Engine | null = null;
    if (HlsClass?.isSupported()) created = createHlsEngine(HlsClass, engineOptions, events);
    else if (canPlayNativeHls(element)) created = createNativeEngine(engineOptions, events);
    if (!created) {
      fail('This browser can play HLS neither through Media Source Extensions nor natively.');
      return;
    }
    engine = created;
    if (options.preload === 'segment') {
      // Off-screen players take turns preloading. A visible one skips the queue in update().
      releasePreloadSlot = requestPreloadSlot(distanceFromViewport, () => {
        if (token === mountToken) created.preload();
      });
    }
    update();
  };

  /** Brings the player in line with the current facts. Safe to call at any time. */
  const update = (): void => {
    if (!isConnected) return;
    const canMount = options.source !== null && isMotionAllowed() && !hasFailed;
    if (video && (!canMount || !isWithinUnloadZone)) {
      log('unmounting');
      unmount();
    } else if (!video && canMount && (isNear || (options.isPriority && !hasObserved))) {
      void mount();
    }

    if (video && engine) {
      const shouldPlay =
        isVisible && document.visibilityState === 'visible' && !options.isPausedByUser && !(video.ended && !options.isLooping);
      if (shouldPlay && !wantedPlay) isBlocked = false;
      wantedPlay = shouldPlay;
      engine.setPlaying(shouldPlay);
      if (shouldPlay) {
        releasePreloadSlot?.();
        releasePreloadSlot = null;
        if (video.paused && !isBlocked) void tryPlay(video);
      } else if (!video.paused) {
        video.pause();
      }
    }
    syncState();
  };

  /** How much of the element shows, or how much of the viewport it fills, whichever is larger. */
  const visibleShare = (entry: IntersectionObserverEntry): number => {
    if (!entry.isIntersecting) return 0;
    const root = entry.rootBounds ?? { width: globalThis.innerWidth, height: globalThis.innerHeight };
    const ofViewport = (entry.intersectionRect.width * entry.intersectionRect.height) / (root.width * root.height || 1);
    // A hero taller than the viewport can never be 50% visible, but it can fill 50% of the viewport.
    return Math.max(entry.intersectionRatio, ofViewport);
  };

  const observe = (): void => {
    observers.forEach((observer) => observer.disconnect());
    const watch = (init: IntersectionObserverInit, onEntry: (entry: IntersectionObserverEntry) => void): IntersectionObserver => {
      const observer = new IntersectionObserver((entries) => {
        const latest = entries[entries.length - 1];
        if (!latest) return;
        onEntry(latest);
        update();
      }, init);
      observer.observe(host);
      return observer;
    };
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => engine?.resize());
    });
    resizeObserver.observe(host);
    observers = [
      watch({ rootMargin: options.mountMargin }, (entry) => {
        // Coming back near is a fresh chance after a failure.
        if (entry.isIntersecting && !isNear) hasFailed = false;
        hasObserved = true;
        isNear = entry.isIntersecting;
      }),
      watch({ rootMargin: options.unloadMargin }, (entry) => {
        isWithinUnloadZone = entry.isIntersecting;
      }),
      watch({ threshold: VISIBILITY_STEPS }, (entry) => {
        isVisible = visibleShare(entry) >= options.playThreshold;
      }),
      resizeObserver,
    ];
  };

  const onOnline = (): void => {
    if (!hasFailed) return;
    hasFailed = false;
    update();
  };

  /** Applies a batch of attribute changes once, however many a framework sets in one go. */
  const refresh = (): void => {
    const changed = pendingRefresh ?? new Set<string>();
    pendingRefresh = null;
    if (!isConnected) return;
    options = readOptions((name) => host.getAttribute(name));
    const has = (names: readonly string[]): boolean => names.some((name) => changed.has(name));
    if (has(SOURCE_ATTRIBUTES)) {
      hasFailed = false;
      isNativeForced = false;
      detectedRatio = null;
    }
    if (has(SOURCE_ATTRIBUTES) || has(ENGINE_ATTRIBUTES)) unmount();
    if (has(OBSERVER_ATTRIBUTES)) observe();
    updatePoster();
    updateSizer();
    update();
  };

  render();

  return {
    connect: () => {
      if (isConnected) return;
      isConnected = true;
      options = readOptions((name) => host.getAttribute(name));
      hasObserved = false;
      isNear = false;
      isWithinUnloadZone = true;
      isVisible = false;
      updatePoster();
      updateSizer();
      observe();
      document.addEventListener('visibilitychange', update);
      globalThis.addEventListener('online', onOnline);
      reducedMotionQuery?.addEventListener('change', update);
      connection?.addEventListener('change', update);
      update();
    },
    disconnect: () => {
      if (!isConnected) return;
      unmount();
      isConnected = false;
      observers.forEach((observer) => observer.disconnect());
      observers = [];
      cancelAnimationFrame(resizeFrame);
      document.removeEventListener('visibilitychange', update);
      globalThis.removeEventListener('online', onOnline);
      reducedMotionQuery?.removeEventListener('change', update);
      connection?.removeEventListener('change', update);
      hasFailed = false;
      currentState = 'idle';
    },
    attributeChanged: (name) => {
      if (!isConnected) return;
      if (!pendingRefresh) {
        pendingRefresh = new Set();
        queueMicrotask(refresh);
      }
      pendingRefresh.add(name);
    },
    state: () => currentState,
    video: () => video,
    stats: () => engine?.stats() ?? null,
  };
};
