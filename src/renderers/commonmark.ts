import { MarkdownRenderer } from "../core/contracts/renderer";
import { BlockId, Target } from "../core/contracts/target";
import { Block } from "../core/models/block";
import { BlockNode, ChildNode, HeadingLevel, InlineNode } from "../core/models/nodes";
import { CommonMarkState, type ParseFragment } from "./renderer-state";
import { parseInline, splitHardBreak } from "./parser/inline";

/** An open list waiting for more items (possibly nested). */
interface OpenListFrame {
  /** Committed list id items append to. */
  id: BlockId;
  /** Latest item; nested lists open inside it. Null until the first item. */
  currentItem: BlockId | null;
}

/**
 * Renderer for CommonMark.
 *
 * @remarks
 * Constructed with its target and config. Feed it lines with
 * {@link CommonMarkRenderer.writeLine}; it holds its own parse state and
 * commits finished blocks to the target as AST nodes as they complete. An
 * optional `sanitizer` post-processes every committed node. Open lists are
 * tracked on a stack so items — including nested ones — append to the
 * right container as they arrive.
 *
 * The renderer never touches the DOM: node creation belongs to the target,
 * so the same renderer drives live pages, simulated DOMs, and fully
 * custom targets.
 *
 * @public
 */
export class CommonMarkRenderer implements MarkdownRenderer<CommonMarkRendererConfig> {
  protected _target: Target;
  private _config: CommonMarkRendererConfig;
  private _state: CommonMarkState;
  private _open: OpenListFrame[] = [];

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `Target` implementation.
   * @param config - CommonMark rendering config.
   */
  constructor(target: Target, config: CommonMarkRendererConfig) {
    this._target = target;
    this._config = config;
    this._state = this._createState((fragment) => this._applyFragment(fragment));
  }

  /**
   * Feed one source line; completed output is committed to the target.
   *
   * @param line - Next source line, without its line break.
   */
  writeLine(line: string): void {
    this._state.addLine(line);
  }

  /**
   * Commit the buffered remainder and settle the target.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  async flush(): Promise<void> {
    this._state.flush();
    await this._target.flush();
  }

  /**
   * Point the renderer at another target; subsequent commits go there.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: Target): void {
    this._target = target;
  }

  /**
   * Replace the renderer config; applies to subsequent commits.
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
      case "block": {
        const node = this._sanitize<BlockNode>(this.renderBlock(fragment.block));
        this._target.appendBlock(node);
        break;
      }
      case "listStart": {
        const top = this._open[this._open.length - 1];
        const parent = top?.currentItem ?? null;
        const id =
          parent === null
            ? this._target.appendBlock(
                this._sanitize<BlockNode>({ kind: "list", ordered: fragment.ordered }),
              )
            : this._target.appendChild(
                parent,
                this._sanitize<ChildNode>({ kind: "list", ordered: fragment.ordered }),
              );
        this._open.push({ id, currentItem: null });
        break;
      }
      case "listItem": {
        const top = this._open[this._open.length - 1] as OpenListFrame;
        const item = this._target.appendChild(
          top.id,
          this._sanitize<ChildNode>({
            kind: "listItem",
            inlines: parseInline(fragment.text, this.inlineGfm()),
          }),
        );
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
   * Run the sanitizer over a node about to commit, when one is set.
   *
   * @param node - Node about to commit.
   * @returns The node to commit: sanitized, or untouched without a sanitizer.
   */
  protected _sanitize<T extends BlockNode | ChildNode>(node: T): T {
    const sanitizer = this._config.sanitizer;
    return (sanitizer === undefined ? node : sanitizer(node)) as T;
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
   * Convert one parsed block to an AST node.
   *
   * @param block - Parsed block to convert.
   * @returns The AST node to commit.
   */
  protected renderBlock(block: Block): BlockNode {
    switch (block.kind) {
      case "heading": {
        // MatchHeading guarantees 1-6.
        const level = (block.level ?? 1) as HeadingLevel;
        return { kind: "heading", level, inlines: this.joinInline(block.lines, " ") };
      }
      case "paragraph":
        return { kind: "paragraph", inlines: this.paragraphInlines(block.lines) };
      case "fence": {
        const text = block.lines.join("\n");
        return {
          kind: "codeBlock",
          language: block.language,
          text: text === "" ? "" : `${text}\n`,
        };
      }
      case "quote":
        return { kind: "quote", inlines: this.joinInline(block.lines, " ") };
      case "rule":
        return { kind: "thematicBreak" };
    }
  }

  /**
   * Parse paragraph lines to inlines, honoring two-space hard breaks.
   *
   * @param lines - Raw paragraph lines.
   * @returns Inline nodes in document order.
   */
  protected paragraphInlines(lines: string[]): InlineNode[] {
    const inlines: InlineNode[] = [];
    lines.forEach((line, at) => {
      const { text, hardBreak } = splitHardBreak(line);
      inlines.push(...parseInline(text, this.inlineGfm()));
      if (at < lines.length - 1) {
        inlines.push(hardBreak ? { kind: "break" } : { kind: "text", text: " " });
      }
    });
    return inlines;
  }

  private joinInline(lines: string[], join: string): InlineNode[] {
    const inlines: InlineNode[] = [];
    lines.forEach((line, at) => {
      if (at > 0) inlines.push({ kind: "text", text: join });
      inlines.push(...parseInline(line, this.inlineGfm()));
    });
    return inlines;
  }
}

/**
 * Sanitizes one node committed to the target.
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
 * Config for {@link CommonMarkRenderer}.
 *
 * @public
 */
export type CommonMarkRendererConfig = {
  /**
   * Optional sanitizer applied to every node committed to the target.
   */
  sanitizer?: BlockSanitizer;
};
