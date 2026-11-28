import { MarkdownPipeline } from "../core/contracts/pipeline";
import { MarkdownRenderer } from "../core/contracts/renderer";
import { HTMLTarget } from "../core/contracts/html-target";

/**
 * Create a streaming pipeline around any renderer and target.
 *
 * @remarks
 * The pipeline chunks whatever strings are written into lines and feeds
 * them to the renderer one at a time; the renderer owns its parse state
 * and commits finished output to the target. Closing the stream renders
 * the trailing remainder. Pass a built-in renderer (`GFMRenderer`,
 * `CommonMarkRenderer`) or your own `MarkdownRenderer` implementation,
 * and a DOM target from `createDOMTarget` or your own `HTMLTarget`.
 *
 * @param renderer - Line-consuming renderer holding its own parse state.
 * @param target - Destination the renderer commits to.
 * @returns A working pipeline.
 *
 * @example
 * ```ts
 * const target = createDOMTarget(document, document.getElementById("out")!);
 * const stream = createMarkdownStream(new GFMRenderer(target, {}), target);
 * const writer = stream.getWriter();
 * await writer.write("# Hello\n");
 * await writer.close();
 * writer.releaseLock();
 * ```
 *
 * @public
 */
export function createMarkdownStream<Config>(
  renderer: MarkdownRenderer<Config>,
  target: HTMLTarget,
): MarkdownPipeline<Config> {
  renderer.setTarget(target);
  let buffer = "";
  const stream = new WritableStream<string>({
    write(chunk) {
      if (typeof chunk !== "string") {
        throw new TypeError(`MarkdownPipeline chunks must be strings, received ${typeof chunk}`);
      }
      buffer += chunk;
      let at = buffer.indexOf("\n");
      while (at !== -1) {
        renderer.writeLine(buffer.slice(0, at).replace(/\r$/, ""));
        buffer = buffer.slice(at + 1);
        at = buffer.indexOf("\n");
      }
    },
    close() {
      if (buffer !== "") {
        const rest = buffer.replace(/\r$/, "");
        buffer = "";
        renderer.writeLine(rest);
      }
      return renderer.flush();
    },
  });
  const pipeline = stream as MarkdownPipeline<Config>;
  pipeline.setTarget = (next: HTMLTarget): void => {
    renderer.setTarget(next);
  };
  pipeline.setConfig = (next: Config): void => {
    renderer.setConfig(next);
  };
  return pipeline;
}
