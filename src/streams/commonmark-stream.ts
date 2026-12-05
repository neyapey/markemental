import { MarkdownStream } from "../api/markdown-stream";
import { DOMDocumentLike, DOMNodeLike, RAF } from "../targets/dom-like";
import { CommonMarkRenderer, CommonMarkRendererConfig } from "../renderers/commonmark";
import { createDOMTarget } from "../targets/create-dom-target";

/**
 * Options for {@link createCommonMarkStream}.
 *
 * @public
 */
export interface CommonMarkStreamOptions {
  /** Container node receiving rendered output. */
  container: DOMNodeLike;
  /**
   * Document used to create nodes: a real browser document for live pages,
   * or a simulated one such as linkedom for server-side rendering.
   */
  document: DOMDocumentLike;
  /** CommonMark rendering config. */
  config?: CommonMarkRendererConfig;
  /**
   * Optional frame scheduler. When provided, DOM writes are batched on
   * animation frames; otherwise updates apply synchronously.
   */
  raf?: RAF;
}

/**
 * Create a CommonMark stream rendering into the given container.
 *
 * @remarks
 * One-call wiring of a DOM target, a `CommonMarkRenderer`, and a
 * `MarkdownStream`. For a custom renderer or target, wire them yourself
 * with `new MarkdownStream(renderer)`.
 *
 * @param options - Container, document, config, and optional frame scheduler.
 * @returns The configured stream.
 *
 * @example
 * ```ts
 * const stream = createCommonMarkStream({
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
export function createCommonMarkStream(
  options: CommonMarkStreamOptions,
): MarkdownStream<CommonMarkRendererConfig> {
  const { container, document, config = {}, raf } = options;
  const target = createDOMTarget({ document, container, raf });
  return new MarkdownStream(new CommonMarkRenderer(target, config));
}
