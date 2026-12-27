import '../main.js';
import stylesheet from './view.css?url';
import { prefixState } from './field.js';
import { presentColony } from './view.js';

const host = document.querySelector('spec-z-app');
const state = prefixState(new Uint8Array(__SPECTRAL_PREFIX__));
presentColony(host, state, { stylesheet });
