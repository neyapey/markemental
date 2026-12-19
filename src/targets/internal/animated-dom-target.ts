import { DOMDocumentLike, DOMNodeLike, RAF } from "../dom-shim";
import { HTMLTarget, NodeId, UnknownNodeError, UnsupportedAttributesError } from "../../api/target";

const EMPTY_ATTRS: Record<string, string> = {};

function snapshotAttrs(attrs: Record<string, string>): Record<string, string> {
  if (attrs === EMPTY_ATTRS) return EMPTY_ATTRS;
  return Object.keys(attrs).length === 0 ? EMPTY_ATTRS : { ...attrs };
}

/** Sync id graph: validated at call time so renderer bugs throw loudly. */
interface GraphEntry {
  /** Parent id, or `null` for the container. Every node is attached. */
  parent: NodeId | null;
  children?: NodeId[];
}

/**
 * Target that batches node updates on animation frames.
 *
 * @remarks
 * Internal implementation behind `createDOMTarget`. Ids mint and validate
 * synchronously while DOM writes apply in call order when the frame runs,
 * so renderers can use fresh ids as parents immediately.
 *
 * @internal
 */
export class AnimatedDOMTarget implements HTMLTarget {
  #container: DOMNodeLike;
  #doc: DOMDocumentLike;
  #raf: RAF;
  #attrsOK: boolean;
  #graph: Array<GraphEntry | undefined> = [];
  #nodes: Array<DOMNodeLike | undefined> = [];
  #nextId = 0;
  #queue: Array<() => void> = [];
  #scheduled = false;
  #flushResolvers: Array<() => void> = [];

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   * @param raf - Frame scheduler used to batch writes.
   */
  constructor(targetNode: DOMNodeLike, document: DOMDocumentLike, raf: RAF) {
    this.#container = targetNode;
    this.#doc = document;
    this.#raf = raf;
    // Probe once: attribute support is a property of the DOM, so misuse
    // throws at call time instead of when the frame runs.
    this.#attrsOK = typeof document.createElement("div").setAttribute === "function";
  }

  /**
   * Queue an element with one text child for the next frame.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    if (parent !== null) this.#mustGraph(parent);
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      const node = this.#makeElement(tag, snap);
      if (text !== "") node.appendChild(this.#doc.createTextNode(text));
      this.#attach(parent, id, node);
    });
    return id;
  }

  /**
   * Queue a bare element for the next frame.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    if (parent !== null) this.#mustGraph(parent);
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      this.#attach(parent, id, this.#makeElement(tag, snap));
    });
    return id;
  }

  /**
   * Queue a text node for the next frame.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param text - Text content.
   * @returns Id addressing the new text node.
   */
  appendText(parent: NodeId | null, text: string): NodeId {
    if (parent !== null) this.#mustGraph(parent);
    const id = this.#mint(parent);
    this.#enqueue(() => {
      this.#attach(parent, id, this.#doc.createTextNode(text));
    });
    return id;
  }

  /**
   * Queue an element with one text child, first among its siblings.
   *
   * @param parent - Receiving node. Never `null`.
   * @param tag - Lowercase tag name.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    this.#mustPrependParent(parent);
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      const node = this.#makeElement(tag, snap);
      if (text !== "") node.appendChild(this.#doc.createTextNode(text));
      this.#insertFirst(parent, id, node);
    });
    return id;
  }

  /**
   * Queue a bare element, first among its siblings.
   *
   * @param parent - Receiving node. Never `null`.
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new element.
   */
  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    this.#mustPrependParent(parent);
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      this.#insertFirst(parent, id, this.#makeElement(tag, snap));
    });
    return id;
  }

  /**
   * Queue a replacement carrying one text child, retiring the old id.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param text - Initial text content. Empty creates no child node.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   */
  replace(oldId: NodeId, tag: string, text: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    const parent = this.#mustGraph(oldId).parent;
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const doomed = this.#retireGraph(oldId);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      const node = this.#makeElement(tag, snap);
      if (text !== "") node.appendChild(this.#doc.createTextNode(text));
      const attachTo = parent === null ? this.#container : this.#mustNode(parent);
      attachTo.replaceChild(node, this.#mustNode(oldId));
      this.#nodes[id] = node;
      for (const stale of doomed) this.#nodes[stale] = undefined;
    });
    return id;
  }

  /**
   * Queue a bare replacement, retiring the old id.
   *
   * @param oldId - Node to replace.
   * @param tag - Lowercase tag name for the replacement.
   * @param attrs - Attributes to set on the replacement.
   * @returns Id addressing the replacement element.
   */
  replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string> = EMPTY_ATTRS): NodeId {
    const parent = this.#mustGraph(oldId).parent;
    this.#assertAttrs(tag, attrs);
    const id = this.#mint(parent);
    const doomed = this.#retireGraph(oldId);
    const snap = snapshotAttrs(attrs);
    this.#enqueue(() => {
      const node = this.#makeElement(tag, snap);
      const attachTo = parent === null ? this.#container : this.#mustNode(parent);
      attachTo.replaceChild(node, this.#mustNode(oldId));
      this.#nodes[id] = node;
      for (const stale of doomed) this.#nodes[stale] = undefined;
    });
    return id;
  }

  /**
   * Queue a removal for the next frame, retiring the id and its subtree.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const parent = this.#mustGraph(id).parent;
    const doomed = this.#retireGraph(id);
    this.#enqueue(() => {
      const attachTo = parent === null ? this.#container : this.#mustNode(parent);
      attachTo.removeChild(this.#mustNode(id));
      for (const stale of doomed) this.#nodes[stale] = undefined;
    });
  }

  /**
   * Run a function as one batch. Frames already coalesce everything queued
   * between them, and a synchronous function cannot straddle a frame, so
   * this runs the function directly.
   *
   * @param fn - Work to run batched.
   * @returns Whatever `fn` returns.
   */
  batch<T>(fn: () => T): T {
    return fn();
  }

  /**
   * Wait until every queued update has been applied.
   *
   * @returns A promise that resolves after the next frame carrying updates.
   */
  flush(): Promise<void> {
    if (!this.#scheduled && this.#queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this.#flushResolvers.push(resolve);
    });
  }

  #enqueue(apply: () => void): void {
    this.#queue.push(apply);
    if (!this.#scheduled) {
      this.#scheduled = true;
      this.#raf(() => {
        this.#scheduled = false;
        const batchOps = this.#queue;
        this.#queue = [];
        for (const queued of batchOps) queued();
        const resolvers = this.#flushResolvers;
        this.#flushResolvers = [];
        for (const resolve of resolvers) resolve();
      });
    }
  }

  #assertAttrs(tag: string, attrs: Record<string, string>): void {
    if (attrs !== EMPTY_ATTRS && Object.keys(attrs).length > 0 && !this.#attrsOK) {
      throw new UnsupportedAttributesError(tag, attrs);
    }
  }

  #makeElement(tag: string, attrs: Record<string, string>): DOMNodeLike {
    const node = this.#doc.createElement(tag);
    if (attrs !== EMPTY_ATTRS) {
      for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    }
    return node;
  }

  #attach(parent: NodeId | null, id: NodeId, node: DOMNodeLike): void {
    const attachTo = parent === null ? this.#container : this.#mustNode(parent);
    attachTo.appendChild(node);
    this.#nodes[id] = node;
  }

  #insertFirst(parent: NodeId, id: NodeId, node: DOMNodeLike): void {
    const el = this.#mustNode(parent);
    const kids = el.childNodes;
    el.insertBefore(node, kids.length > 0 ? kids[0] : null);
    this.#nodes[id] = node;
  }

  #mint(parent: NodeId | null): NodeId {
    const id = ++this.#nextId;
    this.#graph[id] = { parent };
    if (parent !== null) {
      const parentEntry = this.#graph[parent];
      if (parentEntry !== undefined) {
        if (parentEntry.children === undefined) parentEntry.children = [];
        parentEntry.children.push(id);
      }
    }
    return id;
  }

  #mustGraph(id: NodeId): GraphEntry {
    const entry = this.#graph[id];
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  #mustPrependParent(parent: NodeId): void {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level: pass a node id");
    this.#mustGraph(parent);
  }

  #mustNode(id: NodeId): DOMNodeLike {
    const node = this.#nodes[id];
    if (node === undefined) throw new UnknownNodeError(id);
    return node;
  }

  #retireGraph(id: NodeId): NodeId[] {
    const entry = this.#graph[id];
    if (entry !== undefined && entry.parent !== null) {
      const siblings = this.#graph[entry.parent]?.children;
      if (siblings !== undefined) {
        const at = siblings.indexOf(id);
        if (at !== -1) siblings.splice(at, 1);
      }
    }
    const doomed: NodeId[] = [];
    const visit = (at: NodeId): void => {
      const next = this.#graph[at];
      if (next === undefined) return;
      doomed.push(at);
      const children = next.children;
      next.children = undefined;
      if (children !== undefined) {
        for (const child of children) visit(child);
      }
      this.#graph[at] = undefined;
    };
    visit(id);
    return doomed;
  }
}
