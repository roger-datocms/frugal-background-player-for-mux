import type { Component, Snippet } from 'svelte';
import type { HTMLAttributes } from 'svelte/elements';
import type { SmarterBackgroundVideoElement } from '../element.js';
import type { ErrorDetail, SmarterBackgroundVideoProps, StateChangeDetail } from '../props.js';

export type { MaxResolution, SmarterBackgroundVideoProps, StateChangeDetail, ErrorDetail } from '../props.js';
export type { SmarterBackgroundVideoElement } from '../element.js';
export type { PlayerState } from '../controller.js';

export type SmarterBackgroundVideoSvelteProps = SmarterBackgroundVideoProps &
  Omit<HTMLAttributes<HTMLElement>, 'onerror' | 'children'> & {
    /** Placeholder shown until the poster loads, or content laid over the video. */
    children?: Snippet;
    /** Called with the current state once mounted, then on every change. */
    onstatechange?: (detail: StateChangeDetail) => void;
    onerror?: (detail: ErrorDetail) => void;
    /** The element, through `bind:element`. */
    element?: SmarterBackgroundVideoElement | null;
  };

/** `<smarter-background-video>` as a Svelte 5 component. */
export declare const SmarterBackgroundVideo: Component<SmarterBackgroundVideoSvelteProps, {}, 'element'>;
