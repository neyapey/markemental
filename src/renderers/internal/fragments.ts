import { Block } from "./block";

/**
 * Horizontal alignment parsed from a table delimiter cell.
 *
 * @internal
 */
export type TableAlignment = "left" | "center" | "right" | null;

/**
 * Structural piece of a document emitted as lines are parsed.
 *
 * @remarks
 * Leaf blocks (headings, paragraphs, fences, code, rules) arrive as single
 * `block` fragments once complete. Containers stream: an opening fragment
 * commits the container, content fragments follow, and a closing fragment
 * ends it. `listLoose` flips a streaming list from tight to loose, asking
 * the renderer to correct already-committed items; `refDef` announces a
 * new reference definition so the renderer can re-resolve retained blocks.
 * Tables stream head/rows/end, but only the GFM parser state emits those;
 * the CommonMark one never does.
 *
 * @internal
 */
export type ParseFragment =
  | { kind: "block"; block: Block }
  | { kind: "quoteStart" }
  | { kind: "quoteEnd" }
  | { kind: "listStart"; ordered: boolean; start: number }
  | { kind: "listLoose" }
  | { kind: "listEnd" }
  | { kind: "itemStart" }
  | { kind: "itemEnd" }
  | { kind: "refDef"; label: string }
  | { kind: "tableHead"; header: string[]; aligns: TableAlignment[] }
  | { kind: "tableRow"; cells: string[] }
  | { kind: "tableEnd" };
