import '../main.js';
import stylesheet from './view.css?url';
import { presentColony } from './view.js';

const host = document.querySelector('spec-z-app');
const state = __COLONY__;
const focusPrime = Number(host.dataset.prime) || undefined;
presentColony(host, state, { stylesheet, focusPrime });
