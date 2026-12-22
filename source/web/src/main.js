import './paper.css';
import { LocusStage } from './components/locus-stage.js';
import { ScoreTransport } from './components/score-transport.js';
import { LayerControls } from './components/layer-controls.js';
import { ZeroLocusApp } from './components/zero-locus-app.js';

customElements.define('locus-stage', LocusStage);
customElements.define('score-transport', ScoreTransport);
customElements.define('layer-controls', LayerControls);
customElements.define('zero-locus-app', ZeroLocusApp);
