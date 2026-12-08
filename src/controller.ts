import { requestPreloadSlot } from './coordinator.js';
import {
  createEngine,
  chooseEngine,
  fallbackPlan,
  MAX_DPR,
  type Engine,
  type EngineEvents,
  type EngineName,
  type EngineOptions,
  type EngineStats,
} from './engines/index.js';
import { posterUrl } from './mux.js';
import { readOptions, SOURCE_ATTRIBUTES, type Options } from './options.js';
import { STYLES } from './styles.js';
import { isHiddenByCss, watchCssVisibility } from './visibility.js';

/**
 * What the element is doing:
 * - `idle`: no player exists (far from the viewport, hidden by CSS, or no source)
 * - `static`: the visitor prefers reduced motion or saving data and the page opted in, so only the poster shows
 * - `loading`: a player exists and is fetching its first frame, or is about to play
 * - `paused`: the first frame is ready; waiting to be visible, or paused by the page
 * - `playing`
 * - `blocked`: the browser refused autoplay (for example iOS Low Power Mode); a play button shows, and a tap anywhere
 *   retries
 * - `ended`: a video with `no-loop` reached its end
 * - `error`: every engine failed, the browser's own players included; see the `error` event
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
const ENGINE_ATTRIBUTES = ['buffer', 'max-loop-memory', 'no-loop', 'preload', 'include-audio'];
/**
 * Test hook, set by test suites before the page loads: `globalThis.BACKGROUND_PLAYER_TEST = { engine }` forces that
 * engine on every element, so a suite can run against the browser's own HLS player too.
 */
const testEngine = (): EngineName | undefined => (globalThis as { BACKGROUND_PLAYER_TEST?: { engine?: EngineName } }).BACKGROUND_PLAYER_TEST?.engine;
/** Visibility is re-evaluated at each of these shares, so any `play-threshold` is noticed within 5%. */
const VISIBILITY_STEPS = Array.from({ length: 21 }, (_, index) => index / 20);
/** After a failure, the element tries again by itself after these delays, then waits for the page or the visitor. */
const FAILURE_RETRY_DELAYS_MS = [5000, 30_000];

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
  const errorBox = document.createElement('div');
  const playButton = document.createElement('button');

  let options: Options = readOptions(() => null);
  let isConnected = false;
  let currentState: PlayerState = 'idle';

  // Viewport facts, from the observers.
  let hasObserved = false;
  let isNear = false;
  let isWithinUnloadZone = true;
  // The same two zones measured against this document's own viewport. Only used inside a scrolling frame.
  let isNearInFrame = false;
  let isWithinFrameUnloadZone = false;
  let isVisible = false;
  let stopWatchingCss: (() => void) | null = null;
  /** Whether CSS showed the element when update() last ran: the watcher compares against it. */
  let wasShown = true;

  // The player, while one exists.
  let video: HTMLVideoElement | null = null;
  let engine: Engine | null = null;
  let mountToken = 0;
  let releasePreloadSlot: (() => void) | null = null;
  let hasFirstFrame = false;
  let isPlayingNow = false;
  let isBlocked = false;
  let wantedPlay = false;

  // Failure handling. A failed engine hands over to the next one in `plan`: the browser's own players.
  let plan: EngineName[] = [];
  let planStep = 0;
  let failureReasons: string[] = [];
  let hasFailed = false;
  let failures = 0;
  let failureRetryTimer: ReturnType<typeof setTimeout> | undefined;

  let detectedRatio: { width: number; height: number } | null = null;
  /** Element width the current poster was requested for. */
  let posterWidth = 0;
  let observers: { disconnect: () => void }[] = [];
  let resizeFrame = 0;
  let pendingRefresh: Set<string> | null = null;

  const reducedMotionQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const connection = (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection ?? null;

  const log = (...args: unknown[]): void => {
    if (options.isDebug) console.debug(`[frugal-background-player #${id}]`, ...args);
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
    poster.draggable = false;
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
    errorBox.setAttribute('part', 'error');
    errorBox.setAttribute('role', 'status');
    errorBox.hidden = true;
    playButton.type = 'button';
    playButton.setAttribute('part', 'play');
    playButton.setAttribute('aria-label', 'Play video');
    playButton.hidden = true;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const triangle = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    triangle.setAttribute('d', 'M8 5.5v13l10.5-6.5z');
    icon.append(triangle);
    playButton.append(icon);
    // Taps anywhere already retry (retryAfterGesture); the button shows visitors there is a video to start.
    shadow.append(document.createElement('slot'), sizer, poster, errorBox, playButton);
  };

  /** True unless the visitor asked for less motion or less data and the page didn't overrule it. */
  const isMotionAllowed = (): boolean =>
    !(options.shouldRespectReducedMotion && reducedMotionQuery?.matches) && !(options.shouldRespectSaveData && connection?.saveData);

  /** Reserves the element's height from its aspect ratio, but only when the page's CSS gives it none. */
  const updateSizer = (): void => {
    const ratio = options.aspectRatio ?? detectedRatio;
    sizer.hidden = true;
    if (!ratio?.width || !ratio.height || host.clientHeight > 0) return;
    sizer.style.aspectRatio = `${ratio.width} / ${ratio.height}`;
    sizer.hidden = false;
  };

  const updatePoster = (): void => {
    posterWidth = host.clientWidth || 640;
    const url =
      options.isPosterHidden || !options.source
        ? null
        : (options.poster ?? posterUrl(options.source, posterWidth, Math.min(globalThis.devicePixelRatio || 1, MAX_DPR)));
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
    if (wantedPlay) return 'loading';
    // With preload="none" nothing loads until playback is wanted, so the player just waits.
    return hasFirstFrame || options.preload === 'none' ? 'paused' : 'loading';
  };

  const syncState = (): void => {
    // A disconnected element has no player, whatever the other flags say.
    const next = isConnected ? computeState() : 'idle';
    if (next === currentState) return;
    const previous = currentState;
    currentState = next;
    try {
      ALL_STATES.forEach((state) => internals?.states.delete(state));
      internals?.states.add(next);
    } catch {
      // Browsers with the older `--state` syntax reject plain names; the property and event still work.
    }
    playButton.hidden = next !== 'blocked';
    log(`${previous} → ${next}`);
    host.dispatchEvent(new CustomEvent('statechange', { detail: { state: next, previous } }));
  };

  /** Pixels between the element and the viewport, 0 when it overlaps. */
  const distanceFromViewport = (): number => {
    const rect = host.getBoundingClientRect();
    return Math.max(0, rect.top - globalThis.innerHeight, -rect.bottom, rect.left - globalThis.innerWidth, -rect.right);
  };

  const retryAfterGesture = (): void => {
    stopWaitingForGesture();
    isBlocked = false;
    update();
  };

  /** Events that count as a user gesture for autoplay; WebKit grants it on release, not on touch start. */
  const GESTURES = ['pointerup', 'touchend', 'click', 'keydown'] as const;

  const stopWaitingForGesture = (): void => {
    GESTURES.forEach((type) => document.removeEventListener(type, retryAfterGesture, true));
  };

  const tryPlay = async (target: HTMLVideoElement): Promise<void> => {
    try {
      await target.play();
    } catch (error) {
      // AbortError means a pause arrived first, which is expected when scrolling quickly.
      if (target !== video || (error as DOMException).name !== 'NotAllowedError') return;
      isBlocked = true;
      log('autoplay refused; waiting for a tap or key press');
      GESTURES.forEach((type) => document.addEventListener(type, retryAfterGesture, { capture: true, passive: true }));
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
      failures = 0;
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

  /** Starts again from the element's own engine, with no failure on record. */
  const resetEngines = (): void => {
    clearTimeout(failureRetryTimer);
    hasFailed = false;
    plan = [];
    planStep = 0;
    failureReasons = [];
    errorBox.hidden = true;
  };

  /** After every engine failed: forgets it, so the next update() starts again from the element's own engine. */
  const clearFailure = (): void => {
    if (hasFailed) resetEngines();
  };

  /** With `debug`: shows what happened on the element and fires `debug`, for the page's own error reporting. */
  const report = (type: 'fallback' | 'failure', reason: string, engineName: EngineName, nextEngine: EngineName | null): void => {
    log(type === 'fallback' ? `${engineName} failed, falling back to ${nextEngine}:` : 'every engine failed:', reason);
    if (!options.isDebug) return;
    host.dispatchEvent(new CustomEvent('debug', { detail: { type, reason, engine: engineName, nextEngine } }));
  };

  /** One engine failed: the next in the plan takes over, or the element shows its poster and the error. */
  const handleEngineFailure = (reason: string): void => {
    const engineName = plan[planStep]!;
    failureReasons.push(reason);
    const nextEngine = plan[planStep + 1] ?? null;
    report(nextEngine ? 'fallback' : 'failure', reason, engineName, nextEngine);
    unmount();
    if (nextEngine) {
      planStep += 1;
      // A fallback plays, so visitors see the video; with `debug`, testers also see why.
      errorBox.textContent = `Background video: ${reason}. Playing with ${nextEngine} instead.`;
      errorBox.hidden = !options.isDebug || options.isErrorMessageHidden;
      update();
      return;
    }
    fail(failureReasons.join('; '));
  };

  const fail = (reason: string): void => {
    hasFailed = true;
    // Only the poster shows: say so on the element, so nobody mistakes it for a still image. Pages can restyle it
    // with ::part(error), or turn it off with `hide-error-message`.
    errorBox.textContent = `Background video error: ${reason}`;
    errorBox.hidden = options.isErrorMessageHidden;
    host.dispatchEvent(new CustomEvent('error', { detail: { reason } }));
    const retryDelay = FAILURE_RETRY_DELAYS_MS[failures];
    failures += 1;
    if (retryDelay !== undefined) {
      failureRetryTimer = setTimeout(() => {
        clearFailure();
        update();
      }, retryDelay);
    }
    syncState();
  };

  const mount = (): void => {
    const source = options.source;
    if (!source) return;
    const token = ++mountToken;
    const element = createVideo();
    video = element;
    shadow.append(element);
    // The element's own engine is chosen before anything plays. If it fails, only the browser's own players follow.
    if (plan.length === 0) plan = fallbackPlan(chooseEngine(testEngine() ?? null, element), element, source);
    const name = plan[planStep]!;
    log('mounting with the', name, 'engine');

    const engineOptions: EngineOptions = {
      source,
      video: element,
      box: () => ({ width: host.clientWidth, height: host.clientHeight }),
      bufferSeconds: options.bufferSeconds,
      maxTier: options.maxTier,
      isUrgent: () => isVisible || (options.isPriority && !hasObserved),
      maxLoopMegabytes: options.maxLoopMegabytes,
      isLooping: options.isLooping,
      isAudioIncluded: options.isAudioIncluded,
    };
    const events: EngineEvents = {
      log,
      onPreloaded: () => {
        if (token !== mountToken) return;
        releasePreloadSlot?.();
        releasePreloadSlot = null;
      },
      onFatal: (reason) => {
        if (token === mountToken) handleEngineFailure(reason);
      },
    };

    const result = createEngine(name, engineOptions, events);
    if (!('engine' in result)) {
      handleEngineFailure(`${name} can't play here: ${result.reason}`);
      return;
    }
    const created = result.engine;
    engine = created;
    if (options.preload === 'segment') {
      // Off-screen players take turns preloading. A visible one skips the queue in update().
      releasePreloadSlot = requestPreloadSlot(distanceFromViewport, () => {
        if (token !== mountToken) return;
        // Hidden while it waited for its turn: give the turn away. It loads once shown and wanted.
        if (isHiddenByCss(host)) {
          releasePreloadSlot?.();
          releasePreloadSlot = null;
          return;
        }
        created.preload();
      });
    }
    update();
  };

  /**
   * True when this document sits in a frame that scrolls its own content. A browser clips the margins of an
   * ordinary observer to the frame, so there they never reach past the frame's edge.
   */
  const isScrollingFrame = (): boolean => {
    if (globalThis.self === globalThis.top) return false;
    const scroller = host.ownerDocument.scrollingElement;
    return scroller !== null && (scroller.scrollHeight > scroller.clientHeight + 1 || scroller.scrollWidth > scroller.clientWidth + 1);
  };

  /** False under `display: none`, where a player would download a segment nobody sees. */
  const isRendered = (): boolean => host.getClientRects().length > 0;

  /** Brings the player in line with the current facts. Safe to call at any time. */
  const update = (): void => {
    if (!isConnected) return;
    const canMount = options.source !== null && isMotionAllowed() && !hasFailed;
    const isFramed = isScrollingFrame();
    const isNearby = isNear || (isFramed && isNearInFrame);
    const isKept = isWithinUnloadZone || (isFramed && isWithinFrameUnloadZone);
    // IntersectionObserver counts a parent's `opacity: 0` and `visibility: hidden` as on screen, and no event tells when they
    // change, so near the viewport the CSS is watched too. Hidden players neither load nor play, but stay loaded.
    const isWatched = isNearby || isVisible;
    if (isWatched && !stopWatchingCss) {
      stopWatchingCss = watchCssVisibility(() => {
        if (isHiddenByCss(host) === wasShown) update();
      });
    } else if (!isWatched && stopWatchingCss) {
      stopWatchingCss();
      stopWatchingCss = null;
    }
    const isShown = !isHiddenByCss(host);
    wasShown = isShown;
    if (video && (!canMount || !isKept)) {
      log('unmounting');
      unmount();
    } else if (!video && canMount && isKept && isShown && (isNearby || (options.isPriority && !hasObserved && isRendered()))) {
      mount();
    }

    if (video && engine) {
      const shouldPlay =
        isVisible && isShown && document.visibilityState === 'visible' && !options.isPausedByUser && !(video.ended && !options.isLooping);
      if (shouldPlay && !wantedPlay) isBlocked = false;
      wantedPlay = shouldPlay;
      engine.setPlaying(shouldPlay);
      if (shouldPlay) {
        releasePreloadSlot?.();
        releasePreloadSlot = null;
        if (video.paused && !isBlocked) void tryPlay(video);
      } else {
        // Nothing wants to play any more, so there is nothing left to unblock.
        isBlocked = false;
        stopWaitingForGesture();
        if (!video.paused) video.pause();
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
      resizeFrame = requestAnimationFrame(() => {
        updateSizer();
        // A poster fetched for a much narrower layout (portrait phone, late layout) would look soft now.
        if (host.clientWidth > posterWidth * 1.5) updatePoster();
        engine?.resize();
      });
    });
    resizeObserver.observe(host);
    observers = [
      watch({ rootMargin: options.mountMargin }, (entry) => {
        // Coming back near is a fresh chance after a failure.
        if (entry.isIntersecting && !isNear) clearFailure();
        hasObserved = true;
        isNear = entry.isIntersecting;
      }),
      watch({ threshold: VISIBILITY_STEPS }, (entry) => {
        isVisible = visibleShare(entry) >= options.playThreshold;
      }),
      resizeObserver,
    ];
    const { unloadMargin } = options;
    // Without an unload margin, a player stays for as long as its element does.
    isWithinUnloadZone = true;
    isWithinFrameUnloadZone = false;
    if (unloadMargin !== null) {
      observers.push(
        watch({ rootMargin: unloadMargin }, (entry) => {
          isWithinUnloadZone = entry.isIntersecting;
        }),
      );
    }
    if (globalThis.self === globalThis.top) return;
    try {
      // With the document as root, the margins grow the frame's own viewport. Old browsers reject that root.
      const root = host.ownerDocument;
      observers.push(
        watch({ root, rootMargin: options.mountMargin }, (entry) => {
          if (entry.isIntersecting && !isNearInFrame) clearFailure();
          isNearInFrame = entry.isIntersecting;
        }),
      );
      if (unloadMargin !== null) {
        observers.push(
          watch({ root, rootMargin: unloadMargin }, (entry) => {
            isWithinFrameUnloadZone = entry.isIntersecting;
          }),
        );
      }
    } catch {
      // Without these observers, the player mounts and unloads at the frame's edge.
    }
  };

  const onOnline = (): void => {
    if (!hasFailed) return;
    clearFailure();
    update();
  };

  /** A page restored from the back/forward cache can hold a dead media pipeline: start the player afresh. */
  const onPageShow = (event: PageTransitionEvent): void => {
    if (!event.persisted) return;
    resetEngines();
    unmount();
    update();
  };

  /** Applies a batch of attribute changes once, however many a framework sets in one go. */
  const refresh = (): void => {
    const changed = pendingRefresh ?? new Set<string>();
    pendingRefresh = null;
    if (!isConnected) return;
    options = readOptions((name) => host.getAttribute(name));
    const has = (names: readonly string[]): boolean => names.some((name) => changed.has(name));
    if (has(SOURCE_ATTRIBUTES) || has(ENGINE_ATTRIBUTES)) {
      resetEngines();
      failures = 0;
      detectedRatio = null;
    }
    if (has(SOURCE_ATTRIBUTES) || has(ENGINE_ATTRIBUTES)) unmount();
    if (has(OBSERVER_ATTRIBUTES)) observe();
    if (options.isErrorMessageHidden) errorBox.hidden = true;
    else if (hasFailed) errorBox.hidden = false;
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
      // Attributes may have changed while detached, so start from a clean slate.
      resetEngines();
      failures = 0;
      detectedRatio = null;
      hasObserved = false;
      isNear = false;
      isWithinUnloadZone = true;
      isNearInFrame = false;
      isWithinFrameUnloadZone = false;
      isVisible = false;
      updatePoster();
      updateSizer();
      observe();
      document.addEventListener('visibilitychange', update);
      globalThis.addEventListener('online', onOnline);
      globalThis.addEventListener('pageshow', onPageShow);
      reducedMotionQuery?.addEventListener('change', update);
      connection?.addEventListener('change', update);
      update();
    },
    disconnect: () => {
      if (!isConnected) return;
      unmount();
      isConnected = false;
      stopWatchingCss?.();
      stopWatchingCss = null;
      observers.forEach((observer) => observer.disconnect());
      observers = [];
      cancelAnimationFrame(resizeFrame);
      document.removeEventListener('visibilitychange', update);
      globalThis.removeEventListener('online', onOnline);
      globalThis.removeEventListener('pageshow', onPageShow);
      reducedMotionQuery?.removeEventListener('change', update);
      connection?.removeEventListener('change', update);
      resetEngines();
      syncState();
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
