import { DOMDocumentLike, DOMNodeLike } from "../core/contracts/dom-like";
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
 * Target that applies AST updates to a DOM container synchronously.
 *
 * @remarks
 * Internal implementation behind `createDOMTarget`. Wraps an externally
 * provided container node from a real or simulated DOM.
 *
 * @internal
 */
export class DOMTarget implements Target {
  private _container: DOMNodeLike;
  private _doc: DOMDocumentLike;
  private _sanitizer: BlockSanitizer | undefined;
  private _entries = new Map<BlockId, TargetEntry>();
  private _nextId = 0;

  /**
   * @param targetNode - Container node receiving rendered output.
   * @param document - Document used to create nodes.
   * @param sanitizer - Optional sanitizer applied to every committed node.
   */
  constructor(targetNode: DOMNodeLike, document: DOMDocumentLike, sanitizer?: BlockSanitizer) {
    this._container = targetNode;
    this._doc = document;
    this._sanitizer = sanitizer;
  }

  /**
   * Append a new top-level block immediately.
   *
   * @param block - Block to append.
   * @returns Id addressing the appended block.
   */
  appendBlock(block: BlockNode): BlockId {
    const clean = this._sanitize(block);
    const node = materializeBlock(this._doc, clean);
    this._container.appendChild(node);
    return this._store(node, this._container, childAttachPoint(node, clean));
  }

  /**
   * Update an existing block, keeping its id.
   *
   * @param id - Block to update.
   * @param block - Replacement content.
   */
  updateBlock(id: BlockId, block: BlockNode): void {
    const entry = this._must(id);
    const clean = this._sanitize(block);
    const fresh = materializeBlock(this._doc, clean);
    entry.parent.replaceChild(fresh, entry.node);
    entry.node = fresh;
    entry.attach = childAttachPoint(fresh, clean);
  }

  /**
   * Replace an existing block, retiring its id.
   *
   * @param id - Block to replace.
   * @param block - Replacement block.
   * @returns Id addressing the replacement.
   */
  replaceBlock(id: BlockId, block: BlockNode): BlockId {
    const entry = this._must(id);
    const clean = this._sanitize(block);
    const fresh = materializeBlock(this._doc, clean);
    entry.parent.replaceChild(fresh, entry.node);
    this._entries.delete(id);
    return this._store(fresh, entry.parent, childAttachPoint(fresh, clean));
  }

  /**
   * Append a child item inside a container block immediately.
   *
   * @param parentId - Container receiving the child.
   * @param child - Child to append.
   * @returns Id addressing the appended child.
   */
  appendChild(parentId: BlockId, child: ChildNode): BlockId {
    const parent = this._must(parentId);
    const node = materializeChild(this._doc, this._sanitize(child));
    parent.attach.appendChild(node);
    return this._store(node, parent.attach, node);
  }

  /**
   * Update an existing child item, keeping both ids.
   *
   * @param parentId - Container holding the child.
   * @param childId - Child to update.
   * @param child - Replacement content.
   */
  updateChild(parentId: BlockId, childId: BlockId, child: ChildNode): void {
    const parent = this._must(parentId);
    const entry = this._must(childId);
    if (entry.parent !== parent.attach) {
      throw new Error(`updateChild: ${childId} is not a child of ${parentId}`);
    }
    const fresh = materializeChild(this._doc, this._sanitize(child));
    entry.parent.replaceChild(fresh, entry.node);
    entry.node = fresh;
    entry.attach = fresh;
  }

  /**
   * Nothing to wait for: synchronous targets hold every update already.
   */
  flush(): void {}

  private _sanitize<T extends BlockNode | ChildNode>(node: T): T {
    return (this._sanitizer === undefined ? node : this._sanitizer(node)) as T;
  }

  private _must(id: BlockId): TargetEntry {
    const entry = this._entries.get(id);
    if (entry === undefined) throw new Error(`Unknown block id: ${id}`);
    return entry;
  }

  private _store(node: DOMNodeLike, parent: DOMNodeLike, attach: DOMNodeLike): BlockId {
    this._nextId += 1;
    const id = `n${this._nextId}`;
    this._entries.set(id, { node, parent, attach });
    return id;
  }
}
