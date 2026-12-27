import { PresentationHost } from './presentation.js';

// Register the empty host. The selected entry owns the presentation.
customElements.define('spec-z-app', PresentationHost);
