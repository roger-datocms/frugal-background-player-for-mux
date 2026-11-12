import type { Component, Snippet } from 'svelte';
import type { HTMLAttributes } from 'svelte/elements';
import type { BackgroundPlayerElement } from '../element.js';
import type { DebugDetail, ErrorDetail, BackgroundPlayerProps, StateChangeDetail } from '../props.js';

export type { MaxResolution, BackgroundPlayerProps, StateChangeDetail, ErrorDetail, DebugDetail } from '../props.js';
export type { BackgroundPlayerElement } from '../element.js';
export type { PlayerState } from '../controller.js';

export type SvelteBackgroundPlayerProps = BackgroundPlayerProps &
  Omit<HTMLAttributes<HTMLElement>, 'onerror' | 'children'> & {
    /** Placeholder shown until the poster loads, or content laid over the video. */
    children?: Snippet;
    /** Called with the current state once mounted, then on every change. */
    onstatechange?: (detail: StateChangeDetail) => void;
    onerror?: (detail: ErrorDetail) => void;
    /** With `debug` on: every fallback and failure, for your own error reporting. */
    ondebug?: (detail: DebugDetail) => void;
    /** The element, through `bind:element`. */
    element?: BackgroundPlayerElement | null;
  };

/** `<background-player>` as a Svelte 5 component. */
export declare const SvelteBackgroundPlayer: Component<SvelteBackgroundPlayerProps, {}, 'element'>;
