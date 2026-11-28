import { HTMLTarget } from "./html-target";

/**
 * Incremental markdown rendering pipeline.
 *
 * @remarks
 * A pipeline is a `WritableStream` of markdown text: write unicode string
 * chunks in any sizes and complete blocks render to the target as they
 * arrive. Closing the stream renders the trailing remainder. The pipeline
 * chunks writes into lines itself; writes after close reject with the
 * platform's native closed-stream error, and non-string chunks reject with
 * a `TypeError`. Aborting discards the buffered remainder without
 * rendering it.
 *
 * @public
 */
export interface MarkdownPipeline<Config = unknown> extends WritableStream<string> {
  /**
   * Reuse this pipeline for another target: subsequent commits go there.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: HTMLTarget): void;
  /**
   * Update the renderer config on the fly. Applies to subsequent commits.
   *
   * @param config - Next config.
   */
  setConfig(config: Config): void;
}
