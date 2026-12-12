import { HTMLTarget, NodeId } from "../api/target";
import { MarkdownRenderer } from "../api/renderer";
import type { ParseFragment } from "./internal/fragments";
import { GFMState } from "./internal/parser-state";
import { appendInline } from "./internal/parser/inline";
import { parseTableAlignment, splitTableRow, type TableAlignment } from "./internal/parser/blocks";
import { ListStack, renderLeafBlock } from "./internal/render-shared";
import type { CommonMarkRendererConfig } from "./commonmark";

/**
 * Renderer for GitHub Flavored Markdown.
 *
 * @remarks
 * Supports CommonMark blocks and inlines plus GFM tables and strikethrough.
 *
 * Standalone: shares internal helpers with `CommonMarkRenderer`, but
 * extends nothing flavor-specific. Consult the full documentation for
 * more details.
 *
 * @public
 */
export class GFMRenderer implements MarkdownRenderer<GFMRendererConfig> {
  #target: HTMLTarget;
  #config: GFMRendererConfig;
  #state: GFMState;
  #lists: ListStack;
  #table: {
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
    this.#target = target;
    this.#config = config;
    this.#state = new GFMState((fragment) => this.#applyFragment(fragment));
    this.#lists = new ListStack(target, true);
  }

  /**
   * Target receiving committed output.
   */
  get target(): HTMLTarget {
    return this.#target;
  }

  /**
   * Config applying to subsequent commits.
   */
  get config(): GFMRendererConfig {
    return this.#config;
  }

  /**
   * Feed one source line; completed output is written to the target.
   *
   * @param line - Next source line, without its line break.
   */
  writeLine(line: string): void {
    this.#target.batch(() => this.#state.addLine(line));
  }

  /**
   * Feed several source lines in one target batch.
   *
   * @param lines - Next source lines, each without its line break.
   */
  writeLines(lines: string[]): void {
    this.#target.batch(() => {
      for (const line of lines) this.#state.addLine(line);
    });
  }

  /**
   * Write the buffered remainder and settle the target.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  async flush(): Promise<void> {
    this.#target.batch(() => this.#state.flush());
    await this.#target.flush();
  }

  /**
   * Replace the renderer config; applies to subsequent writes.
   *
   * @param config - Next config.
   */
  setConfig(config: GFMRendererConfig): void {
    this.#config = config;
  }

  #applyFragment(fragment: ParseFragment): void {
    switch (fragment.kind) {
      case "block":
        renderLeafBlock(this.#target, fragment.block, true);
        break;
      case "listStart":
        this.#lists.openList(fragment.ordered);
        break;
      case "listItem":
        this.#lists.addItem(fragment.text);
        break;
      case "listEnd":
        this.#lists.closeList();
        break;
      case "tableHead":
        this.#applyTableHead(fragment.headLine, fragment.delimLine);
        break;
      case "tableRow":
        this.#applyTableRow(fragment.line);
        break;
      case "tableEnd":
        this.#applyTableEnd();
        break;
    }
  }

  /**
   * Commit the table with its header; body rows stream in afterwards.
   *
   * @param headLine - Raw header row line.
   * @param delimLine - Delimiter row line carrying column alignment.
   */
  #applyTableHead(headLine: string, delimLine: string): void {
    const scope = this.#target;
    const header = splitTableRow(headLine);
    const aligns = splitTableRow(delimLine).map(parseTableAlignment);
    const width = header.length;
    const table = scope.appendEmpty(null, "table");
    const head = scope.appendEmpty(table, "thead");
    const headRow = scope.appendEmpty(head, "tr");
    for (let col = 0; col < width; col++) {
      const align = aligns[col] ?? null;
      const cell = scope.appendEmpty(headRow, "th", align === null ? {} : { align });
      appendInline(scope, cell, header[col] ?? "", true);
    }
    const body = scope.appendEmpty(table, "tbody");
    this.#table = { body, aligns, width };
  }

  /**
   * Append one body row to the open table.
   *
   * @param line - Raw body row line.
   */
  #applyTableRow(line: string): void {
    const table = this.#table;
    if (table === null) return;
    const scope = this.#target;
    const cells = splitTableRow(line);
    const row = scope.appendEmpty(table.body, "tr");
    for (let col = 0; col < table.width; col++) {
      const align = table.aligns[col] ?? null;
      const cell = scope.appendEmpty(row, "td", align === null ? {} : { align });
      appendInline(scope, cell, cells[col] ?? "", true);
    }
    for (let col = table.width; col < cells.length; col++) {
      const cell = scope.appendEmpty(row, "td");
      appendInline(scope, cell, cells[col] as string, true);
    }
  }

  /**
   * Close the open table.
   */
  #applyTableEnd(): void {
    this.#table = null;
  }
}

/**
 * Config for {@link GFMRenderer}.
 *
 * @public
 */
export type GFMRendererConfig = CommonMarkRendererConfig;
