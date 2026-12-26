import { HTMLTarget } from "../api/target";
import { MarkdownRenderer } from "../api/renderer";
import { GFMState } from "./internal/parser-state";
import { FragmentApplier } from "./internal/render-shared";
import { createSanitizerPolicy, type SanitizerPolicy } from "./internal/sanitizer";
import type { SanitizerConfig } from "./sanitizer";

/**
 * Renderer for GitHub Flavored Markdown.
 *
 * @remarks
 * Supports CommonMark blocks and inlines plus GFM tables, task list items,
 * strikethrough, and extended autolinks.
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
  #policy: SanitizerPolicy;
  #state: GFMState;
  #apply: FragmentApplier;

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - GFM rendering config.
   */
  constructor(target: HTMLTarget, config: GFMRendererConfig = {}) {
    this.#target = target;
    this.#config = config;
    this.#policy = createSanitizerPolicy(config.sanitizer, true);
    this.#apply = new FragmentApplier(
      target,
      true,
      (label) => this.#state.getRef(label),
      this.#policy,
    );
    this.#state = new GFMState(
      (fragment) => this.#apply.apply(fragment),
      () => this.#policy.mode,
    );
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
    this.#apply.release();
  }

  /**
   * Replace the renderer config; applies to subsequent writes.
   *
   * @param config - Next config.
   */
  setConfig(config: GFMRendererConfig): void {
    this.#config = config;
    this.#policy = createSanitizerPolicy(config.sanitizer, true);
    this.#apply.setSanitizer(this.#policy);
  }
}

/**
 * Config for {@link GFMRenderer}.
 *
 * @public
 */
export interface GFMRendererConfig {
  /** Raw HTML and URL sanitization options. */
  sanitizer?: SanitizerConfig;
}
