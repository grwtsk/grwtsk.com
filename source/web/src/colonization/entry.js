import '../main.js';
import packed from '../../.generated/zero-piano.js';
import { pianoRows } from './zero-piano.js';
import stylesheet from './view.css?url';
import { presentColony } from './view.js';

const host = document.querySelector('spec-z-app');
const state = __COLONY__;
const focusPrime = Number(host.dataset.prime) || undefined;
presentColony(host, state, { stylesheet, focusPrime, zeroSpectrum: pianoRows(state.primes, packed) });
