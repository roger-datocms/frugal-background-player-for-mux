import type { Component, Snippet } from 'svelte';
import type { HTMLAttributes } from 'svelte/elements';
import type { FrugalBackgroundPlayerElement } from '../element.js';
import type { DebugDetail, ErrorDetail, FrugalBackgroundPlayerOptions, StateChangeDetail } from '../props.js';

export type { MaxResolution, FrugalBackgroundPlayerOptions, StateChangeDetail, ErrorDetail, DebugDetail } from '../props.js';
export type { FrugalBackgroundPlayerElement } from '../element.js';
export type { PlayerState } from '../controller.js';

export type FrugalBackgroundPlayerProps = FrugalBackgroundPlayerOptions &
  Omit<HTMLAttributes<HTMLElement>, 'onerror' | 'children'> & {
    /** Placeholder shown until the poster loads, or content laid over the video. */
    children?: Snippet;
    /** Called with the current state once mounted, then on every change. */
    onstatechange?: (detail: StateChangeDetail) => void;
    onerror?: (detail: ErrorDetail) => void;
    /** With `debug` on: every fallback and failure, for your own error reporting. */
    ondebug?: (detail: DebugDetail) => void;
    /** The element, through `bind:element`. */
    element?: FrugalBackgroundPlayerElement | null;
  };

/** `<frugal-background-player>` as a Svelte 5 component. */
export declare const FrugalBackgroundPlayer: Component<FrugalBackgroundPlayerProps, {}, 'element'>;
