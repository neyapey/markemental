import { parseHTML } from "linkedom";
import type { DOMDocumentLike, DOMNodeLike, RAF } from "../src/index";

/** linkedom-backed DOM fixture. linkedom's nodes satisfy the DOM-like
 * interfaces with no adapter. */
export function makeTestDom(): { document: DOMDocumentLike; target: DOMNodeLike; html: () => string } {
  const { document } = parseHTML("<div></div>");
  const target = document.querySelector("div");
  if (!target) throw new Error("test setup failed");
  return {
    document,
    target,
    html: () => target.innerHTML,
  };
}

/** One document with independent containers, for multi-target tests. */
export function makeTestDocument(): {
  document: DOMDocumentLike;
  container: () => { node: DOMNodeLike; html: () => string };
} {
  const { document } = parseHTML("<div></div>");
  return {
    document,
    container: () => {
      const node = document.createElement("div");
      return { node, html: () => (node as unknown as { innerHTML: string }).innerHTML };
    },
  };
}

/** Controllable requestAnimationFrame stand-in. */
export function makeTestRaf(): { raf: RAF; runFrames: () => void; pendingFrames: () => number } {
  const callbacks: Array<(time: number) => void> = [];
  return {
    raf: (callback) => {
      callbacks.push(callback);
      return callbacks.length;
    },
    runFrames: () => {
      const pending = callbacks.splice(0, callbacks.length);
      for (const callback of pending) callback(0);
    },
    pendingFrames: () => callbacks.length,
  };
}

/** Write every chunk through a stream, then close it. */
export async function writeAll(stream: WritableStream<string>, chunks: string[]): Promise<void> {
  const writer = stream.getWriter();
  try {
    for (const chunk of chunks) await writer.write(chunk);
    await writer.close();
  } finally {
    writer.releaseLock();
  }
}

/** Minimal pull-driven ReadableStream over a fixed chunk array. */
export function chunkStream(chunks: string[]): ReadableStream<string> {
  let i = 0;
  return new ReadableStream<string>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(chunks[i++] as string);
      else controller.close();
    },
  });
}
