import { registerEngine } from './engines/index.js';
import { createMicroEngine, isMicroSupported } from './engines/micro/index.js';

// Importing this module makes `engine="micro"` available. The engine becomes part of the page's bundle. Import it
// together with the element; with script tags, load this one first.
registerEngine('micro', () => (isMicroSupported() ? createMicroEngine : 'this browser has no Media Source Extensions with H.264'));
