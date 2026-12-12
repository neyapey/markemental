import {
  fenceCloses,
  hasOpenFence,
  isBlankLine,
  isRuleLine,
  isTableDelimiter,
  matchFence,
  matchHeading,
  matchListItem,
  matchQuote,
  splitBlocks,
  type ListItemMatch,
} from "./parser/blocks";
import type { ParseFragment } from "./fragments";

interface OpenFence {
  marker: string;
  length: number;
  openLine: string;
  content: string[];
}

interface ListFrame {
  ordered: boolean;
  indent: number;
}

/**
 * Shared incremental line-driven parser for block structure.
 *
 * @remarks
 * Internal base owned by the flavor states below. See SPEC.md §7
 * for buffering, holdback, and fragment rules. Truly private
 * state uses `#` like everywhere else; `protected` members stay
 * underscore-prefixed because `#` members cannot cross the
 * base/subclass boundary.
 *
 * @internal
 */
export class BlockParserState {
  protected _pending: string[] = [];
  #fence: OpenFence | null = null;
  #quote: string[] | null = null;
  #lists: ListFrame[] = [];

  /**
   * @param emit - Receives parse fragments in document order.
   */
  constructor(protected _emit: (fragment: ParseFragment) => void) {}

  /**
   * Feed one source line; completed fragments emit to the handler.
   *
   * @param line - Next source line, without its line break.
   */
  addLine(line: string): void {
    if (this._consumeFence(line)) return;
    if (this._consumeLists(line)) return;
    if (this._consumeQuote(line)) return;
    this._classify(line);
  }

  /**
   * Close every open context and emit the trailing remainder.
   */
  flush(): void {
    this.#closeLists();
    if (this.#quote !== null) {
      this._pending.push(...this.#quote);
      this.#quote = null;
    }
    if (this.#fence !== null) {
      this._pending.push(this.#fence.openLine, ...this.#fence.content);
      this.#fence = null;
    }
    this._takeAll();
  }

  /**
   * Feed a line to the open fence, if any.
   *
   * @param line - Next source line.
   * @returns True when the line was consumed.
   */
  protected _consumeFence(line: string): boolean {
    if (this.#fence === null) return false;
    if (fenceCloses(this.#fence, line)) {
      this._pending.push(this.#fence.openLine, ...this.#fence.content, line);
      this.#fence = null;
      this.#takeComplete();
    } else {
      this.#fence.content.push(line);
    }
    return true;
  }

  /**
   * Feed a line to the open lists, if any, closing and reprocessing when
   * the line is not an item.
   *
   * @param line - Next source line.
   * @returns True when the line was consumed or reprocessed.
   */
  protected _consumeLists(line: string): boolean {
    if (this.#lists.length === 0) return false;
    const item = matchListItem(line);
    if (item !== null) {
      this.#listItem(item);
      return true;
    }
    this.#closeLists();
    this.addLine(line);
    return true;
  }

  /**
   * Feed a line to the open quote, if any, dumping it back to pending when
   * the line does not continue the quote.
   *
   * @param line - Next source line.
   * @returns True when the line was consumed.
   */
  protected _consumeQuote(line: string): boolean {
    if (this.#quote === null) return false;
    if (matchQuote(line) !== null) {
      this.#quote.push(line);
      return true;
    }
    this._pending.push(...this.#quote);
    this.#quote = null;
    return false;
  }

  /**
   * Classify a line that continues no open context.
   *
   * @param line - Next source line.
   */
  protected _classify(line: string): void {
    if (isBlankLine(line)) {
      this._pending.push(line);
      return;
    }
    const fence = matchFence(line);
    if (fence !== null) {
      this._takeAll();
      this.#fence = { marker: fence.marker, length: fence.length, openLine: line, content: [] };
      return;
    }
    if (matchHeading(line) !== null || isRuleLine(line)) {
      this._takeAll();
      this._pending.push(line);
      return;
    }
    if (matchQuote(line) !== null) {
      this._takeAll();
      this.#quote = [line];
      return;
    }
    const item = matchListItem(line);
    if (item !== null) {
      this._takeAll();
      this.#listItem(item);
      return;
    }
    if (this._classifyPipe(line)) return;
    this._pending.push(line);
    this.#takeComplete();
  }

  /**
   * Classify a line that matches no CommonMark opener. The base parser has
   * no pipe syntax, so this never consumes; {@link GFMState} overrides it
   * to start table candidates.
   *
   * @param _line - Next source line.
   * @returns Always false here.
   */
  protected _classifyPipe(_line: string): boolean {
    return false;
  }

  #listItem(item: ListItemMatch): void {
    while (this.#lists.length > 0 && item.indent < (this.#lists[this.#lists.length - 1] as ListFrame).indent) {
      this.#lists.pop();
      this._emit({ kind: "listEnd" });
    }
    const top = this.#lists[this.#lists.length - 1];
    if (top && top.indent === item.indent && top.ordered === item.ordered) {
      this._emit({ kind: "listItem", text: item.text });
      return;
    }
    if (top && top.indent === item.indent) {
      this.#lists.pop();
      this._emit({ kind: "listEnd" });
    }
    this._emit({ kind: "listStart", ordered: item.ordered });
    this.#lists.push({ ordered: item.ordered, indent: item.indent });
    this._emit({ kind: "listItem", text: item.text });
  }

  #closeLists(): void {
    while (this.#lists.length > 0) {
      this.#lists.pop();
      this._emit({ kind: "listEnd" });
    }
  }

  #takeComplete(): void {
    // Drop separator blanks first: they carry no content, and trimming
    // guarantees the last block ends at the buffer end so the holdback slice
    // below keeps exactly that block's lines.
    let start = 0;
    let end = this._pending.length;
    while (start < end && isBlankLine(this._pending[start] as string)) start++;
    while (end > start && isBlankLine(this._pending[end - 1] as string)) end--;
    const trimmed = this._pending.slice(start, end);
    if (trimmed.length === 0) {
      this._pending = [];
      return;
    }
    if (hasOpenFence(trimmed)) return;
    const blocks = splitBlocks(trimmed);
    const last = blocks[blocks.length - 1];
    if (last === undefined) {
      this._pending = [];
      return;
    }
    this._pending = trimmed.slice(trimmed.length - last.sourceLineCount);
    for (const block of blocks.slice(0, -1)) this._emit({ kind: "block", block });
  }

  protected _takeAll(): void {
    const blocks = splitBlocks(this._pending);
    this._pending = [];
    for (const block of blocks) this._emit({ kind: "block", block });
  }
}

/**
 * Incremental line-driven parser for CommonMark structure.
 *
 * @remarks
 * The base behavior unchanged: tables are not recognized, so table-looking
 * lines stay plain paragraph text.
 *
 * @internal
 */
export class CommonMarkState extends BlockParserState {}

/**
 * Incremental line-driven parser for GFM structure.
 *
 * @remarks
 * Extends {@link BlockParserState} with tables and nothing else: a table
 * commits at the delimiter row and streams one fragment per row. All leaf
 * and list parsing is inherited unchanged.
 *
 * @internal
 */
export class GFMState extends BlockParserState {
  #tableOpen = false;
  #candidate: string | null = null;

  /**
   * Feed one source line; completed fragments emit to the handler.
   *
   * @param line - Next source line, without its line break.
   */
  override addLine(line: string): void {
    if (this._consumeFence(line)) return;
    if (this.#consumeTable(line)) return;
    if (this._consumeLists(line)) return;
    if (this._consumeQuote(line)) return;
    if (this.#consumeCandidate(line)) return;
    this._classify(line);
  }

  /**
   * Close every open context and emit the trailing remainder.
   */
  override flush(): void {
    if (this.#candidate !== null) {
      this._pending.push(this.#candidate);
      this.#candidate = null;
    }
    if (this.#tableOpen) {
      this._emit({ kind: "tableEnd" });
      this.#tableOpen = false;
    }
    super.flush();
  }

  /**
   * Feed a line to the open table, if any, closing and reprocessing when
   * the line is not a row.
   *
   * @param line - Next source line.
   * @returns True when the line was consumed or reprocessed.
   */
  #consumeTable(line: string): boolean {
    if (!this.#tableOpen) return false;
    if (!isBlankLine(line) && line.includes("|")) {
      this._emit({ kind: "tableRow", line });
      return true;
    }
    this._emit({ kind: "tableEnd" });
    this.#tableOpen = false;
    this.addLine(line);
    return true;
  }

  /**
   * Resolve a pending table header candidate against the next line.
   *
   * @param line - Next source line.
   * @returns True when a table opened.
   */
  #consumeCandidate(line: string): boolean {
    if (this.#candidate === null) return false;
    if (isTableDelimiter(line)) {
      this._emit({ kind: "tableHead", headLine: this.#candidate, delimLine: line });
      this.#candidate = null;
      this.#tableOpen = true;
      return true;
    }
    this._pending.push(this.#candidate);
    this.#candidate = null;
    return false;
  }

  /**
   * Start a table header candidate on pipe lines.
   *
   * @param line - Next source line.
   * @returns True when the line starts a candidate.
   */
  protected override _classifyPipe(line: string): boolean {
    if (!line.includes("|")) return false;
    this._takeAll();
    this.#candidate = line;
    return true;
  }
}
