import { useMicroEngine } from './engines/index.js';
import { createMicroEngine, isMicroSupported } from './engines/micro/index.js';

// Importing this module next to the element makes every element on the page play with the micro engine instead of
// hls.js. With script tags, load this one first.
useMicroEngine(() => (isMicroSupported() ? createMicroEngine : 'this browser has no Media Source Extensions with H.264'));
