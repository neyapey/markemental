import { HTMLTarget } from "./target";
import { MarkdownRenderer } from "./renderer";

/**
 * `setTarget` or `setConfig` was called on a closed or aborted stream.
 * Carries the rejected action.
 *
 * @public
 */
export class ClosedStreamError extends Error {
  /** Action that was rejected. */
  readonly action: "setTarget" | "setConfig";

  /**
   * @param action - Action that was rejected.
   */
  constructor(action: "setTarget" | "setConfig") {
    super(`Cannot ${action} on a closed MarkdownStream`);
    this.name = "ClosedStreamError";
    this.action = action;
  }
}

/**
 * Incremental markdown stream: a `WritableStream` of markdown text.
 *
 * @remarks
 * Write unicode string chunks in any sizes; the stream splits them into
 * lines itself and feeds them to its renderer one at a time, and complete
 * blocks render to the target as they arrive. Consult the full
 * documentation for more details.
 *
 * Pass a built-in renderer (`GFMRenderer`, `CommonMarkRenderer`) or your
 * own `MarkdownRenderer` implementation, already pointed at a DOM target
 * from `createDOMTarget` or a custom `HTMLTarget`.
 *
 * @example
 * ```ts
 * const target = createDOMTarget({ document, container: document.getElementById("out")! });
 * const stream = new MarkdownStream(new GFMRenderer(target));
 * const writer = stream.getWriter();
 * await writer.write("# Hello\n");
 * await writer.close();
 * writer.releaseLock();
 * ```
 *
 * @public
 */
export class MarkdownStream<Config> extends WritableStream<string> {
  private _renderer: MarkdownRenderer<Config>;
  private _settled = false;

  /**
   * @param renderer - Line-consuming renderer holding its own target and
   * parse state.
   */
  constructor(renderer: MarkdownRenderer<Config>) {
    let buffer = "";
    super({
      write: (chunk) => {
        if (typeof chunk !== "string") {
          throw new TypeError(`MarkdownStream chunks must be strings, received ${typeof chunk}`);
        }
        buffer += chunk;
        let at = buffer.indexOf("\n");
        while (at !== -1) {
          renderer.writeLine(buffer.slice(0, at).replace(/\r$/, ""));
          buffer = buffer.slice(at + 1);
          at = buffer.indexOf("\n");
        }
      },
      close: () => {
        this._settled = true;
        if (buffer !== "") {
          const rest = buffer.replace(/\r$/, "");
          buffer = "";
          renderer.writeLine(rest);
        }
        return renderer.flush();
      },
      abort: () => {
        this._settled = true;
        buffer = "";
      },
    });
    this._renderer = renderer;
  }

  /**
   * Renderer this stream feeds lines to.
   */
  get renderer(): MarkdownRenderer<Config> {
    return this._renderer;
  }

  /**
   * Target the renderer commits to.
   */
  get target(): HTMLTarget {
    return this._renderer.target;
  }

  /**
   * Retarget this stream for another target: subsequent commits go there.
   *
   * @param target - Target receiving future output.
   * @throws {@link ClosedStreamError} when the stream is closed or
   * aborted: mutating a dead stream would silently act on a renderer the
   * caller has likely moved on from.
   */
  setTarget(target: HTMLTarget): void {
    this._assertOpen("setTarget");
    this._renderer.setTarget(target);
  }

  /**
   * Update the renderer config on the fly. Applies to subsequent commits.
   *
   * @param config - Next config.
   * @throws {@link ClosedStreamError} when the stream is closed or aborted.
   */
  setConfig(config: Config): void {
    this._assertOpen("setConfig");
    this._renderer.setConfig(config);
  }

  private _assertOpen(action: "setTarget" | "setConfig"): void {
    if (this._settled) {
      throw new ClosedStreamError(action);
    }
  }
}
