import { HTMLTarget } from "./html-target";

/**
 * Incremental markdown renderer: consumes lines, updates a target.
 *
 * @remarks
 * A renderer holds whatever parse state it needs and writes finished
 * output to its target as input completes. `Config` is the renderer's own
 * config type (for example `GFMRendererConfig`); there is no shared base.
 *
 * Implement this interface to plug in your own renderer, hand-written or a
 * third-party adapter. The constructor is yours; the pipeline wires the
 * target through {@link MarkdownRenderer.setTarget}.
 *
 * Sanitization is the renderer's job: the target creates exactly the tags
 * and attributes it is told to, so a renderer that passes untrusted input
 * through (raw HTML, link targets) must filter it before calling the
 * target.
 *
 * @public
 */
export interface MarkdownRenderer<Config> {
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
   * target; subsequent commits go to the new one.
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
