import { DOMDocumentLike, DOMNodeLike, RAF } from "../dom-shim";
import { HTMLTarget, NodeId, UnknownNodeError, UnsupportedAttributesError } from "../../api/target";

/** Sync id graph: validated at call time so renderer bugs throw loudly. */
interface GraphEntry {
  /** Parent id, or `null` for the container. Every node is attached. */
  parent: NodeId | null;
  children: Set<NodeId>;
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
  private _container: DOMNodeLike;
  private _doc: DOMDocumentLike;
  private _raf: RAF;
  private _attrsOK: boolean;
  private _graph = new Map<NodeId, GraphEntry>();
  private _nodes = new Map<NodeId, DOMNodeLike>();
  private _nextId = 0;
  private _queue: Array<() => void> = [];
  private _scheduled = false;
  private _flushResolvers: Array<() => void> = [];

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   * @param raf - Frame scheduler used to batch writes.
   */
  constructor(targetNode: DOMNodeLike, document: DOMDocumentLike, raf: RAF) {
    this._container = targetNode;
    this._doc = document;
    this._raf = raf;
    // Probe once: attribute support is a property of the DOM, so misuse
    // throws at call time instead of when the frame runs.
    this._attrsOK = typeof document.createElement("div").setAttribute === "function";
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
  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    if (parent !== null) this._mustGraph(parent);
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const snap = { ...attrs };
    this._enqueue(() => {
      const node = this._makeElement(tag, snap);
      if (text !== "") node.appendChild(this._doc.createTextNode(text));
      this._attach(parent, id, node);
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
  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = {}): NodeId {
    if (parent !== null) this._mustGraph(parent);
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const snap = { ...attrs };
    this._enqueue(() => {
      this._attach(parent, id, this._makeElement(tag, snap));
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
    if (parent !== null) this._mustGraph(parent);
    const id = this._mint(parent);
    this._enqueue(() => {
      this._attach(parent, id, this._doc.createTextNode(text));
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
  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    this._mustPrependParent(parent);
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const snap = { ...attrs };
    this._enqueue(() => {
      const node = this._makeElement(tag, snap);
      if (text !== "") node.appendChild(this._doc.createTextNode(text));
      this._insertFirst(parent, id, node);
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
  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    this._mustPrependParent(parent);
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const snap = { ...attrs };
    this._enqueue(() => {
      this._insertFirst(parent, id, this._makeElement(tag, snap));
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
  replace(oldId: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const parent = this._mustGraph(oldId).parent;
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const doomed = this._retireGraph(oldId);
    const snap = { ...attrs };
    this._enqueue(() => {
      const node = this._makeElement(tag, snap);
      if (text !== "") node.appendChild(this._doc.createTextNode(text));
      const attachTo = parent === null ? this._container : this._mustNode(parent);
      attachTo.replaceChild(node, this._mustNode(oldId));
      this._nodes.set(id, node);
      for (const stale of doomed) this._nodes.delete(stale);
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
  replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    const parent = this._mustGraph(oldId).parent;
    this._assertAttrs(tag, attrs);
    const id = this._mint(parent);
    const doomed = this._retireGraph(oldId);
    const snap = { ...attrs };
    this._enqueue(() => {
      const node = this._makeElement(tag, snap);
      const attachTo = parent === null ? this._container : this._mustNode(parent);
      attachTo.replaceChild(node, this._mustNode(oldId));
      this._nodes.set(id, node);
      for (const stale of doomed) this._nodes.delete(stale);
    });
    return id;
  }

  /**
   * Queue a removal for the next frame, retiring the id and its subtree.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const parent = this._mustGraph(id).parent;
    const doomed = this._retireGraph(id);
    this._enqueue(() => {
      const attachTo = parent === null ? this._container : this._mustNode(parent);
      attachTo.removeChild(this._mustNode(id));
      for (const stale of doomed) this._nodes.delete(stale);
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
    if (!this._scheduled && this._queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => {
      this._flushResolvers.push(resolve);
    });
  }

  private _enqueue(apply: () => void): void {
    this._queue.push(apply);
    if (!this._scheduled) {
      this._scheduled = true;
      this._raf(() => {
        this._scheduled = false;
        const batchOps = this._queue;
        this._queue = [];
        for (const queued of batchOps) queued();
        const resolvers = this._flushResolvers;
        this._flushResolvers = [];
        for (const resolve of resolvers) resolve();
      });
    }
  }

  private _assertAttrs(tag: string, attrs: Record<string, string>): void {
    if (Object.keys(attrs).length > 0 && !this._attrsOK) {
      throw new UnsupportedAttributesError(tag, attrs);
    }
  }

  private _makeElement(tag: string, attrs: Record<string, string>): DOMNodeLike {
    const node = this._doc.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute?.(name, value);
    return node;
  }

  private _attach(parent: NodeId | null, id: NodeId, node: DOMNodeLike): void {
    const attachTo = parent === null ? this._container : this._mustNode(parent);
    attachTo.appendChild(node);
    this._nodes.set(id, node);
  }

  private _insertFirst(parent: NodeId, id: NodeId, node: DOMNodeLike): void {
    const el = this._mustNode(parent);
    const kids = el.childNodes;
    el.insertBefore(node, kids.length > 0 ? kids[0] : null);
    this._nodes.set(id, node);
  }

  private _mint(parent: NodeId | null): NodeId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._graph.set(id, { parent, children: new Set() });
    if (parent !== null) this._graph.get(parent)?.children.add(id);
    return id;
  }

  private _mustGraph(id: NodeId): GraphEntry {
    const entry = this._graph.get(id);
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  private _mustPrependParent(parent: NodeId): void {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level: pass a node id");
    this._mustGraph(parent);
  }

  private _mustNode(id: NodeId): DOMNodeLike {
    const node = this._nodes.get(id);
    if (node === undefined) throw new UnknownNodeError(id);
    return node;
  }

  private _retireGraph(id: NodeId): NodeId[] {
    const entry = this._graph.get(id);
    if (entry !== undefined && entry.parent !== null) {
      this._graph.get(entry.parent)?.children.delete(id);
    }
    const doomed: NodeId[] = [];
    const visit = (at: NodeId): void => {
      const next = this._graph.get(at);
      if (next === undefined) return;
      doomed.push(at);
      for (const child of [...next.children]) visit(child);
      this._graph.delete(at);
    };
    visit(id);
    return doomed;
  }
}
