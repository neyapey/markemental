import { HTMLTarget, NodeId } from "../api/html-target";
import { MarkdownRenderer } from "../api/markdown-renderer";
import type { ParseFragment } from "../internal/fragments";
import { GFMState } from "../internal/parser-state";
import { appendInline } from "../internal/parser/inline";
import { parseTableAlignment, splitTableRow, type TableAlignment } from "../internal/parser/blocks";
import { ListStack, renderLeafBlock } from "../internal/render-shared";
import type { CommonMarkRendererConfig } from "./commonmark";

/**
 * Renderer for GitHub Flavored Markdown.
 *
 * @remarks
 * Supports CommonMark blocks and inlines plus GFM tables and strikethrough.
 * Tables commit at the delimiter row and stream one row at a time; column
 * widths come from the header row, short rows are padded, and extra cells
 * on wide rows are kept as unaligned cells.
 *
 * Standalone: shares internal helpers with `CommonMarkRenderer`, but
 * extends nothing flavor-specific.
 *
 * @public
 */
export class GFMRenderer implements MarkdownRenderer<GFMRendererConfig> {
  private _target: HTMLTarget;
  private _config: GFMRendererConfig;
  private _state: GFMState;
  private _lists: ListStack;
  private _table: {
    scope: HTMLTarget;
    body: NodeId;
    aligns: Array<TableAlignment | null>;
    width: number;
  } | null = null;

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - GFM rendering config.
   */
  constructor(target: HTMLTarget, config: GFMRendererConfig = {}) {
    this._target = target;
    this._config = config;
    this._state = new GFMState((fragment) => this._applyFragment(fragment));
    this._lists = new ListStack(target, true);
  }

  /**
   * Target receiving committed output.
   */
  get target(): HTMLTarget {
    return this._target;
  }

  /**
   * Config applying to subsequent commits.
   */
  get config(): GFMRendererConfig {
    return this._config;
  }

  /**
   * Feed one source line; completed output is written to the target.
   *
   * @param line - Next source line, without its line break.
   */
  writeLine(line: string): void {
    this._state.addLine(line);
  }

  /**
   * Write the buffered remainder and settle the target.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  async flush(): Promise<void> {
    this._state.flush();
    await this._target.flush();
  }

  /**
   * Point the renderer at another target. Open lists and tables drain
   * into the previous target; only newly opened blocks go to the new one.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: HTMLTarget): void {
    this._target = target;
    this._lists.setTarget(target);
  }

  /**
   * Replace the renderer config; applies to subsequent writes.
   *
   * @param config - Next config.
   */
  setConfig(config: GFMRendererConfig): void {
    this._config = config;
  }

  private _applyFragment(fragment: ParseFragment): void {
    switch (fragment.kind) {
      case "block":
        renderLeafBlock(this._target, fragment.block, true);
        break;
      case "listStart":
        this._lists.openList(fragment.ordered);
        break;
      case "listItem":
        this._lists.addItem(fragment.text);
        break;
      case "listEnd":
        this._lists.closeList();
        break;
      case "tableHead":
        this._applyTableHead(fragment.headLine, fragment.delimLine);
        break;
      case "tableRow":
        this._applyTableRow(fragment.line);
        break;
      case "tableEnd":
        this._applyTableEnd();
        break;
    }
  }

  /**
   * Commit the table with its header; body rows stream in afterwards.
   *
   * @param headLine - Raw header row line.
   * @param delimLine - Delimiter row line carrying column alignment.
   */
  private _applyTableHead(headLine: string, delimLine: string): void {
    // The open table binds its target, so rows drain into it even across
    // a mid-stream retarget.
    const scope = this._target;
    const header = splitTableRow(headLine);
    const aligns = splitTableRow(delimLine).map(parseTableAlignment);
    const width = header.length;
    const table = scope.createElement("table");
    const head = scope.createElement("thead");
    const headRow = scope.createElement("tr");
    for (let col = 0; col < width; col++) {
      const align = aligns[col] ?? null;
      const cell = scope.createElement("th", align === null ? {} : { align });
      appendInline(scope, cell, header[col] ?? "", true);
      scope.appendChild(headRow, cell);
    }
    scope.appendChild(head, headRow);
    scope.appendChild(table, head);
    const body = scope.createElement("tbody");
    scope.appendChild(table, body);
    scope.appendChild(null, table);
    this._table = { scope, body, aligns, width };
  }

  /**
   * Append one body row to the open table.
   *
   * @param line - Raw body row line.
   */
  private _applyTableRow(line: string): void {
    const table = this._table;
    if (table === null) return;
    const scope = table.scope;
    const cells = splitTableRow(line);
    const row = scope.createElement("tr");
    for (let col = 0; col < table.width; col++) {
      const align = table.aligns[col] ?? null;
      const cell = scope.createElement("td", align === null ? {} : { align });
      appendInline(scope, cell, cells[col] ?? "", true);
      scope.appendChild(row, cell);
    }
    for (let col = table.width; col < cells.length; col++) {
      const cell = scope.createElement("td");
      appendInline(scope, cell, cells[col] as string, true);
      scope.appendChild(row, cell);
    }
    scope.appendChild(table.body, row);
  }

  /**
   * Close the open table.
   */
  private _applyTableEnd(): void {
    this._table = null;
  }
}

/**
 * Config for {@link GFMRenderer}.
 *
 * @public
 */
export type GFMRendererConfig = CommonMarkRendererConfig;
