// The persistent document owns the logo and footer. A presentation owns its
// entire subtree. Use the supplied signal to cancel work outside that subtree.
export class PresentationHost extends HTMLElement {
  #lifetime;
  #mounted = new WeakSet();

  disconnectedCallback() {
    this.clear();
  }

  clear() {
    const previous = this.#lifetime;
    this.#lifetime = undefined;
    previous?.abort();
    if (!this.#lifetime) this.replaceChildren();
  }

  present(createView, stylesheet) {
    if (!this.isConnected) throw new Error('Connect the presentation host before mounting');
    this.clear();
    if (this.#lifetime || !this.isConnected) return;
    const lifetime = new AbortController();
    this.#lifetime = lifetime;
    const doc = this.ownerDocument;
    const surface = doc.createElement('div');
    const root = surface.attachShadow({ mode: 'open' });
    try {
      const view = createView(lifetime.signal);
      if (lifetime.signal.aborted) return;
      if (!(view instanceof doc.defaultView.HTMLElement) || view.parentNode || this.#mounted.has(view))
        throw new TypeError('A presentation needs a fresh element');
      this.#mounted.add(view);
      if (stylesheet) {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = stylesheet;
        root.append(link);
      }
      root.append(view);
      this.append(surface);
    } catch (error) {
      if (this.#lifetime === lifetime) this.clear();
      throw error;
    }
  }
}
