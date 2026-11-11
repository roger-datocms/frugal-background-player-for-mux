import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, version, type HTMLAttributes, type ReactNode } from 'react';
import { DEFAULT_TAG_NAME, defineSmarterBackgroundVideo, type SmarterBackgroundVideoElement } from './element.js';
import { toAttributes, type ErrorDetail, type SmarterBackgroundVideoProps, type StateChangeDetail } from './props.js';

export type { MaxResolution, SmarterBackgroundVideoProps, StateChangeDetail, ErrorDetail } from './props.js';
export type { SmarterBackgroundVideoElement } from './element.js';
export type { PlayerState } from './controller.js';

export type SmarterBackgroundVideoReactProps = SmarterBackgroundVideoProps &
  Omit<HTMLAttributes<HTMLElement>, 'onError' | 'children'> & {
    /** Placeholder shown until the poster loads, or content laid over the video. */
    children?: ReactNode;
    /** Called with the current state once mounted, then on every change. */
    onStateChange?: (detail: StateChangeDetail) => void;
    onError?: (detail: ErrorDetail) => void;
  };

defineSmarterBackgroundVideo();

/** React 18 writes `className` on a custom element as a `classname` attribute; React 19 writes `class`. */
const isClassNameLiteral = Number.parseInt(version, 10) < 19;

/**
 * `<smarter-background-video>` as a React component. The ref is the element itself, with `play()`, `pause()`,
 * `state`, `video` and `stats`.
 */
export const SmarterBackgroundVideo = forwardRef<SmarterBackgroundVideoElement, SmarterBackgroundVideoReactProps>(
  ({ onStateChange, onError, className, ...props }, ref) => {
    const element = useRef<SmarterBackgroundVideoElement>(null);
    // The listeners below stay attached for the element's lifetime and read the latest callbacks from here.
    const callbacks = useRef({ onStateChange, onError });
    useImperativeHandle(ref, () => element.current as SmarterBackgroundVideoElement, []);

    useEffect(() => {
      callbacks.current = { onStateChange, onError };
    });

    useEffect(() => {
      const target = element.current;
      if (!target) return;
      const handleStateChange = (event: Event): void => callbacks.current.onStateChange?.((event as CustomEvent<StateChangeDetail>).detail);
      const handleError = (event: Event): void => callbacks.current.onError?.((event as CustomEvent<ErrorDetail>).detail);
      // After server rendering, the element can change state before this effect runs.
      callbacks.current.onStateChange?.({ state: target.state, previous: null });
      target.addEventListener('statechange', handleStateChange);
      target.addEventListener('error', handleError);
      return () => {
        target.removeEventListener('statechange', handleStateChange);
        target.removeEventListener('error', handleError);
      };
    }, []);

    return createElement(DEFAULT_TAG_NAME, { ...toAttributes(props), [isClassNameLiteral ? 'class' : 'className']: className, ref: element });
  },
);

SmarterBackgroundVideo.displayName = 'SmarterBackgroundVideo';
