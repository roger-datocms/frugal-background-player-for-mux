import { defineComponent, h, onBeforeUnmount, onMounted, shallowRef, type PropType } from 'vue';
import { DEFAULT_TAG_NAME, defineBackgroundPlayer, type BackgroundPlayerElement } from './element.js';
import { toAttributes, type DebugDetail, type ErrorDetail, type MaxResolution, type StateChangeDetail } from './props.js';

export type { MaxResolution, BackgroundPlayerProps, StateChangeDetail, ErrorDetail, DebugDetail } from './props.js';
export type { BackgroundPlayerElement } from './element.js';
export type { PlayerState } from './controller.js';

defineBackgroundPlayer();

const stringOrNumber = [String, Number] as PropType<string | number>;

/**
 * `<background-player>` as a Vue component. Needs no `isCustomElement` setting. Emits `state-change` (with
 * the current state once mounted, then on every change) and `error`. A template ref exposes `element`.
 */
export const VueBackgroundPlayer = defineComponent({
  name: 'VueBackgroundPlayer',
  props: {
    playbackId: String,
    src: String,
    priority: Boolean,
    clipStart: Number,
    clipEnd: Number,
    maxResolution: String as PropType<MaxResolution>,
    buffer: Number,
    preload: String as PropType<'segment' | 'none'>,
    mountMargin: stringOrNumber,
    unloadMargin: stringOrNumber,
    playThreshold: Number,
    aspectRatio: String,
    poster: String,
    noPoster: Boolean,
    paused: Boolean,
    noLoop: Boolean,
    includeAudio: Boolean,
    reducedMotion: String as PropType<'poster' | 'play'>,
    saveData: String as PropType<'poster' | 'play'>,
    maxLoopMemory: Number,
    customDomain: String,
    debug: Boolean,
    engine: String as PropType<'micro' | 'hls.js' | 'native'>,
  },
  emits: {
    stateChange: (_detail: StateChangeDetail) => true,
    error: (_detail: ErrorDetail) => true,
    debug: (_detail: DebugDetail) => true,
  },
  setup(props, { emit, slots, expose }) {
    const element = shallowRef<BackgroundPlayerElement | null>(null);
    expose({ element });

    const handleStateChange = (event: Event): void => emit('stateChange', (event as CustomEvent<StateChangeDetail>).detail);
    const handleError = (event: Event): void => emit('error', (event as CustomEvent<ErrorDetail>).detail);
    const handleDebug = (event: Event): void => emit('debug', (event as CustomEvent<DebugDetail>).detail);

    onMounted(() => {
      const target = element.value;
      if (!target) return;
      // After server rendering, the element can change state before hydration attaches listeners.
      emit('stateChange', { state: target.state, previous: null });
      target.addEventListener('statechange', handleStateChange);
      target.addEventListener('error', handleError);
      target.addEventListener('debug', handleDebug);
    });

    onBeforeUnmount(() => {
      element.value?.removeEventListener('statechange', handleStateChange);
      element.value?.removeEventListener('error', handleError);
      element.value?.removeEventListener('debug', handleDebug);
    });

    return () => h(DEFAULT_TAG_NAME, { ...toAttributes({ ...props }), ref: element }, slots.default?.());
  },
});
