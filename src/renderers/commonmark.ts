import { HTMLTarget } from "../api/target";
import { MarkdownRenderer } from "../api/renderer";
import type { ParseFragment } from "./internal/fragments";
import { CommonMarkState } from "./internal/parser-state";
import { ListStack, renderLeafBlock } from "./internal/render-shared";

/**
 * Renderer for CommonMark.
 *
 * @remarks
 * Constructed with its target and config. Feed it lines with
 * {@link CommonMarkRenderer.writeLine}; it holds its own parse state and
 * writes finished blocks to the target as they complete. An internal list
 * stack tracks open lists so items — including nested ones — append to
 * the right container as they arrive.
 *
 * The renderer never touches the DOM: it builds everything through the
 * write-only target, so the same renderer drives live pages, simulated
 * DOMs, and fully custom targets. It is standalone: GFM shares internal
 * helpers with it, but neither renderer extends the other.
 *
 * @public
 */
export class CommonMarkRenderer implements MarkdownRenderer<CommonMarkRendererConfig> {
  private _target: HTMLTarget;
  private _config: CommonMarkRendererConfig;
  private _state: CommonMarkState;
  private _lists: ListStack;

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - CommonMark rendering config.
   */
  constructor(target: HTMLTarget, config: CommonMarkRendererConfig = {}) {
    this._target = target;
    this._config = config;
    this._state = new CommonMarkState((fragment) => this._applyFragment(fragment));
    this._lists = new ListStack(target, false);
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
  get config(): CommonMarkRendererConfig {
    return this._config;
  }

  /**
   * Feed one source line; completed output is written to the target.
   *
   * @param line - Next source line, without its line break.
   */
  writeLine(line: string): void {
    this._target.batch(() => this._state.addLine(line));
  }

  /**
   * Write the buffered remainder and settle the target.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  async flush(): Promise<void> {
    this._target.batch(() => this._state.flush());
    await this._target.flush();
  }

  /**
   * Point the renderer at another target. Open lists drain into the
   * previous target; only newly opened blocks go to the new one.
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
  setConfig(config: CommonMarkRendererConfig): void {
    this._config = config;
  }

  private _applyFragment(fragment: ParseFragment): void {
    switch (fragment.kind) {
      case "block":
        renderLeafBlock(this._target, fragment.block, false);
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
      default:
        // Table fragments never reach CommonMark: CommonMarkState never
        // emits them.
        break;
    }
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
