import { MarkdownStream } from "../api/markdown-stream";
import { DOMDocumentLike, DOMNodeLike, RAF } from "../targets/dom-like";
import { GFMRenderer, GFMRendererConfig } from "../renderers/gfm";
import { createDOMTarget } from "../targets/create-dom-target";

/**
 * Options for {@link createGFMStream}.
 *
 * @public
 */
export interface GFMStreamOptions {
  /** Container node receiving rendered output. */
  container: DOMNodeLike;
  /**
   * Document used to create nodes: a real browser document for live pages,
   * or a simulated one such as linkedom for server-side rendering.
   */
  document: DOMDocumentLike;
  /** GFM rendering config. */
  config?: GFMRendererConfig;
  /**
   * Optional frame scheduler. When provided, DOM writes are batched on
   * animation frames; otherwise updates apply synchronously.
   */
  raf?: RAF;
}

/**
 * Create a GFM stream rendering into the given container.
 *
 * @remarks
 * One-call wiring of a DOM target, a `GFMRenderer`, and a `MarkdownStream`.
 * For a custom renderer or target, wire them yourself with
 * `new MarkdownStream(renderer)`.
 *
 * @param options - Container, document, config, and optional frame scheduler.
 * @returns The configured stream.
 *
 * @example
 * ```ts
 * const stream = createGFMStream({
 *   container: document.getElementById("out")!,
 *   document,
 *   raf: requestAnimationFrame,
 * });
 * const writer = stream.getWriter();
 * await writer.write("# Hello\n");
 * await writer.close();
 * ```
 *
 * @public
 */
export function createGFMStream(options: GFMStreamOptions): MarkdownStream<GFMRendererConfig> {
  const { container, document, config = {}, raf } = options;
  const target = createDOMTarget({ document, container, raf });
  return new MarkdownStream(new GFMRenderer(target, config));
}
