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
   */
  appendChild(parent: NodeId | null, child: NodeId): void;
  /**
   * Replace an attached node with another node, which takes its position.
   * The old id is retired. Replacing a detached node throws.
   *
   * @param oldId - Attached node to replace.
   * @param newId - Replacement node.
   */
  replaceNode(oldId: NodeId, newId: NodeId): void;
  /**
   * Detach a node and retire its id.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void;
  /**
   * Replace a node's children with a single text run, retiring the
   * children's ids. On a text node, replaces its content.
   *
   * @param node - Node to update.
   * @param text - Replacement text.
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
