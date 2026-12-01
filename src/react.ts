import { createElement, forwardRef, useEffect, useImperativeHandle, useRef, version, type HTMLAttributes, type ReactNode } from 'react';
import { DEFAULT_TAG_NAME, defineFrugalBackgroundPlayer, type FrugalBackgroundPlayerElement } from './element.js';
import { toAttributes, type DebugDetail, type ErrorDetail, type FrugalBackgroundPlayerOptions, type StateChangeDetail } from './props.js';

export type { MaxResolution, FrugalBackgroundPlayerOptions, StateChangeDetail, ErrorDetail, DebugDetail } from './props.js';
export type { FrugalBackgroundPlayerElement } from './element.js';
export type { PlayerState } from './controller.js';

export type FrugalBackgroundPlayerProps = FrugalBackgroundPlayerOptions &
  Omit<HTMLAttributes<HTMLElement>, 'onError' | 'children'> & {
    /** Placeholder shown until the poster loads, or content laid over the video. */
    children?: ReactNode;
    /** Called with the current state once mounted, then on every change. */
    onStateChange?: (detail: StateChangeDetail) => void;
    onError?: (detail: ErrorDetail) => void;
    /** With `debug` on: every fallback and failure, for your own error reporting. */
    onDebug?: (detail: DebugDetail) => void;
  };

defineFrugalBackgroundPlayer();

/** React 18 writes `className` on a custom element as a `classname` attribute; React 19 writes `class`. */
const isClassNameLiteral = Number.parseInt(version, 10) < 19;

/**
 * `<frugal-background-player>` as a React component. The ref is the element itself, with `play()`, `pause()`,
 * `state`, `video` and `stats`.
 */
export const FrugalBackgroundPlayer = forwardRef<FrugalBackgroundPlayerElement, FrugalBackgroundPlayerProps>(
  ({ onStateChange, onError, onDebug, className, ...props }, ref) => {
    const element = useRef<FrugalBackgroundPlayerElement>(null);
    // The listeners below stay attached for the element's lifetime and read the latest callbacks from here.
    const callbacks = useRef({ onStateChange, onError, onDebug });
    useImperativeHandle(ref, () => element.current as FrugalBackgroundPlayerElement, []);

    useEffect(() => {
      callbacks.current = { onStateChange, onError, onDebug };
    });

    useEffect(() => {
      const target = element.current;
      if (!target) return;
      const handleStateChange = (event: Event): void => callbacks.current.onStateChange?.((event as CustomEvent<StateChangeDetail>).detail);
      const handleError = (event: Event): void => callbacks.current.onError?.((event as CustomEvent<ErrorDetail>).detail);
      const handleDebug = (event: Event): void => callbacks.current.onDebug?.((event as CustomEvent<DebugDetail>).detail);
      // After server rendering, the element can change state before this effect runs.
      callbacks.current.onStateChange?.({ state: target.state, previous: null });
      target.addEventListener('statechange', handleStateChange);
      target.addEventListener('error', handleError);
      target.addEventListener('debug', handleDebug);
      return () => {
        target.removeEventListener('statechange', handleStateChange);
        target.removeEventListener('error', handleError);
        target.removeEventListener('debug', handleDebug);
      };
    }, []);

    return createElement(DEFAULT_TAG_NAME, { ...toAttributes(props), [isClassNameLiteral ? 'class' : 'className']: className, ref: element });
  },
);

FrugalBackgroundPlayer.displayName = 'FrugalBackgroundPlayer';
