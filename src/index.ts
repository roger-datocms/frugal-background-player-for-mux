import { defineBackgroundPlayer } from './element.js';

export { DEFAULT_TAG_NAME, defineBackgroundPlayer, type BackgroundPlayerElement } from './element.js';
export type { PlayerState } from './controller.js';
export type { EngineStats } from './engines/types.js';

// Importing this module registers <background-player>. Import `./element` instead to choose the tag name.
defineBackgroundPlayer();
