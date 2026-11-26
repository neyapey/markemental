import { BlockNode, ChildNode } from "../models/nodes";

/**
 * Opaque handle for a block or child committed to a target.
 *
 * @remarks
 * Ids are minted by the target: every `appendBlock`/`appendChild` returns a
 * fresh id, and `replaceBlock` retires the old id and returns a new one.
 * Never construct one by hand.
 *
 * @public
 */
export type BlockId = string;

/**
 * Sanitizes one node committed to a target.
 *
 * @remarks
 * Applied to every node as it commits: leaf blocks whole, tables and lists
 * piece by piece (container first, then rows and items).
 *
 * @param node - Node being committed.
 * @returns The node to commit to the target.
 *
 * @public
 */
export type BlockSanitizer = (node: BlockNode | ChildNode) => BlockNode | ChildNode;

/**
 * Destination for rendered output, addressed by block.
 *
 * @remarks
 * A target receives flavor-agnostic AST nodes from a renderer and applies
 * them: either to a live or simulated DOM, or anywhere else (a custom
 * target can collect, serialize, or forward them). Renderers stream:
 * containers commit first and children follow, so a target must accept
 * children for a block it already holds.
 *
 * Updating or replacing a container invalidates the ids of children
 * appended to it earlier; leaf updates keep every id stable.
 *
 * @public
 */
export interface Target {
  /**
   * Append a new top-level block (paragraph, heading, code block, list,
   * table).
   *
   * @param block - Block to append.
   * @returns Id addressing the appended block.
   */
  appendBlock(block: BlockNode): BlockId;
  /**
   * Update an existing block in place (for example streaming text into an
   * open paragraph or code block). The id stays valid.
   *
   * @param id - Block to update.
   * @param block - Replacement content.
   */
  updateBlock(id: BlockId, block: BlockNode): void;
  /**
   * Replace an existing block with a different block (for example a
   * paragraph becoming a heading, or a block becoming a table). The old id
   * is retired.
   *
   * @param id - Block to replace.
   * @param block - Replacement block.
   * @returns Id addressing the replacement.
   */
  replaceBlock(id: BlockId, block: BlockNode): BlockId;
  /**
   * Append a child item inside a container block (for example a list item
   * in a list, or a row in a table). The parent may itself be a child id:
   * nested lists append inside their parent item.
   *
   * @param parentId - Container receiving the child.
   * @param child - Child to append.
   * @returns Id addressing the appended child.
   */
  appendChild(parentId: BlockId, child: ChildNode): BlockId;
  /**
   * Update an existing child item inside a container block. Both ids stay
   * valid.
   *
   * @param parentId - Container holding the child.
   * @param childId - Child to update.
   * @param child - Replacement content.
   */
  updateChild(parentId: BlockId, childId: BlockId, child: ChildNode): void;
  /**
   * Wait for all committed updates to land.
   *
   * @returns Nothing for synchronous targets, or a promise that resolves
   * once every update has landed.
   */
  flush(): void | Promise<void>;
}
