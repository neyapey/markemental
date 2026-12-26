/**
 * Leaf block constructs recognized by the block parser.
 *
 * @remarks
 * Internal to the built-in renderers: the public renderer interface consumes
 * lines, and each renderer is free to parse them however it wants. Quotes,
 * lists, and tables are containers, not blocks: they stream as fragments
 * (see ParseFragment).
 *
 * @internal
 */
export type BlockKind = "heading" | "paragraph" | "fence" | "code" | "rule" | "html";

/**
 * A parsed leaf block.
 *
 * @internal
 */
export interface Block {
  /** What kind of block this is. */
  kind: BlockKind;
  /**
   * Block content lines with markers stripped: `#` prefixes for headings,
   * fence lines for fenced code, and container prefixes for everything.
   * Paragraph lines keep their text (leading container indentation removed).
   */
  lines: string[];
  /** Heading level (1-6) for `"heading"` blocks. */
  level?: number;
  /** Fence info string for `"fence"` blocks, when present. */
  language?: string;
  /** Task list marker state for a list item's first paragraph. */
  task?: { checked: boolean };
}
