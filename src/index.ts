import { defineFrugalBackgroundPlayer } from './element.js';

export { DEFAULT_TAG_NAME, defineFrugalBackgroundPlayer, type FrugalBackgroundPlayerElement } from './element.js';
export type { PlayerState } from './controller.js';
export type { EngineStats } from './engines/types.js';

// Importing this module registers <frugal-background-player>. Import `./element` instead to choose the tag name.
defineFrugalBackgroundPlayer();
