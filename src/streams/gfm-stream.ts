import { DOMDocumentLike, DOMNodeLike, RAF } from "../core/contracts/dom-like";
import { MarkdownPipeline } from "../core/contracts/pipeline";
import { GFMRenderer, GFMRendererConfig } from "../renderers/gfm";
import { createDOMTarget } from "../targets/create-dom-target";
import { createMarkdownStream } from "./markdown-stream";

/**
 * Create a GFM stream rendering into the given container.
 *
 * @remarks
 * The environment is implicit: pass a real browser document for live pages
 * or a simulated one such as linkedom for server-side rendering. Pass a
 * frame scheduler to batch DOM writes on animation frames.
 *
 * @param target - Container node receiving rendered output.
 * @param dom - Document used to create nodes.
 * @param config - GFM rendering config.
 * @param raf - Optional frame scheduler. When provided, DOM writes are
 * batched on animation frames for smooth streaming.
 * @returns The configured pipeline.
 *
 * @example
 * ```ts
 * const stream = createGFMStream(
 *   document.getElementById("out")!,
 *   document,
 *   {},
 *   requestAnimationFrame,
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
  raf?: RAF,
): MarkdownPipeline<GFMRendererConfig> {
  const domTarget = createDOMTarget(dom, target, raf);
  return createMarkdownStream(new GFMRenderer(domTarget, config), domTarget);
}
