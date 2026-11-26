/**
 * Incremental modular markdown renderer.
 *
 * @packageDocumentation
 */

export type { MarkdownPipeline } from "./core/contracts/pipeline";
export { createMarkdownStream } from "./streams/markdown-stream";
export type { MarkdownRenderer } from "./core/contracts/renderer";
export type { BlockId, Target } from "./core/contracts/target";
export type {
  BlockNode,
  ChildNode,
  ColumnAlignment,
  HeadingLevel,
  InlineNode,
  TableCell,
} from "./core/models/nodes";
export type { DOMDocumentLike, DOMNodeLike, RAF } from "./core/contracts/dom-like";
export { createGFMStream } from "./streams/gfm-stream";
export { createCommonMarkStream } from "./streams/commonmark-stream";
export { GFMRenderer, type GFMRendererConfig } from "./renderers/gfm";
export {
  CommonMarkRenderer,
  type BlockSanitizer,
  type CommonMarkRendererConfig,
} from "./renderers/commonmark";
export { createDOMTarget } from "./targets/create-dom-target";
