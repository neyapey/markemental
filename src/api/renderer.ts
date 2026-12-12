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
   * Feed several complete lines at once. The stream calls this only when a
   * chunk holds more than one complete line and the renderer offers it;
   * otherwise it loops {@link MarkdownRenderer.writeLine}. Must equal
   * sequential `writeLine` calls observably, except batching may be coarser
   * (one target batch around the whole delivery). Never a parsing contract:
   * chunking is transport luck, so correctness must not depend on it.
   *
   * @param lines - Next source lines, each without its line break.
   */
  writeLines?(lines: string[]): void;
  /**
   * Flush buffered partial state to the target and settle it.
   *
   * @returns A promise that resolves once all output has landed in the target.
   */
  flush(): Promise<void>;
  /**
   * Replace the renderer config. Applies to subsequent commits; output
   * already committed is left alone.
   *
   * @param config - Next config.
   */
  setConfig(config: Config): void;
}
