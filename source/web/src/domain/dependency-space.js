/**
 * A finite instance of GRWTSK.DependencySpace. Each edge goes from a
 * generator to a direct prerequisite. The Alexandrov opens are the sets
 * closed under these edges. They are separate from the Zariski opens in zariski.js.
 *
 * @template T
 * @param {ReadonlyMap<T, Iterable<T>>} adjacency Every node, including sinks
 */
export function dependencySpace(adjacency) {
  // Snapshot both directions. Traversals also work for cyclic audio paths.
  const forward = new Map();
  const reverse = new Map();
  for (const key of adjacency.keys()) reverse.set(key, new Set());
  for (const [key, needs] of adjacency) {
    const dependencies = new Set(needs);
    forward.set(key, dependencies);
    for (const need of dependencies) {
      if (!reverse.has(need)) throw new RangeError('Missing prerequisite in dependency space');
      reverse.get(need).add(key);
    }
  }

  /** @param {Iterable<T>} seeds */
  function checked(seeds) {
    const nodes = new Set(seeds);
    for (const key of nodes) {
      if (!forward.has(key)) throw new RangeError('Unknown dependency node');
    }
    return nodes;
  }

  /**
   * A Set iterator also visits new insertions. Repeated seeds and cycles
   * therefore cost no additional expansions.
   * @param {Map<T, Set<T>>} edges
   * @param {Iterable<T>} seeds
   */
  function reach(edges, seeds) {
    const seen = checked(seeds);
    for (const node of seen) {
      for (const next of edges.get(node)) seen.add(next);
    }
    return seen;
  }

  /** @param {Iterable<T>} seeds Least open set containing the seeds. */
  function expand(seeds) {
    return reach(forward, seeds);
  }

  /** @param {Iterable<T>} seeds All consumers reaching at least one seed. */
  function adherence(seeds) {
    return reach(reverse, seeds);
  }

  /** @param {Iterable<T>} available Nodes with every prerequisite available. */
  function ready(available) {
    const result = checked(available);
    const missing = new Set(forward.keys());
    for (const node of result) missing.delete(node);
    for (const node of adherence(missing)) result.delete(node);
    return result;
  }

  /** @param {T} node All points mutually reachable with this one. */
  function component(node) {
    const result = expand([node]);
    const reachesNode = adherence([node]);
    for (const key of result) {
      if (!reachesNode.has(key)) result.delete(key);
    }
    return result;
  }

  return { expand, adherence, ready, component };
}
