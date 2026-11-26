import { DOMDocumentLike, DOMNodeLike } from "../core/contracts/dom-like";
import { MarkdownPipeline } from "../core/contracts/pipeline";
import { GFMRenderer, GFMRendererConfig } from "../renderers/gfm";
import { DOMTargetOptions, createDOMTarget } from "../targets/create-dom-target";
import { createMarkdownStream } from "./markdown-stream";

/**
 * Create a GFM stream rendering into the given container.
 *
 * @remarks
 * The environment is implicit: pass a real browser document for live pages
 * or a simulated one such as linkedom for server-side rendering. Pass
 * target options to batch DOM writes on animation frames or sanitize
 * committed nodes.
 *
 * @param target - Container node receiving rendered output.
 * @param dom - Document used to create nodes.
 * @param config - GFM rendering config.
 * @param targetOptions - Frame scheduler and sanitizer for the DOM target.
 * @returns The configured pipeline.
 *
 * @example
 * ```ts
 * const stream = createGFMStream(
 *   document.getElementById("out")!,
 *   document,
 *   {},
 *   { raf: requestAnimationFrame },
 * );
 * const writer = stream.getWriter();
 * await writer.write("# Hello\n");
 * await writer.close();
 * ```
 *
 * @public
 */
export function createGFMStream(
  target: DOMNodeLike,
  dom: DOMDocumentLike,
  config: GFMRendererConfig,
  targetOptions?: DOMTargetOptions,
): MarkdownPipeline<GFMRendererConfig> {
  const domTarget = createDOMTarget(dom, target, targetOptions);
  return createMarkdownStream(new GFMRenderer(domTarget, config), domTarget);
}
