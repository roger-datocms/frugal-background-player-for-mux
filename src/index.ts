import { defineSmarterBackgroundVideo } from './element.js';

export { DEFAULT_TAG_NAME, defineSmarterBackgroundVideo, type SmarterBackgroundVideoElement } from './element.js';
export type { PlayerState } from './controller.js';
export type { EngineStats } from './engine.js';

// Importing this module registers <smarter-background-video>. Import `./element` instead to choose the tag name.
defineSmarterBackgroundVideo();
