/**
 * Opaque handle for a node held by a target.
 *
 * @remarks
 * Minted by creation calls; never construct one by hand. Consult the
 * full documentation for more details.
 *
 * @public
 */
export type NodeId = string;

/**
 * A target call referenced an id the target never minted or already
 * retired. Carries the offending id.
 *
 * @public
 */
export class UnknownNodeError extends Error {
  /** The unknown id. */
  readonly nodeId: string;

  /**
   * @param nodeId - The unknown id.
   */
  constructor(nodeId: string) {
    super(`Unknown node id: ${nodeId}`);
    this.name = "UnknownNodeError";
    this.nodeId = nodeId;
  }
}

/**
 * A replace targeted a node that was never attached. Carries the
 * detached id.
 *
 * @public
 */
export class DetachedNodeError extends Error {
  /** The detached id. */
  readonly nodeId: string;

  /**
   * @param nodeId - The detached id.
   */
  constructor(nodeId: string) {
    super(`Cannot replace detached node: ${nodeId}`);
    this.name = "DetachedNodeError";
    this.nodeId = nodeId;
  }
}

/**
 * An attach would have built a cycle: the node is an ancestor of the
 * parent. Carries both ids.
 *
 * @public
 */
export class HierarchyError extends Error {
  /** The node being attached. */
  readonly nodeId: string;
  /** The parent it was attached to. */
  readonly parentId: string;

  /**
   * @param nodeId - The node being attached.
   * @param parentId - The parent it was attached to.
   */
  constructor(nodeId: string, parentId: string) {
    super(`Cannot attach node ${nodeId} inside its own descendant ${parentId}`);
    this.name = "HierarchyError";
    this.nodeId = nodeId;
    this.parentId = parentId;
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
 * An HTML-like target: renderers build nodes through these methods without
 * ever touching a DOM. Custom targets (collectors, serializers, remote
 * renderers) implement this same interface. Consult the full
 * documentation for more details.
 *
 * @public
 */
export interface HTMLTarget {
  /**
   * Create a detached element node with attributes.
   *
   * @param tag - Lowercase tag name (for example `"p"`).
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them.
   * @returns Id addressing the new node.
   * @throws {@link UnsupportedAttributesError} when attrs is non-empty
   * and the DOM cannot set attributes: synchronously, or when the frame
   * runs for batched targets.
   */
  createElement(tag: string, attrs?: Record<string, string>): NodeId;
  /**
   * Create a detached text node.
   *
   * @param text - Text content.
   * @returns Id addressing the new node.
   */
  createTextNode(text: string): NodeId;
  /**
   * Append a child to a parent, or to the top level for a `null` parent.
   * Appending an attached node moves it.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param child - Node to append.
   * @throws {@link UnknownNodeError} for unknown ids.
   * @throws {@link HierarchyError} when the child is an ancestor of the parent.
   */
  appendChild(parent: NodeId | null, child: NodeId): void;
  /**
   * Replace an attached node with another node, which takes its position.
   * The old id is retired. Replacing a detached node throws; replacing a
   * node with itself is a no-op.
   *
   * @param oldId - Attached node to replace.
   * @param newId - Replacement node.
   * @throws {@link UnknownNodeError} for unknown ids.
   * @throws {@link DetachedNodeError} when the old node was never attached.
   * @throws {@link HierarchyError} when the new node is an ancestor of the position.
   */
  replaceNode(oldId: NodeId, newId: NodeId): void;
  /**
   * Detach a node and retire its id.
   *
   * @param id - Node to remove.
   * @throws {@link UnknownNodeError} for unknown ids.
   */
  remove(id: NodeId): void;
  /**
   * Replace a node's children with a single text run, retiring the
   * children's ids. On a text node, replaces its content.
   *
   * @param node - Node to update.
   * @param text - Replacement text.
   * @throws {@link UnknownNodeError} for unknown ids.
   */
  setTextContent(node: NodeId, text: string): void;
  /**
   * Wait for all committed updates to land.
   *
   * @returns Nothing for synchronous targets, or a promise that resolves
   * once every update has landed.
   */
  flush(): void | Promise<void>;
}
