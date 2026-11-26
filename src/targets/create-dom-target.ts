import { DOMDocumentLike, DOMNodeLike, RAF } from "../core/contracts/dom-like";
import { Target } from "../core/contracts/target";
import { AnimatedDOMTarget } from "./animated-dom-target";
import { DOMTarget } from "./dom-target";

/**
 * Create a target rendering into a DOM container.
 *
 * @param document - Document used to create nodes: a real browser document
 * for live pages, or a simulated one such as linkedom for server-side
 * rendering.
 * @param targetNode - Container node receiving rendered output.
 * @param raf - Optional frame scheduler. When provided, writes are batched
 * on animation frames; otherwise updates apply synchronously.
 * @returns The target to hand to a renderer.
 *
 * @public
 */
export function createDOMTarget(
  document: DOMDocumentLike,
  targetNode: DOMNodeLike,
  raf?: RAF,
): Target {
  return raf === undefined
    ? new DOMTarget(targetNode, document)
    : new AnimatedDOMTarget(targetNode, document, raf);
}
