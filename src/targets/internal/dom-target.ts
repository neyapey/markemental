import { DOMDocumentLike, DOMNodeLike } from "../dom-shim";
import { HTMLTarget, NodeId, UnknownNodeError, UnsupportedAttributesError } from "../../api/target";

const EMPTY_ATTRS: Record<string, string> = {};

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
  if (attrs === EMPTY_ATTRS) return;
  if (Object.keys(attrs).length > 0 && typeof node.setAttribute !== "function") {
    throw new UnsupportedAttributesError(tag, attrs);
  }
}

/** A tracked node: the DOM node, its parent, and its tracked children. */
interface TargetEntry {
  node: DOMNodeLike;
  /** Parent id, or `null` for the container. Every node is attached. */
  parent: NodeId | null;
  children?: NodeId[];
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
  #container: DOMNodeLike;
  #doc: DOMDocumentLike;
  #entries: Array<TargetEntry | undefined> = [];
  #nextId = 0;

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   */
  constructor(targetNode: DOMNodeLike, document: DOMDocumentLike) {
    this.#container = targetNode;
    this.#doc = document;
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
  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    const id = this.#appendElement(parent, tag, attrs);
    if (text !== "") this.#appendTwinText(id, text);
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
  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    return this.#appendElement(parent, tag, attrs);
  }

  /**
   * Append one text run.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param text - Text content.
   * @returns Id addressing the new text node.
   */
  appendText(parent: NodeId | null, text: string): NodeId {
    return this.#appendText(parent, text);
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
  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    const id = this.#prependElement(parent, tag, attrs);
    if (text !== "") this.#appendTwinText(id, text);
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
  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    return this.#prependElement(parent, tag, attrs);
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
  replace(oldId: NodeId, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    const id = this.#replaceWithEmpty(oldId, tag, attrs);
    if (text !== "") this.#appendTwinText(id, text);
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
  replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    return this.#replaceWithEmpty(oldId, tag, attrs);
  }

  /**
   * Detach a node and retire its id and its subtree.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const entry = this.#must(id);
    const attachTo = entry.parent === null ? this.#container : this.#must(entry.parent).node;
    attachTo.removeChild(entry.node);
    this.#retire(id);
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

  #appendElement(parent: NodeId | null, tag: string, attrs: Record<string, string>): NodeId {
    const parentEntry = parent === null ? null : this.#must(parent);
    const node = this.#doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    if (attrs !== EMPTY_ATTRS) {
      for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    }
    const attachTo = parentEntry === null ? this.#container : parentEntry.node;
    attachTo.appendChild(node);
    return this.#store(node, parent);
  }

  #appendText(parent: NodeId | null, text: string): NodeId {
    const attachTo = parent === null ? this.#container : this.#must(parent).node;
    const node = this.#doc.createTextNode(text);
    attachTo.appendChild(node);
    return this.#store(node, parent);
  }

  #appendTwinText(parentId: NodeId, text: string): void {
    this.#must(parentId).node.appendChild(this.#doc.createTextNode(text));
  }

  #prependElement(parent: NodeId, tag: string, attrs: Record<string, string>): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level: pass a node id");
    const entry = this.#must(parent);
    const node = this.#doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    if (attrs !== EMPTY_ATTRS) {
      for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    }
    const kids = entry.node.childNodes;
    entry.node.insertBefore(node, kids.length > 0 ? kids[0] : null);
    return this.#store(node, parent);
  }

  #replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string>): NodeId {
    const old = this.#must(oldId);
    const node = this.#doc.createElement(tag);
    assertAttributesSupported(tag, node, attrs);
    if (attrs !== EMPTY_ATTRS) {
      for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    }
    const attachTo = old.parent === null ? this.#container : this.#must(old.parent).node;
    attachTo.replaceChild(node, old.node);
    this.#retire(oldId);
    return this.#store(node, old.parent);
  }

  #must(id: NodeId): TargetEntry {
    const entry = this.#entries[id];
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  #store(node: DOMNodeLike, parent: NodeId | null): NodeId {
    const id = ++this.#nextId;
    this.#entries[id] = { node, parent };
    if (parent !== null) {
      const parentEntry = this.#entries[parent];
      if (parentEntry !== undefined) {
        if (parentEntry.children === undefined) parentEntry.children = [];
        parentEntry.children.push(id);
      }
    }
    return id;
  }

  #retire(id: NodeId): void {
    const entry = this.#entries[id];
    if (entry === undefined) return;
    const children = entry.children;
    entry.children = undefined;
    if (children !== undefined) {
      for (const child of children) this.#retire(child);
    }
    if (entry.parent !== null) {
      const siblings = this.#entries[entry.parent]?.children;
      if (siblings !== undefined) {
        const at = siblings.indexOf(id);
        if (at !== -1) siblings.splice(at, 1);
      }
    }
    this.#entries[id] = undefined;
  }
}
