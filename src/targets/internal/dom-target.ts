import { DOMDocumentLike, DOMNodeLike } from "../dom-shim";
import { HTMLTarget, NodeId, UnknownNodeError, UnsupportedAttributesError } from "../../api/target";

/**
 * Throw when attributes were requested but the DOM cannot set them.
 *
 * @param tag - Tag the attributes were requested on.
 * @param node - Freshly created node.
 * @param attrs - Requested attributes.
 */
function assertAttributesSupported(
  tag: string,
  node: DOMNodeLike,
  attrs: Record<string, string>,
): void {
  if (Object.keys(attrs).length > 0 && typeof node.setAttribute !== "function") {
    throw new UnsupportedAttributesError(tag, attrs);
  }
}

/** A tracked node: the DOM node, its parent, and its tracked children. */
interface TargetEntry {
  node: DOMNodeLike;
  /** Parent id, or `null` for the container. Every node is attached. */
  parent: NodeId | null;
  children: Set<NodeId>;
}

/**
 * Target that applies node updates to a DOM container synchronously.
 *
 * @remarks
 * Internal implementation behind `createDOMTarget`. Wraps an externally
 * provided container node from a real or simulated DOM, and tracks ids
 * to nodes in memory.
 *
 * @internal
 */
export class DOMTarget implements HTMLTarget {
  private _container: DOMNodeLike;
  private _doc: DOMDocumentLike;
  private _entries = new Map<NodeId, TargetEntry>();
  private _nextId = 0;

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   */
  constructor(targetNode: DOMNodeLike, document: DOMDocumentLike) {
    this._container = targetNode;
    this._doc = document;
  }

  /**
   * Append an element with one text child.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._appendElement(parent, tag, attrs);
    if (text !== "") this._appendText(id, text);
    return id;
  }

  /**
   * Append a bare element.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = {}): NodeId {
    return this._appendElement(parent, tag, attrs);
  }

  /**
   * Append one text run.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param text - Text content.
   * @returns Id addressing the new text node.
   */
  appendText(parent: NodeId | null, text: string): NodeId {
    if (parent !== null) this._must(parent);
    return this._appendText(parent, text);
  }

  /**
   * Prepend an element with one text child.
   *
   * @param parent - Receiving node. Never `null`.
   * @param tag - Lowercase tag name.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._prependElement(parent, tag, attrs);
    if (text !== "") this._appendText(id, text);
    return id;
  }

  /**
   * Prepend a bare element.
   *
   * @param parent - Receiving node. Never `null`.
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    return this._prependElement(parent, tag, attrs);
  }

  /**
   * Replace a node with an element carrying one text child.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   */
  replace(oldId: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._replaceWithEmpty(oldId, tag, attrs);
    if (text !== "") this._appendText(id, text);
    return id;
  }

  /**
   * Replace a node with a bare element.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   */
  replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    return this._replaceWithEmpty(oldId, tag, attrs);
  }

  /**
   * Detach a node and retire its id and its subtree.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const entry = this._must(id);
    const attachTo = entry.parent === null ? this._container : this._must(entry.parent).node;
    attachTo.removeChild(entry.node);
    this._retire(id);
  }

  /**
   * Run a function as one batch. Synchronous targets apply every call
   * already, so this runs the function directly.
   *
   * @param fn - Work to run batched.
   * @returns Whatever `fn` returns.
   */
  batch<T>(fn: () => T): T {
    return fn();
  }

  /**
   * Nothing to wait for: synchronous targets hold every update already.
   */
  flush(): void {}

  private _appendElement(parent: NodeId | null, tag: string, attrs: Record<string, string>): NodeId {
    if (parent !== null) this._must(parent);
    const node = this._doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    const attachTo = parent === null ? this._container : this._must(parent).node;
    attachTo.appendChild(node);
    return this._store(node, parent);
  }

  private _appendText(parent: NodeId | null, text: string): NodeId {
    const node = this._doc.createTextNode(text);
    const attachTo = parent === null ? this._container : this._must(parent).node;
    attachTo.appendChild(node);
    return this._store(node, parent);
  }

  private _prependElement(parent: NodeId, tag: string, attrs: Record<string, string>): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level: pass a node id");
    const entry = this._must(parent);
    const node = this._doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    const kids = entry.node.childNodes;
    entry.node.insertBefore(node, kids.length > 0 ? kids[0] : null);
    return this._store(node, parent);
  }

  private _replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string>): NodeId {
    const old = this._must(oldId);
    const node = this._doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    const attachTo = old.parent === null ? this._container : this._must(old.parent).node;
    attachTo.replaceChild(node, old.node);
    this._retire(oldId);
    return this._store(node, old.parent);
  }

  private _must(id: NodeId): TargetEntry {
    const entry = this._entries.get(id);
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  private _store(node: DOMNodeLike, parent: NodeId | null): NodeId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._entries.set(id, { node, parent, children: new Set() });
    if (parent !== null) this._entries.get(parent)?.children.add(id);
    return id;
  }

  private _retire(id: NodeId): void {
    const entry = this._entries.get(id);
    if (entry === undefined) return;
    for (const child of [...entry.children]) this._retire(child);
    if (entry.parent !== null) {
      this._entries.get(entry.parent)?.children.delete(id);
    }
    this._entries.delete(id);
  }
}
