import binaries from '../../.generated/kernels.js';

// Compile once. Each solver owns its memory so concurrent scenes, replays
// and tests cannot write into one another's scratch buffers.
const modules = new Map();
export function createKernel(name, bytes, imports) {
  if (typeof WebAssembly === 'undefined') return null;
  let module = modules.get(name);
  if (module === undefined) {
    const binary = binaries[name];
    if (!binary) throw new Error('Missing WebAssembly kernel ' + name);
    try {
      module = new WebAssembly.Module(Uint8Array.from(atob(binary), c => c.charCodeAt(0)));
    } catch (error) {
      // Restricted WebViews and older engines without SIMD use the JS path.
      if (!(error instanceof WebAssembly.CompileError)) throw error;
      module = null;
    }
    modules.set(name, module);
  }
  if (!module) return null;
  const { exports } = new WebAssembly.Instance(module, imports);
  const { memory, __heap_base } = exports;
  const base = Math.ceil(__heap_base.value / 16) * 16;
  const pages = Math.ceil((base + bytes - memory.buffer.byteLength) / 65536);
  if (pages > 0) memory.grow(pages);
  return { exports, memory, base };
}
