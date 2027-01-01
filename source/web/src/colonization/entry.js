import '../main.js';
import responses from '../../.generated/bud-responses.js';
import { budResponses } from './bud-spectrum.js';
import { light } from '../../.generated/zero-light.js';
import { lightRows } from './zero-light.js';
import stylesheet from './view.css?url';
import FrameWorker from 'colony-frame-worker';
import { presentColony } from './view.js';

const host = document.querySelector('spec-z-app');
const state = __COLONY__;
state.responses = budResponses(state.primes, responses);
state.light = lightRows(state.primes, light);
const focusPrime = Number(host.dataset.prime) || undefined;
presentColony(host, state, { stylesheet, focusPrime, FrameWorker });
