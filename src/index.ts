/**
 * Incremental modular markdown renderer.
 *
 * @packageDocumentation
 */

export type { MarkdownPipeline } from "./core/contracts/pipeline";
export { createMarkdownStream } from "./streams/markdown-stream";
export type { MarkdownRenderer } from "./core/contracts/renderer";
export {
  DetachedNodeError,
  HierarchyError,
  UnknownNodeError,
  type HTMLTarget,
  type NodeId,
} from "./core/contracts/html-target";
export type { DOMDocumentLike, DOMNodeLike, RAF } from "./core/contracts/dom-like";
export { createGFMStream } from "./streams/gfm-stream";
export { createCommonMarkStream } from "./streams/commonmark-stream";
export { GFMRenderer, type GFMRendererConfig } from "./renderers/gfm";
export { CommonMarkRenderer, type CommonMarkRendererConfig } from "./renderers/commonmark";
export { createDOMTarget, type DOMTargetOptions } from "./targets/create-dom-target";
