import '../main.js';
import responses from '../../.generated/bud-responses.js';
import { budResponses } from './bud-spectrum.js';
import packed, { light } from '../../.generated/zero-piano.js';
import { lightRows } from './zero-light.js';
import { pianoRows } from './zero-piano.js';
import stylesheet from './view.css?url';
import { presentColony } from './view.js';

const host = document.querySelector('spec-z-app');
const state = __COLONY__;
state.responses = budResponses(state.primes, responses);
state.light = lightRows(state.primes, light);
const focusPrime = Number(host.dataset.prime) || undefined;
presentColony(host, state, { stylesheet, focusPrime, zeroSpectrum: pianoRows(state.primes, packed) });
