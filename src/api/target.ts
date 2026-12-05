/**
 * Opaque handle for a node held by a target.
 *
 * @remarks
 * Minted by creation calls; never construct one by hand. Valid for
 * detached nodes too, so renderers may build a subtree detached and
 * attach it afterwards. Replacing or removing a node retires its id —
 * and the ids of its subtree — and reusing a retired id throws.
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
 * Write-only destination for rendered output.
 *
 * @remarks
 * An HTML-like target: renderers build nodes through these methods without
 * ever touching a DOM. Nodes start detached; appending attaches them, and
 * a `null` parent addresses the top level. The target returns opaque ids
 * and owns the id-to-node mapping (in memory, or however it likes); it
 * cannot be queried.
 *
 * Attributes are set once at creation so remote targets never need
 * mutation calls; replace the node to change them. Implementations must
 * behave like the DOM for the operations below: appending an attached
 * node moves it, and unknown ids throw. Custom targets (collectors,
 * serializers, remote renderers) implement this same interface.
 *
 * The target never sanitizes: it creates exactly the tags and attributes
 * it is told to. Sanitization is the renderer's job — a renderer that
 * passes untrusted input through (raw HTML, link targets) must filter it
 * before calling the target.
 *
 * @public
 */
export interface HTMLTarget {
  /**
   * Create a detached element node with attributes.
   *
   * @param tag - Lowercase tag name (for example `"p"`).
   * @param attrs - Attributes to set. Fixed at creation: replace the node
   * to change them. Targets whose DOM cannot set attributes throw when
   * this is non-empty.
   * @returns Id addressing the new node.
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
