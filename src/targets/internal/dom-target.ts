import { DOMDocumentLike, DOMNodeLike } from "../dom-shim";
import {
  DetachedNodeError,
  HierarchyError,
  HTMLTarget,
  NodeId,
  UnknownNodeError,
  UnsupportedAttributesError,
} from "../../api/target";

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
  /** Parent id, `null` for the container, `undefined` while detached. */
  parent: NodeId | null | undefined;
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
   * Create a detached element node with attributes.
   *
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new node.
   */
  createElement(tag: string, attrs: Record<string, string> = {}): NodeId {
    const node = this._doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    return this._store(node, undefined);
  }

  /**
   * Create a detached text node.
   *
   * @param text - Text content.
   * @returns Id addressing the new node.
   */
  createTextNode(text: string): NodeId {
    return this._store(this._doc.createTextNode(text), undefined);
  }

  /**
   * Append a child to a parent, or to the top level for a `null` parent.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param child - Node to append.
   */
  appendChild(parent: NodeId | null, child: NodeId): void {
    const entry = this._must(child);
    const attachTo = parent === null ? this._container : this._must(parent).node;
    this._assertAcyclic(child, parent);
    attachTo.appendChild(entry.node);
    this._reparent(child, parent);
  }

  /**
   * Replace an attached node with another node, retiring the old id.
   *
   * @param oldId - Attached node to replace.
   * @param newId - Replacement node.
   */
  replaceNode(oldId: NodeId, newId: NodeId): void {
    const old = this._must(oldId);
    const fresh = this._must(newId);
    if (old.parent === undefined) throw new DetachedNodeError(oldId);
    if (oldId === newId) return;
    this._assertAcyclic(newId, old.parent);
    const attachTo = old.parent === null ? this._container : this._must(old.parent).node;
    attachTo.replaceChild(fresh.node, old.node);
    this._reparent(newId, old.parent);
    this._retire(oldId);
  }

  /**
   * Detach a node and retire its id.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const entry = this._must(id);
    if (entry.parent !== undefined) {
      const attachTo = entry.parent === null ? this._container : this._must(entry.parent).node;
      attachTo.removeChild(entry.node);
    }
    this._retire(id);
  }

  /**
   * Replace a node's children with a single text run.
   *
   * @param node - Node to update.
   * @param text - Replacement text.
   */
  setTextContent(node: NodeId, text: string): void {
    const entry = this._must(node);
    entry.node.textContent = text;
    for (const child of [...entry.children]) this._retire(child);
    entry.children.clear();
  }

  /**
   * Nothing to wait for: synchronous targets hold every update already.
   */
  flush(): void {}

  private _must(id: NodeId): TargetEntry {
    const entry = this._entries.get(id);
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  private _assertAcyclic(child: NodeId, parent: NodeId | null): void {
    if (parent === null) return;
    let at: NodeId | null | undefined = parent;
    while (at !== null && at !== undefined) {
      if (at === child) throw new HierarchyError(child, parent);
      at = this._entries.get(at)?.parent;
    }
  }

  private _store(node: DOMNodeLike, parent: NodeId | null | undefined): NodeId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._entries.set(id, { node, parent, children: new Set() });
    return id;
  }

  private _reparent(child: NodeId, parent: NodeId | null): void {
    const entry = this._entries.get(child) as TargetEntry;
    if (entry.parent !== undefined && entry.parent !== null) {
      this._entries.get(entry.parent)?.children.delete(child);
    }
    entry.parent = parent;
    if (parent !== null) this._entries.get(parent)?.children.add(child);
  }

  private _retire(id: NodeId): void {
    const entry = this._entries.get(id);
    if (entry === undefined) return;
    for (const child of [...entry.children]) this._retire(child);
    if (entry.parent !== undefined && entry.parent !== null) {
      this._entries.get(entry.parent)?.children.delete(id);
    }
    this._entries.delete(id);
  }
}
