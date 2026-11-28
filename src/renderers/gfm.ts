import { HTMLTarget, NodeId } from "../core/contracts/html-target";
import { MarkdownRenderer } from "../core/contracts/renderer";
import { CommonMarkRenderer, CommonMarkRendererConfig } from "./commonmark";
import { appendInline } from "./parser/inline";
import { GFMState, type ParseFragment } from "./renderer-state";
import { parseTableAlignment, splitTableRow, type TableAlignment } from "./parser/blocks";

/**
 * Renderer for GitHub Flavored Markdown.
 *
 * @remarks
 * Supports CommonMark blocks and inlines plus GFM tables and strikethrough.
 * Tables commit at the delimiter row and stream one row at a time; column
 * widths come from the header row, short rows are padded, and extra cells
 * on wide rows are kept as unaligned cells.
 *
 * @public
 */
export class GFMRenderer extends CommonMarkRenderer implements MarkdownRenderer<GFMRendererConfig> {
  private _table: { body: NodeId; aligns: Array<TableAlignment | null>; width: number } | null =
    null;

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - GFM rendering config.
   */
  constructor(target: HTMLTarget, config: GFMRendererConfig) {
    super(target, config);
  }

  /**
   * GFM-only inlines are enabled.
   *
   * @returns True.
   */
  protected override inlineGfm(): boolean {
    return true;
  }

  /**
   * Create the GFM parser state.
   *
   * @param emit - Receives parse fragments in document order.
   * @returns The state for this renderer.
   */
  protected override _createState(emit: (fragment: ParseFragment) => void): GFMState {
    return new GFMState(emit);
  }

  /**
   * Apply a fragment, handling tables here and delegating the rest.
   *
   * @param fragment - Fragment to apply.
   */
  protected override _applyFragment(fragment: ParseFragment): void {
    switch (fragment.kind) {
      case "tableHead":
        this._applyTableHead(fragment.headLine, fragment.delimLine);
        break;
      case "tableRow":
        this._applyTableRow(fragment.line);
        break;
      case "tableEnd":
        this._applyTableEnd();
        break;
      default:
        super._applyFragment(fragment);
        break;
    }
  }

  /**
   * Commit the table with its header; body rows stream in afterwards.
   *
   * @param headLine - Raw header row line.
   * @param delimLine - Delimiter row line carrying column alignment.
   */
  protected _applyTableHead(headLine: string, delimLine: string): void {
    const header = splitTableRow(headLine);
    const aligns = splitTableRow(delimLine).map(parseTableAlignment);
    const width = header.length;
    const table = this._target.createElement("table");
    const head = this._target.createElement("thead");
    const headRow = this._target.createElement("tr");
    for (let col = 0; col < width; col++) {
      const align = aligns[col] ?? null;
      const cell = this._target.createElement("th", align === null ? {} : { align });
      appendInline(this._target, cell, header[col] ?? "", true);
      this._target.appendChild(headRow, cell);
    }
    this._target.appendChild(head, headRow);
    this._target.appendChild(table, head);
    const body = this._target.createElement("tbody");
    this._target.appendChild(table, body);
    this._target.appendChild(null, table);
    this._table = { body, aligns, width };
  }

  /**
   * Append one body row to the open table.
   *
   * @param line - Raw body row line.
   */
  protected _applyTableRow(line: string): void {
    const table = this._table;
    if (table === null) return;
    const cells = splitTableRow(line);
    const row = this._target.createElement("tr");
    for (let col = 0; col < table.width; col++) {
      const align = table.aligns[col] ?? null;
      const cell = this._target.createElement("td", align === null ? {} : { align });
      appendInline(this._target, cell, cells[col] ?? "", true);
      this._target.appendChild(row, cell);
    }
    for (let col = table.width; col < cells.length; col++) {
      const cell = this._target.createElement("td");
      appendInline(this._target, cell, cells[col] as string, true);
      this._target.appendChild(row, cell);
    }
    this._target.appendChild(table.body, row);
  }

  /**
   * Close the open table.
   */
  protected _applyTableEnd(): void {
    this._table = null;
  }
}

/**
 * Config for {@link GFMRenderer}.
 *
 * @public
 */
export type GFMRendererConfig = CommonMarkRendererConfig;
