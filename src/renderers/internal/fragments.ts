import { Block } from "./block";

/**
 * Structural piece of a document emitted as lines are parsed.
 *
 * @remarks
 * Whole leaf blocks (headings, paragraphs, fences, quotes, rules) arrive as
 * single `block` fragments once complete. Lists stream: an opening fragment
 * commits the container, one fragment per item follows, and a closing
 * fragment ends it. Tables stream the same way (head, rows, end), but only
 * the GFM parser state emits those; the CommonMark one never does.
 *
 * @internal
 */
export type ParseFragment =
  | { kind: "block"; block: Block }
  | { kind: "listStart"; ordered: boolean }
  | { kind: "listItem"; text: string }
  | { kind: "listEnd" }
  | { kind: "tableHead"; headLine: string; delimLine: string }
  | { kind: "tableRow"; line: string }
  | { kind: "tableEnd" };
