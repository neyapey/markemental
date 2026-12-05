/**
 * Incremental modular markdown renderer.
 *
 * @remarks
 * This barrel is the entire public API. Main contracts live in `api/`
 * (`HTMLTarget`, `MarkdownRenderer`, `MarkdownStream`); implementation
 * specifics are exported alongside their implementations (`targets/`,
 * `renderers/`, `streams/`); `internal/` is never exported here.
 *
 * @packageDocumentation
 */

export type { HTMLTarget, NodeId } from "./api/html-target";
export { DetachedNodeError, HierarchyError, UnknownNodeError } from "./api/html-target";
export type { MarkdownRenderer } from "./api/markdown-renderer";
export { MarkdownStream } from "./api/markdown-stream";
export type { DOMDocumentLike, DOMNodeLike, RAF } from "./targets/dom-like";
export { createDOMTarget, type DOMTargetOptions } from "./targets/create-dom-target";
export { GFMRenderer, type GFMRendererConfig } from "./renderers/gfm";
export { CommonMarkRenderer, type CommonMarkRendererConfig } from "./renderers/commonmark";
export { createGFMStream, type GFMStreamOptions } from "./streams/gfm-stream";
export { createCommonMarkStream, type CommonMarkStreamOptions } from "./streams/commonmark-stream";
export { escapeHTML } from "./utils/html";
export { getRuntime, type RuntimeKind } from "./utils/runtime";
