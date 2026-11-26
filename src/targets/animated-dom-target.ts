import { DOMDocumentLike, DOMNodeLike, RAF } from "../core/contracts/dom-like";
import { BlockId, BlockSanitizer, Target } from "../core/contracts/target";
import { BlockNode, ChildNode } from "../core/models/nodes";
import { childAttachPoint, materializeBlock, materializeChild } from "./materialize";

/** A committed node plus the parent it was attached to. */
interface TargetEntry {
  node: DOMNodeLike;
  parent: DOMNodeLike;
  /** Where this entry's own children attach (the tbody for tables). */
  attach: DOMNodeLike;
}

/**
 * Target that batches AST updates on animation frames.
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
export class AnimatedDOMTarget implements Target {
  private _container: DOMNodeLike;
  private _doc: DOMDocumentLike;
  private _raf: RAF;
  private _sanitizer: BlockSanitizer | undefined;
  private _entries = new Map<BlockId, TargetEntry>();
  private _liveIds = new Set<BlockId>();
  private _childParents = new Map<BlockId, BlockId>();
  private _nextId = 0;
  private _queue: Array<() => void> = [];
  private _scheduled = false;
  private _flushResolvers: Array<() => void> = [];

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   * @param raf - Frame scheduler used to batch writes.
   * @param sanitizer - Optional sanitizer applied to every committed node.
   */
  constructor(
    targetNode: DOMNodeLike,
    document: DOMDocumentLike,
    raf: RAF,
    sanitizer?: BlockSanitizer,
  ) {
    this._container = targetNode;
    this._doc = document;
    this._raf = raf;
    this._sanitizer = sanitizer;
  }

  /**
   * Queue a new top-level block for the next frame.
   *
   * @param block - Block to append.
   * @returns Id addressing the appended block.
   */
  appendBlock(block: BlockNode): BlockId {
    const clean = this._sanitize(block);
    const id = this._mint();
    this._enqueue(() => {
      const node = materializeBlock(this._doc, clean);
      this._container.appendChild(node);
      this._entries.set(id, { node, parent: this._container, attach: childAttachPoint(node, clean) });
    });
    return id;
  }

  /**
   * Queue a block update for the next frame. The id stays valid.
   *
   * @param id - Block to update.
   * @param block - Replacement content.
   */
  updateBlock(id: BlockId, block: BlockNode): void {
    this._checkLive(id);
    const clean = this._sanitize(block);
    this._enqueue(() => {
      const entry = this._must(id);
      const fresh = materializeBlock(this._doc, clean);
      entry.parent.replaceChild(fresh, entry.node);
      entry.node = fresh;
      entry.attach = childAttachPoint(fresh, clean);
    });
  }

  /**
   * Queue a block replacement for the next frame, retiring the old id.
   *
   * @param id - Block to replace.
   * @param block - Replacement block.
   * @returns Id addressing the replacement.
   */
  replaceBlock(id: BlockId, block: BlockNode): BlockId {
    this._checkLive(id);
    const clean = this._sanitize(block);
    const next = this._mint();
    this._liveIds.delete(id);
    this._childParents.delete(id);
    this._enqueue(() => {
      const entry = this._must(id);
      const fresh = materializeBlock(this._doc, clean);
      entry.parent.replaceChild(fresh, entry.node);
      this._entries.delete(id);
      this._entries.set(next, { node: fresh, parent: entry.parent, attach: childAttachPoint(fresh, clean) });
    });
    return next;
  }

  /**
   * Queue a child item inside a container block for the next frame.
   *
   * @param parentId - Container receiving the child.
   * @param child - Child to append.
   * @returns Id addressing the appended child.
   */
  appendChild(parentId: BlockId, child: ChildNode): BlockId {
    this._checkLive(parentId);
    const clean = this._sanitize(child);
    const id = this._mint();
    this._childParents.set(id, parentId);
    this._enqueue(() => {
      const parent = this._must(parentId);
      const node = materializeChild(this._doc, clean);
      parent.attach.appendChild(node);
      this._entries.set(id, { node, parent: parent.attach, attach: node });
    });
    return id;
  }

  /**
   * Queue a child update for the next frame. Both ids stay valid.
   *
   * @param parentId - Container holding the child.
   * @param childId - Child to update.
   * @param child - Replacement content.
   */
  updateChild(parentId: BlockId, childId: BlockId, child: ChildNode): void {
    this._checkLive(parentId);
    this._checkLive(childId);
    if (this._childParents.get(childId) !== parentId) {
      throw new Error(`updateChild: ${childId} is not a child of ${parentId}`);
    }
    const clean = this._sanitize(child);
    this._enqueue(() => {
      const parent = this._must(parentId);
      const entry = this._must(childId);
      if (entry.parent !== parent.attach) {
        throw new Error(`updateChild: ${childId} is not a child of ${parentId}`);
      }
      const fresh = materializeChild(this._doc, clean);
      entry.parent.replaceChild(fresh, entry.node);
      entry.node = fresh;
      entry.attach = fresh;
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

  private _sanitize<T extends BlockNode | ChildNode>(node: T): T {
    return (this._sanitizer === undefined ? node : this._sanitizer(node)) as T;
  }

  private _checkLive(id: BlockId): void {
    if (!this._liveIds.has(id)) throw new Error(`Unknown block id: ${id}`);
  }

  private _must(id: BlockId): TargetEntry {
    const entry = this._entries.get(id);
    if (entry === undefined) throw new Error(`Unknown block id: ${id}`);
    return entry;
  }

  private _mint(): BlockId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._liveIds.add(id);
    return id;
  }
}
