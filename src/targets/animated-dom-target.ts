import { DOMDocumentLike, DOMNodeLike, RAF } from "../core/contracts/dom-like";
import {
  DetachedNodeError,
  HierarchyError,
  HTMLTarget,
  NodeId,
  UnknownNodeError,
} from "../core/contracts/html-target";

/**
 * Throw when attributes were requested but the DOM cannot set them.
 *
 * @param node - Freshly created node.
 * @param attrs - Requested attributes.
 */
function assertAttributesSupported(node: DOMNodeLike, attrs: Record<string, string>): void {
  if (Object.keys(attrs).length > 0 && typeof node.setAttribute !== "function") {
    throw new Error("Cannot set attributes: this DOM does not implement setAttribute");
  }
}

/** Sync id graph: validated at call time so renderer bugs throw loudly. */
interface GraphEntry {
  /** Parent id, `null` for the container, `undefined` while detached. */
  parent: NodeId | null | undefined;
  children: Set<NodeId>;
}

/**
 * Target that batches node updates on animation frames.
 *
 * @remarks
 * Wraps an externally provided container node from a real DOM. Uses the
 * injected frame scheduler so streamed output lands once per frame instead
 * of once per write. Ids are minted synchronously and unknown ids throw
 * synchronously; updates apply in call order when the frame runs.
 *
 * Internal implementation behind `createDOMTarget`.
 *
 * @internal
 */
export class AnimatedDOMTarget implements HTMLTarget {
  private _container: DOMNodeLike;
  private _doc: DOMDocumentLike;
  private _raf: RAF;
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
  }

  /**
   * Queue an element creation for the next frame.
   *
   * @param tag - Lowercase tag name.
   * @param attrs - Attributes to set.
   * @returns Id addressing the new node.
   */
  createElement(tag: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._mint();
    const snap = { ...attrs };
    this._enqueue(() => {
      const node = this._doc.createElement(tag);
      assertAttributesSupported(node, snap);
      for (const [name, value] of Object.entries(snap)) node.setAttribute?.(name, value);
      this._nodes.set(id, node);
    });
    return id;
  }

  /**
   * Queue a text node creation for the next frame.
   *
   * @param text - Text content.
   * @returns Id addressing the new node.
   */
  createTextNode(text: string): NodeId {
    const id = this._mint();
    this._enqueue(() => {
      this._nodes.set(id, this._doc.createTextNode(text));
    });
    return id;
  }

  /**
   * Queue an append for the next frame.
   *
   * @param parent - Receiving node, or `null` for the top level.
   * @param child - Node to append.
   */
  appendChild(parent: NodeId | null, child: NodeId): void {
    if (parent !== null) this._mustGraph(parent);
    this._mustGraph(child);
    this._assertAcyclic(child, parent);
    this._reparentGraph(child, parent);
    this._enqueue(() => {
      const attachTo = parent === null ? this._container : this._mustNode(parent);
      attachTo.appendChild(this._mustNode(child));
    });
  }

  /**
   * Queue a replacement for the next frame, retiring the old id.
   *
   * @param oldId - Attached node to replace.
   * @param newId - Replacement node.
   */
  replaceNode(oldId: NodeId, newId: NodeId): void {
    const old = this._mustGraph(oldId);
    this._mustGraph(newId);
    if (old.parent === undefined) throw new DetachedNodeError(oldId);
    if (oldId === newId) return;
    this._assertAcyclic(newId, old.parent);
    const parent = old.parent;
    this._reparentGraph(newId, parent);
    const doomed = this._retireGraph(oldId);
    this._enqueue(() => {
      const attachTo = parent === null ? this._container : this._mustNode(parent);
      attachTo.replaceChild(this._mustNode(newId), this._mustNode(oldId));
      for (const id of doomed) this._nodes.delete(id);
    });
  }

  /**
   * Queue a removal for the next frame, retiring the id.
   *
   * @param id - Node to remove.
   */
  remove(id: NodeId): void {
    const parent = this._mustGraph(id).parent;
    const doomed = this._retireGraph(id);
    this._enqueue(() => {
      if (parent !== undefined) {
        const attachTo = parent === null ? this._container : this._mustNode(parent);
        attachTo.removeChild(this._mustNode(id));
      }
      for (const stale of doomed) this._nodes.delete(stale);
    });
  }

  /**
   * Queue a text replacement for the next frame.
   *
   * @param node - Node to update.
   * @param text - Replacement text.
   */
  setTextContent(node: NodeId, text: string): void {
    const entry = this._mustGraph(node);
    const doomed: NodeId[] = [];
    for (const child of [...entry.children]) doomed.push(...this._retireGraph(child));
    this._enqueue(() => {
      this._mustNode(node).textContent = text;
      for (const stale of doomed) this._nodes.delete(stale);
    });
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
        const batch = this._queue;
        this._queue = [];
        for (const queued of batch) queued();
        const resolvers = this._flushResolvers;
        this._flushResolvers = [];
        for (const resolve of resolvers) resolve();
      });
    }
  }

  private _mint(): NodeId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._graph.set(id, { parent: undefined, children: new Set() });
    return id;
  }

  private _mustGraph(id: NodeId): GraphEntry {
    const entry = this._graph.get(id);
    if (entry === undefined) throw new UnknownNodeError(id);
    return entry;
  }

  private _assertAcyclic(child: NodeId, parent: NodeId | null): void {
    if (parent === null) return;
    let at: NodeId | null | undefined = parent;
    while (at !== null && at !== undefined) {
      if (at === child) throw new HierarchyError(child, parent);
      at = this._graph.get(at)?.parent;
    }
  }

  private _mustNode(id: NodeId): DOMNodeLike {
    const node = this._nodes.get(id);
    if (node === undefined) throw new UnknownNodeError(id);
    return node;
  }

  private _reparentGraph(child: NodeId, parent: NodeId | null): void {
    const entry = this._graph.get(child) as GraphEntry;
    if (entry.parent !== undefined && entry.parent !== null) {
      this._graph.get(entry.parent)?.children.delete(child);
    }
    entry.parent = parent;
    if (parent !== null) this._graph.get(parent)?.children.add(child);
  }

  private _retireGraph(id: NodeId): NodeId[] {
    const entry = this._graph.get(id);
    if (entry !== undefined && entry.parent !== undefined && entry.parent !== null) {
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
