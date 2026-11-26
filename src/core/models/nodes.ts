/**
 * Inline content: the runs inside a paragraph, heading, quote, list item, or
 * table cell.
 *
 * @remarks
 * Flavor-agnostic: every markdown renderer in this library produces these
 * nodes, and every target consumes them. `strikethrough` only appears when
 * the renderer enables GFM inlines.
 *
 * @public
 */
export type InlineNode =
  /** Plain text run. */
  | { kind: "text"; text: string }
  /** Strong emphasis (`**x**`, `__x__`). */
  | { kind: "strong"; children: InlineNode[] }
  /** Emphasis (`*x*`, `_x_`). */
  | { kind: "em"; children: InlineNode[] }
  /** Inline code span. */
  | { kind: "code"; text: string }
  /** Link; `children` is the parsed label. */
  | { kind: "link"; href: string; children: InlineNode[] }
  /** Image; `alt` is the raw label text. */
  | { kind: "image"; src: string; alt: string }
  /** GFM strikethrough (`~~x~~`). */
  | { kind: "strikethrough"; children: InlineNode[] }
  /** Hard line break. */
  | { kind: "break" };

/**
 * Heading level (1-6).
 *
 * @public
 */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Table column alignment.
 *
 * @public
 */
export type ColumnAlignment = "left" | "center" | "right";

/**
 * One table cell: parsed inline content plus alignment.
 *
 * @public
 */
export interface TableCell {
  /** Cell content. */
  inlines: InlineNode[];
  /** Column alignment, or null for none. */
  align: ColumnAlignment | null;
}

/**
 * A top-level block committed to a target.
 *
 * @remarks
 * Containers (`list`, `table`) commit empty and grow through
 * `appendChild`: list items (and nested lists) stream into lists, body rows
 * stream into tables. A table carries its header; the body starts empty.
 *
 * @public
 */
export type BlockNode =
  /** Paragraph. */
  | { kind: "paragraph"; inlines: InlineNode[] }
  /** ATX heading. */
  | { kind: "heading"; level: HeadingLevel; inlines: InlineNode[] }
  /** Fenced code block; `text` carries the trailing newline. */
  | { kind: "codeBlock"; language?: string; text: string }
  /** Single-paragraph quote. */
  | { kind: "quote"; inlines: InlineNode[] }
  /** Thematic break. */
  | { kind: "thematicBreak" }
  /** List container; items arrive via `appendChild`. */
  | { kind: "list"; ordered: boolean }
  /** Table with header; body rows arrive via `appendChild`. */
  | { kind: "table"; head: TableCell[] };

/**
 * A child appended inside a container block.
 *
 * @remarks
 * `list` nests inside a `listItem`; `listItem` and `tableRow` stream into
 * their parent container as lines arrive.
 *
 * @public
 */
export type ChildNode =
  /** List item. */
  | { kind: "listItem"; inlines: InlineNode[] }
  /** Nested list inside a list item. */
  | { kind: "list"; ordered: boolean }
  /** Table body row. */
  | { kind: "tableRow"; cells: TableCell[] };
