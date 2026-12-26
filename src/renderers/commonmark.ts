import { HTMLTarget } from "../api/target";
import { MarkdownRenderer } from "../api/renderer";
import { CommonMarkState } from "./internal/parser-state";
import { FragmentApplier } from "./internal/render-shared";
import { createSanitizerPolicy, type SanitizerPolicy } from "./internal/sanitizer";
import type { SanitizerConfig } from "./sanitizer";

/**
 * Renderer for CommonMark.
 *
 * @remarks
 * Constructed with its target and config. Feed it lines with
 * {@link CommonMarkRenderer.writeLine}; it holds its own parse state and
 * writes finished blocks to the target as they complete. Containers —
 * quotes, lists, items — stream open content as it completes, while leaf
 * blocks hold back until more input or the stream flush decides them.
 *
 * The renderer never touches the DOM: it builds everything through the
 * write-only target, so the same renderer drives live pages, simulated
 * DOMs, and fully custom targets. It is standalone: GFM shares internal
 * helpers with it, but neither renderer extends the other.
 *
 * @public
 */
export class CommonMarkRenderer implements MarkdownRenderer<CommonMarkRendererConfig> {
  #target: HTMLTarget;
  #config: CommonMarkRendererConfig;
  #policy: SanitizerPolicy;
  #state: CommonMarkState;
  #apply: FragmentApplier;

  /**
   * @param target - Destination for rendered output, from `createDOMTarget`
   * or a custom `HTMLTarget` implementation.
   * @param config - CommonMark rendering config.
   */
  constructor(target: HTMLTarget, config: CommonMarkRendererConfig = {}) {
    this.#target = target;
    this.#config = config;
    this.#policy = createSanitizerPolicy(config.sanitizer, false);
    this.#apply = new FragmentApplier(
      target,
      false,
      (label) => this.#state.getRef(label),
      this.#policy,
    );
    this.#state = new CommonMarkState(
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
  get config(): CommonMarkRendererConfig {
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
  setConfig(config: CommonMarkRendererConfig): void {
    this.#config = config;
    this.#policy = createSanitizerPolicy(config.sanitizer, false);
    this.#apply.setSanitizer(this.#policy);
  }
}

/**
 * Config for {@link CommonMarkRenderer}.
 *
 * @public
 */
export interface CommonMarkRendererConfig {
  /** Raw HTML and URL sanitization options. */
  sanitizer?: SanitizerConfig;
}
