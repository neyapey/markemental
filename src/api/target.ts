/**
 * Opaque numeric handle for a node held by a target.
 *
 * @remarks
 * Minted by creation calls; never construct one by hand. Built-in targets
 * mint sequential positive integers. Consult the full documentation for
 * more details.
 *
 * @public
 */
export type NodeId = number;

/**
 * A target call referenced an id the target never minted or already
 * retired. Carries the offending id.
 *
 * @public
 */
export class UnknownNodeError extends Error {
  /** The unknown id. */
  readonly nodeId: NodeId;

  /**
   * @param nodeId - The unknown id.
   */
  constructor(nodeId: NodeId) {
    super(`Unknown node id: ${nodeId}`);
    this.name = "UnknownNodeError";
    this.nodeId = nodeId;
  }
}

/**
 * An element was created with attributes, but the underlying DOM does not
 * implement `setAttribute`. Carries the tag and the rejected attribute
 * names.
 *
 * @public
 */
export class UnsupportedAttributesError extends Error {
  /** Tag the attributes were requested on. */
  readonly tag: string;
  /** Names of the rejected attributes. */
  readonly attributes: string[];

  /**
   * @param tag - Tag the attributes were requested on.
   * @param attrs - Rejected attributes.
   */
  constructor(tag: string, attrs: Record<string, string>) {
    super("Cannot set attributes: this DOM does not implement setAttribute");
    this.name = "UnsupportedAttributesError";
    this.tag = tag;
    this.attributes = Object.keys(attrs);
  }
}

/**
 * Write-only destination for rendered output.
 *
 * @remarks
 * An HTML-like target: renderers commit nodes through these methods without
 * ever touching a DOM. Custom targets (collectors, serializers, remote
 * renderers) implement this same interface. Every call commits immediately:
 * nodes are created already attached under a parent, and a `null` parent
 * addresses the top level. There are no detached nodes, no moves, and no
 * attribute updates — pass attributes at creation and replace the node to
 * change them. Consult the full documentation for more details.
 *
 * @public
 */
export interface HTMLTarget {
  /**
   * Append an element with one text child, as the last child of its parent.
   * Observably identical to a bare append plus a text append, in one call.
   * An empty text creates no child node.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name (for example `"p"`).
   * @param text - Initial text content.
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them.
   * @returns Id addressing the new element. The text child's id, if any, is
   * internal and never exposed.
   * @throws {@link UnknownNodeError} for an unknown parent id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  append(parent: NodeId | null, tag: string, text: string, attrs?: Record<string, string>): NodeId;
  /**
   * Append a bare element with no children, as the last child of its parent.
   * The renderer appends children afterwards.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name (for example `"ul"`).
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them.
   * @returns Id addressing the new element.
   * @throws {@link UnknownNodeError} for an unknown parent id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  appendEmpty(parent: NodeId | null, tag: string, attrs?: Record<string, string>): NodeId;
  /**
   * Append one text run, as the last child of its parent.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param text - Text content.
   * @returns Id addressing the new text node.
   * @throws {@link UnknownNodeError} for an unknown parent id.
   */
  appendText(parent: NodeId | null, text: string): NodeId;
  /**
   * Prepend an element with one text child, as the first child of its parent.
   * Exists for prepend-decorations, which must land before content the
   * renderer appends later.
   *
   * @param parent - Receiving node. Never `null`: top-level order is
   * append-only.
   * @param tag - Lowercase tag name (for example `"img"`).
   * @param text - Initial text content. An empty text creates no child node.
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them.
   * @returns Id addressing the new element.
   * @throws {TypeError} when parent is `null`.
   * @throws {@link UnknownNodeError} for an unknown parent id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  prepend(parent: NodeId, tag: string, text: string, attrs?: Record<string, string>): NodeId;
  /**
   * Prepend a bare element with no children, as the first child of its parent.
   *
   * @param parent - Receiving node. Never `null`: top-level order is
   * append-only.
   * @param tag - Lowercase tag name (for example `"img"`).
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them.
   * @returns Id addressing the new element.
   * @throws {TypeError} when parent is `null`.
   * @throws {@link UnknownNodeError} for an unknown parent id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  prependEmpty(parent: NodeId, tag: string, attrs?: Record<string, string>): NodeId;
  /**
   * Replace a node with an element carrying one text child, preserving its
   * position. The old id and its subtree are retired; the renderer re-appends
   * any further children from its own state.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param text - Initial text content. An empty text creates no child node.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   * @throws {@link UnknownNodeError} for an unknown id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  replace(oldId: NodeId, tag: string, text: string, attrs?: Record<string, string>): NodeId;
  /**
   * Replace a node with a bare element, preserving its position. The old id
   * and its subtree are retired; the renderer re-appends children from its
   * own state.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   * @throws {@link UnknownNodeError} for an unknown id.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes.
   */
  replaceWithEmpty(oldId: NodeId, tag: string, attrs?: Record<string, string>): NodeId;
  /**
   * Detach a node and retire its id and its subtree. Lets a renderer retract
   * a speculatively committed block.
   *
   * @param id - Node to remove.
   * @throws {@link UnknownNodeError} for an unknown id.
   */
  remove(id: NodeId): void;
  /**
   * Run a function as one batch: a grouping hint, not a landing guarantee.
   * Nested batches merge into the outermost; an empty batch is a no-op.
   * Exceptions propagate after the batch closes; asynchronous functions are
   * not awaited, so only their synchronous prefix runs inside the batch.
   *
   * @param fn - Work to run batched. Must be synchronous.
   * @returns Whatever `fn` returns.
   */
  batch<T>(fn: () => T): T;
  /**
   * Wait for all committed updates to land.
   *
   * @returns Nothing for synchronous targets, or a promise that resolves
   * once every update has landed.
   */
  flush(): void | Promise<void>;
}
