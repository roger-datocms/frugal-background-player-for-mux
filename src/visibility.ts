/**
 * Notices when CSS hides or reveals an element without moving it: `opacity: 0` or `visibility: hidden` on an
 * ancestor, as in a stack of hover previews. IntersectionObserver reports those elements as on screen, and no event
 * fires when the CSS changes. Why: docs/adr/2026-12-08-css-hidden-players-neither-load-nor-play.md
 */

/** How often watchers are called when no event hints at a change. */
const POLL_MS = 500;
/** Events after which a reveal or hide is likely: call watchers on the next frames, not at the next poll. */
const HINTS = ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'pointerover', 'focusin'] as const;

const watchers = new Set<() => void>();
let pollTimer: ReturnType<typeof setInterval> | undefined;
let hintFrame = 0;

/**
 * True when CSS hides one of the element's ancestors (`display`, `opacity: 0`, `visibility`). The element's own
 * opacity and visibility don't count: pages may keep it transparent until it plays (`:state(playing)`). False in
 * browsers without `checkVisibility` (Safari before 17.4), which keep the IntersectionObserver's answer.
 */
export const isHiddenByCss = (element: Element): boolean => {
  // The parent in the composed tree: inside a shadow root, the host.
  const parent = element.parentElement ?? ((element.getRootNode() as ShadowRoot).host as Element | undefined);
  if (!parent || typeof parent.checkVisibility !== 'function') return false;
  // Chrome before 121 knows only the older names; others ignore the names they don't know.
  const options = { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true } as CheckVisibilityOptions;
  return !parent.checkVisibility(options);
};

const callAll = (): void => {
  if (document.visibilityState === 'hidden') return;
  watchers.forEach((watcher) => watcher());
};

/** Two frames later, a fade that just started has a non-zero opacity. */
const onHint = (): void => {
  if (hintFrame) return;
  hintFrame = requestAnimationFrame(() => {
    callAll();
    hintFrame = requestAnimationFrame(() => {
      hintFrame = 0;
      callAll();
    });
  });
};

/**
 * Calls `watcher` whenever CSS may have hidden or revealed something, until the returned function is called. The
 * watcher compares against what it last applied, so a change seen elsewhere first is never missed.
 *
 * @returns Stops watching
 */
export const watchCssVisibility = (watcher: () => void): (() => void) => {
  if (typeof Element.prototype.checkVisibility !== 'function') return () => {};
  watchers.add(watcher);
  if (watchers.size === 1) {
    pollTimer = setInterval(callAll, POLL_MS);
    HINTS.forEach((type) => document.addEventListener(type, onHint, { capture: true, passive: true }));
  }
  return () => {
    if (!watchers.delete(watcher) || watchers.size > 0) return;
    clearInterval(pollTimer);
    cancelAnimationFrame(hintFrame);
    hintFrame = 0;
    HINTS.forEach((type) => document.removeEventListener(type, onHint, true));
  };
};
