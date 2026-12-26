/**
 * Incremental modular markdown renderer.
 *
 * @remarks
 * This barrel is the entire public API. Layout convention: `api/<name>.ts`
 * holds one main contract (`api/target.ts` is the `HTMLTarget` contract,
 * `api/renderer.ts` the `MarkdownRenderer` one, `api/stream.ts` the
 * `MarkdownStream` one), while the plural directories hold what implements
 * or composes them. Public modules sit at the top of each directory;
 * private ones live in `internal/` and are never exported here.
 *
 * @packageDocumentation
 */

// Main contracts: the write-only target, the line-consuming renderer,
// and the stream that feeds it.
export type { HTMLTarget, NodeId } from "./api/target";
export { UnknownNodeError, UnsupportedAttributesError } from "./api/target";
export type { MarkdownRenderer } from "./api/renderer";
export { MarkdownStream } from "./api/stream";

// Built-in targets: a DOM-target factory plus the DOM-shim types the
// caller needs to provide a compatible DOM.
export type { DOMDocumentLike, DOMNodeLike, RAF } from "./targets/dom-shim";
export { createDOMTarget, type DOMTargetOptions } from "./targets/create-dom-target";
export { appendMany, escapeHTML } from "./targets/utils";

// Built-in renderers, one per flavor.
export { GFMRenderer, type GFMRendererConfig } from "./renderers/gfm";
export { CommonMarkRenderer, type CommonMarkRendererConfig } from "./renderers/commonmark";
export type { SanitizerAllow, SanitizerConfig, SanitizerMode } from "./renderers/sanitizer";

// One-call stream factories wiring a target, renderer, and stream.
export { createGFMStream, type GFMStreamOptions } from "./streams/gfm-stream";
export { createCommonMarkStream, type CommonMarkStreamOptions } from "./streams/commonmark-stream";

// Runtime-aware utilities.
export { getRuntime, type RuntimeKind } from "./utils";
