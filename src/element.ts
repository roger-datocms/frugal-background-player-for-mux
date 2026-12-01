import { createController, type Controller, type PlayerState } from './controller.js';
import type { EngineStats } from './engines/types.js';
import { OBSERVED_ATTRIBUTES } from './options.js';

export const DEFAULT_TAG_NAME = 'frugal-background-player';

/** The public surface of the custom element. */
export interface FrugalBackgroundPlayerElement extends HTMLElement {
  /** What the element is doing right now. Changes fire a `statechange` event. */
  readonly state: PlayerState;
  /** The inner `<video>` while a player exists, else null. */
  readonly video: HTMLVideoElement | null;
  /** Download and buffer figures of the current player, or null when none exists. */
  readonly stats: EngineStats | null;
  /** Resumes automatic playback (removes the `paused` attribute). */
  play(): void;
  /** Holds the video on its current frame until `play()` (sets the `paused` attribute). */
  pause(): void;
}

/**
 * Registers the custom element. Does nothing outside a browser, or when the tag is already defined, so server-side
 * imports and repeated calls are safe.
 *
 * @param tagName - Custom tag name, when the default clashes with something on the page
 */
export const defineFrugalBackgroundPlayer = (tagName: string = DEFAULT_TAG_NAME): void => {
  if (typeof customElements === 'undefined' || typeof HTMLElement === 'undefined' || customElements.get(tagName)) return;

  // The class lives inside the function because `HTMLElement` doesn't exist during server-side rendering.
  class FrugalBackgroundPlayer extends HTMLElement implements FrugalBackgroundPlayerElement {
    static readonly observedAttributes = OBSERVED_ATTRIBUTES;

    readonly #controller: Controller;

    constructor() {
      super();
      let internals: ElementInternals | null = null;
      try {
        internals = this.attachInternals();
      } catch {
        // Older browsers: CSS custom states are unavailable, everything else works.
      }
      this.#controller = createController(this, internals);
    }

    connectedCallback(): void {
      this.#controller.connect();
    }

    disconnectedCallback(): void {
      // Moving an element (frameworks reorder lists this way) disconnects and reconnects it in one task. Tearing
      // down at once would throw the buffered loop away, so wait and see whether it is back.
      queueMicrotask(() => {
        if (!this.isConnected) this.#controller.disconnect();
      });
    }

    attributeChangedCallback(name: string, previous: string | null, next: string | null): void {
      if (previous !== next) this.#controller.attributeChanged(name);
    }

    get state(): PlayerState {
      return this.#controller.state();
    }

    get video(): HTMLVideoElement | null {
      return this.#controller.video();
    }

    get stats(): EngineStats | null {
      return this.#controller.stats();
    }

    play(): void {
      this.removeAttribute('paused');
    }

    pause(): void {
      this.setAttribute('paused', '');
    }
  }

  customElements.define(tagName, FrugalBackgroundPlayer);
};
