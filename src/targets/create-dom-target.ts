import { HTMLTarget } from "../api/target";
import { DOMDocumentLike, DOMNodeLike, RAF } from "./dom-shim";
import { AnimatedDOMTarget } from "./internal/animated-dom-target";
import { DOMTarget } from "./internal/dom-target";

/**
 * Options for {@link createDOMTarget}.
 *
 * @public
 */
export interface DOMTargetOptions {
  /**
   * Document used to create nodes: a real browser document for live pages,
   * or a simulated one such as linkedom for server-side rendering.
   */
  document: DOMDocumentLike;
  /** Container node receiving rendered output. */
  container: DOMNodeLike;
  /**
   * Optional frame scheduler. When provided, writes are batched on
   * animation frames; otherwise updates apply synchronously.
   */
  raf?: RAF;
}

/**
 * Create a target rendering into a DOM container.
 *
 * @param options - Document, container, and optional frame scheduler.
 * @returns The target to hand to a renderer.
 *
 * @public
 */
export function createDOMTarget(options: DOMTargetOptions): HTMLTarget {
  const { document, container, raf } = options;
  return raf === undefined
    ? new DOMTarget(container, document)
    : new AnimatedDOMTarget(container, document, raf);
}
