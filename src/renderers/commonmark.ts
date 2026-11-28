import { HTMLTarget, NodeId } from "../core/contracts/html-target";
import { MarkdownRenderer } from "../core/contracts/renderer";
import { Block } from "../core/models/block";
import { CommonMarkState, type ParseFragment } from "./renderer-state";
import { appendInline, splitHardBreak } from "./parser/inline";

/** An open list waiting for more items (possibly nested). */
interface OpenListFrame {
  /** Committed list id items append to. */
  id: NodeId;
  /** Latest item; nested lists open inside it. Null until the first item. */
  currentItem: NodeId | null;
}

/**
 * Renderer for CommonMark.
 *
 * @remarks
 * Constructed with its target and config. Feed it lines with
 * {@link CommonMarkRenderer.writeLine}; it holds its own parse state and
 * writes finished blocks to the target as they complete. Open lists are
 * tracked on a stack so items — including nested ones — append to the
 * right container as they arrive.
 *
 * The renderer never touches the DOM: it builds everything through the
 * write-only target, so the same renderer drives live pages, simulated
 * DOMs, and fully custom targets.
 *
 * @public
 */
export class CommonMarkRenderer implements MarkdownRenderer<CommonMarkRendererConfig> {
  protected _target: HTMLTarget;
  private _config: CommonMarkRendererConfig;
  private _state: CommonMarkState;
  private _open: OpenListFrame[] = [];

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - CommonMark rendering config.
   */
  constructor(target: HTMLTarget, config: CommonMarkRendererConfig) {
    this._target = target;
    this._config = config;
    this._state = this._createState((fragment) => this._applyFragment(fragment));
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
   * Point the renderer at another target; subsequent writes go there.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: HTMLTarget): void {
    this._target = target;
  }

  /**
   * Replace the renderer config; applies to subsequent writes.
   *
   * @param config - Next config.
   */
  setConfig(config: CommonMarkRendererConfig): void {
    this._config = config;
  }

  /**
   * Create the parser state. Overridden by `GFMRenderer` to parse
   * tables.
   *
   * @param emit - Receives parse fragments in document order.
   * @returns The state for this renderer.
   */
  protected _createState(emit: (fragment: ParseFragment) => void): CommonMarkState {
    return new CommonMarkState(emit);
  }

  protected _applyFragment(fragment: ParseFragment): void {
    switch (fragment.kind) {
      case "block":
        this.renderBlock(fragment.block);
        break;
      case "listStart": {
        const top = this._open[this._open.length - 1];
        const parent = top?.currentItem ?? null;
        const list = this._target.createElement(fragment.ordered ? "ol" : "ul");
        this._target.appendChild(parent, list);
        this._open.push({ id: list, currentItem: null });
        break;
      }
      case "listItem": {
        const top = this._open[this._open.length - 1] as OpenListFrame;
        const item = this._target.createElement("li");
        appendInline(this._target, item, fragment.text, this.inlineGfm());
        this._target.appendChild(top.id, item);
        top.currentItem = item;
        break;
      }
      case "listEnd":
        this._open.pop();
        break;
      default:
        // Table fragments never reach CommonMark: CommonMarkState never
        // emits them.
        break;
    }
  }

  /**
   * Whether GFM-only inlines are enabled. Always false here; overridden by
   * `GFMRenderer`.
   *
   * @returns False.
   */
  protected inlineGfm(): boolean {
    return false;
  }

  /**
   * Write one parsed block to the target.
   *
   * @param block - Parsed block to write.
   */
  protected renderBlock(block: Block): void {
    switch (block.kind) {
      case "heading": {
        const heading = this._target.createElement(`h${block.level ?? 1}`);
        this.appendJoinedLines(heading, block.lines);
        this._target.appendChild(null, heading);
        break;
      }
      case "paragraph": {
        const paragraph = this._target.createElement("p");
        this.appendParagraphLines(paragraph, block.lines);
        this._target.appendChild(null, paragraph);
        break;
      }
      case "fence": {
        const pre = this._target.createElement("pre");
        const code = this._target.createElement(
          "code",
          block.language === undefined ? {} : { class: `language-${block.language}` },
        );
        const text = block.lines.join("\n");
        this._target.appendChild(code, this._target.createTextNode(text === "" ? "" : `${text}\n`));
        this._target.appendChild(pre, code);
        this._target.appendChild(null, pre);
        break;
      }
      case "quote": {
        const quote = this._target.createElement("blockquote");
        const body = this._target.createElement("p");
        this.appendJoinedLines(body, block.lines);
        this._target.appendChild(quote, body);
        this._target.appendChild(null, quote);
        break;
      }
      case "rule":
        this._target.appendChild(null, this._target.createElement("hr"));
        break;
    }
  }

  /**
   * Write paragraph lines into a parent, honoring two-space hard breaks.
   *
   * @param parentId - Node the lines append to.
   * @param lines - Raw paragraph lines.
   */
  protected appendParagraphLines(parentId: NodeId, lines: string[]): void {
    lines.forEach((line, at) => {
      const { text, hardBreak } = splitHardBreak(line);
      appendInline(this._target, parentId, text, this.inlineGfm());
      if (at < lines.length - 1) {
        if (hardBreak) this._target.appendChild(parentId, this._target.createElement("br"));
        else this._target.appendChild(parentId, this._target.createTextNode(" "));
      }
    });
  }

  private appendJoinedLines(parentId: NodeId, lines: string[]): void {
    lines.forEach((line, at) => {
      if (at > 0) this._target.appendChild(parentId, this._target.createTextNode(" "));
      appendInline(this._target, parentId, line, this.inlineGfm());
    });
  }
}

/**
 * Config for {@link CommonMarkRenderer}.
 *
 * @remarks
 * Reserved for future renderer options.
 *
 * @public
 */
export type CommonMarkRendererConfig = Record<string, never>;
