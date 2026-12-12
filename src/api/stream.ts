import { HTMLTarget } from "./target";
import { MarkdownRenderer } from "./renderer";

/**
 * Incremental markdown stream: a `WritableStream` of markdown text.
 *
 * @remarks
 * Write unicode string chunks in any sizes; the stream splits them into
 * lines itself and feeds them to its renderer, and complete blocks render
 * to the target as they arrive. When a chunk holds more than one complete
 * line and the renderer offers `writeLines`, the lines go over in one call;
 * otherwise they go line by line. Consult the full documentation for more
 * details.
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

  /**
   * @param renderer - Line-consuming renderer holding its own target and
   * parse state.
   */
  constructor(renderer: MarkdownRenderer<Config>) {
    let buffer = "";
    const writeLines = renderer.writeLines?.bind(renderer) ?? null;
    super({
      write: (chunk) => {
        if (typeof chunk !== "string") {
          throw new TypeError(`MarkdownStream chunks must be strings, received ${typeof chunk}`);
        }
        buffer += chunk;
        const lines: string[] = [];
        let rest = buffer;
        let at = rest.indexOf("\n");
        while (at !== -1) {
          lines.push(rest.slice(0, at).replace(/\r$/, ""));
          rest = rest.slice(at + 1);
          at = rest.indexOf("\n");
        }
        if (lines.length === 0) return;
        if (lines.length > 1 && writeLines !== null) writeLines(lines);
        else for (const line of lines) renderer.writeLine(line);
        buffer = rest;
      },
      close: () => {
        if (buffer !== "") {
          const rest = buffer.replace(/\r$/, "");
          buffer = "";
          renderer.writeLine(rest);
        }
        return renderer.flush();
      },
      abort: () => {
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
   * Update the renderer config on the fly. Applies to subsequent commits;
   * on a closed or aborted stream there are none left, so the call lands
   * on the dead renderer and changes nothing observable.
   *
   * @param config - Next config.
   */
  setConfig(config: Config): void {
    this._renderer.setConfig(config);
  }
}
