import { HTMLTarget } from "./target";

/**
 * Incremental markdown renderer: consumes lines, updates a target.
 *
 * @remarks
 * Implement this interface to plug in your own renderer, hand-written or a
 * third-party adapter. The constructor is yours; hand the instance to
 * {@link MarkdownStream}, which feeds it lines. Consult the full
 * documentation for more details.
 *
 * @public
 */
export interface MarkdownRenderer<Config> {
  /**
   * Target receiving committed output.
   */
  readonly target: HTMLTarget;
  /**
   * Config applying to subsequent commits.
   */
  readonly config: Config;
  /**
   * Feed one complete line to the renderer.
   *
   * @param line - Next source line, without its line break. The renderer
   * buffers what it needs and writes completed output to its target.
   */
  writeLine(line: string): void;
  /**
   * Flush buffered partial state to the target and settle it.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  flush(): Promise<void>;
  /**
   * Point the renderer at another target. Queued updates stay with the old
   * target; subsequent commits go to the new one. Constructs already open
   * (lists, tables) drain into the old target — the only split that keeps
   * document structure intact — and only newly opened blocks bind the new
   * one.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: HTMLTarget): void;
  /**
   * Replace the renderer config. Applies to subsequent commits; output
   * already committed is left alone.
   *
   * @param config - Next config.
   */
  setConfig(config: Config): void;
}
