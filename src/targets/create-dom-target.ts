import { BlockSanitizer, Target } from "../core/contracts/target";
import { DOMDocumentLike, DOMNodeLike, RAF } from "../core/contracts/dom-like";
import { AnimatedDOMTarget } from "./animated-dom-target";
import { DOMTarget } from "./dom-target";

/**
 * Options for {@link createDOMTarget}.
 *
 * @public
 */
export type DOMTargetOptions = {
  /**
   * Optional frame scheduler. When provided, writes are batched on
   * animation frames; otherwise updates apply synchronously.
   */
  raf?: RAF;
  /**
   * Optional sanitizer applied to every node as it commits.
   */
  sanitizer?: BlockSanitizer;
};

/**
 * Create a target rendering into a DOM container.
 *
 * @param document - Document used to create nodes: a real browser document
 * for live pages, or a simulated one such as linkedom for server-side
 * rendering.
 * @param targetNode - Container node receiving rendered output.
 * @param options - Frame scheduler and sanitizer.
 * @returns The target to hand to a renderer.
 *
 * @public
 */
export function createDOMTarget(
  document: DOMDocumentLike,
  targetNode: DOMNodeLike,
  options: DOMTargetOptions = {},
): Target {
  const { raf, sanitizer } = options;
  return raf === undefined
    ? new DOMTarget(targetNode, document, sanitizer)
    : new AnimatedDOMTarget(targetNode, document, raf, sanitizer);
}
