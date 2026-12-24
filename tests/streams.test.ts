import { describe, expect, it } from "vitest";
import {
  CommonMarkRenderer,
  GFMRenderer,
  MarkdownStream,
  createCommonMarkStream,
  createDOMTarget,
  createGFMStream,
  type HTMLTarget,
  type MarkdownRenderer,
  type NodeId,
} from "../src/index";
import { chunkStream, makeTestDom, makeTestRaf, writeAll } from "./helpers";

/** Target decorator counting batch() calls. */
class BatchCountingTarget implements HTMLTarget {
  batches = 0;

  #inner: HTMLTarget;

  constructor(inner: HTMLTarget) {
    this.#inner = inner;
  }

  append(...args: Parameters<HTMLTarget["append"]>): NodeId {
    return this.#inner.append(...args);
  }

  appendEmpty(...args: Parameters<HTMLTarget["appendEmpty"]>): NodeId {
    return this.#inner.appendEmpty(...args);
  }

  appendText(...args: Parameters<HTMLTarget["appendText"]>): NodeId {
    return this.#inner.appendText(...args);
  }

  prepend(...args: Parameters<HTMLTarget["prepend"]>): NodeId {
    return this.#inner.prepend(...args);
  }

  prependEmpty(...args: Parameters<HTMLTarget["prependEmpty"]>): NodeId {
    return this.#inner.prependEmpty(...args);
  }

  replace(...args: Parameters<HTMLTarget["replace"]>): NodeId {
    return this.#inner.replace(...args);
  }

  replaceWithEmpty(...args: Parameters<HTMLTarget["replaceWithEmpty"]>): NodeId {
    return this.#inner.replaceWithEmpty(...args);
  }

  remove(...args: Parameters<HTMLTarget["remove"]>): void {
    return this.#inner.remove(...args);
  }

  batch<T>(fn: () => T): T {
    this.batches += 1;
    return this.#inner.batch(fn);
  }

  flush(...args: Parameters<HTMLTarget["flush"]>): void | Promise<void> {
    return this.#inner.flush(...args);
  }
}

/** Renderer that throws on one line, to pin the wedge contract. */
class ThrowingRenderer implements MarkdownRenderer<Record<string, never>> {
  #target: HTMLTarget;

  constructor(target: HTMLTarget) {
    this.#target = target;
  }

  get target(): HTMLTarget {
    return this.#target;
  }

  get config(): Record<string, never> {
    return {};
  }

  writeLine(line: string): void {
    if (line === "boom") throw new Error("boom");
  }

  writeLines(lines: string[]): void {
    for (const line of lines) this.writeLine(line);
  }

  async flush(): Promise<void> {
    await this.#target.flush();
  }

  setConfig(_config: Record<string, never>): void {}
}

describe("stream factories", () => {
  it("creates working WritableStream pipelines of every flavor", async () => {
    const cases = [createGFMStream, createCommonMarkStream] as const;
    for (const create of cases) {
      const { document, target, html } = makeTestDom();
      // Factories take an optional fourth raf argument; calling without it
      // selects the synchronous target.
      const stream = create({ container: target, document });
      expect(stream).toBeInstanceOf(WritableStream);
      expect(stream).toBeInstanceOf(MarkdownStream);
      await writeAll(stream, ["# Hi\n\nbody\n"]);
      expect(html()).toBe("<h1>Hi</h1><p>body</p>");
    }
  });

  it("renders piped readable streams", async () => {
    const { document, target, html } = makeTestDom();
    await chunkStream(["# Hi\n", "\nbody\n"]).pipeTo(createGFMStream({ container: target, document }));
    expect(html()).toBe("<h1>Hi</h1><p>body</p>");
  });
});

describe("stream lifecycle", () => {
  it("renders nothing when closed without writes", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), []);
    expect(html()).toBe("");
  });

  it("flushes a trailing partial line on close", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["# Hi"]);
    expect(html()).toBe("<h1>Hi</h1>");
  });

  it("splits lines across write boundaries", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["# a", "\n\n# ", "b\n"]);
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
  });

  it("rejects writes after close with the platform error", async () => {
    const { document, target } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# Hi\n");
    await writer.close();
    await expect(writer.write("more\n")).rejects.toThrow();
    writer.releaseLock();
  });

  it("discards the buffered remainder on abort", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n\n# b\n\npartial");
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
    await writer.abort(new Error("stop"));
    await expect(writer.closed).rejects.toThrow("stop");
    writer.releaseLock();
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
  });

  it("rejects non-string chunks", async () => {
    const { document, target } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await expect(writer.write(123 as unknown as string)).rejects.toThrow(TypeError);
    await expect(writer.closed).rejects.toThrow();
    writer.releaseLock();
  });
});

describe("incremental rendering", () => {
  it("renders complete blocks per write and holds back the partial line", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n\n# b\n\n# ");
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
    await writer.write("c\n");
    expect(html()).toBe("<h1>a</h1><h1>b</h1><h1>c</h1>");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<h1>a</h1><h1>b</h1><h1>c</h1>");
  });

  it("holds back an open fence until it closes and completes", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("```js\nconst x = 1;\n");
    expect(html()).toBe("");
    await writer.write("```\n\nnext\n");
    expect(html()).toBe('<pre><code class="language-js">const x = 1;\n</code></pre>');
    await writer.close();
    writer.releaseLock();
    expect(html()).toContain("<p>next</p>");
  });
});

describe("renderer config updates", () => {
  it("updates renderer config on the fly without disturbing the stream", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n\nb\n");
    expect(html()).toBe("<h1>a</h1>");
    stream.setConfig({});
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<h1>a</h1><p>b</p>");
  });
});

describe("frame-batched target", () => {
  it("batches DOM writes on animation frames", async () => {
    const { document, target, html } = makeTestDom();
    const { raf, runFrames, pendingFrames } = makeTestRaf();
    const stream = createGFMStream({ container: target, document, raf });
    const writer = stream.getWriter();
    await writer.write("# a\n\n# b\n\ntail\n");
    // Two complete blocks rendered but not yet attached.
    expect(html()).toBe("");
    expect(pendingFrames()).toBe(1);
    runFrames();
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
    const closed = writer.close();
    runFrames();
    await closed;
    writer.releaseLock();
    expect(html()).toBe("<h1>a</h1><h1>b</h1><p>tail</p>");
  });
});

describe("incremental tables", () => {
  it("commits the table at the delimiter row and streams rows with a lazy tbody", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("| a | b |\n|---|---|\n");
    expect(html()).toBe("<table><thead><tr><th>a</th><th>b</th></tr></thead></table>");
    await writer.write("| 1 | 2 |\n");
    expect(html()).toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead>" +
        "<tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
    );
    await writer.write("| 3 | 4 |\n");
    expect(html()).toContain("<td>3</td><td>4</td>");
    await writer.write("\nafter\n");
    expect(html()).not.toContain("after");
    await writer.close();
    writer.releaseLock();
    expect(html()).toContain("<p>after</p>");
  });

  it("treats table syntax as plain paragraph text under CommonMark", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createCommonMarkStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("| a | b |\n|---|---|\n| 1 | 2 |\n");
    expect(html()).toBe("");
    await writer.write("\ntail\n");
    expect(html()).toBe("<p>| a | b |\n|---|---|\n| 1 | 2 |</p>");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<p>| a | b |\n|---|---|\n| 1 | 2 |</p><p>tail</p>");
  });

  it("streams table rows across animation frames", async () => {
    const { document, target, html } = makeTestDom();
    const { raf, runFrames } = makeTestRaf();
    const stream = createGFMStream({ container: target, document, raf });
    const writer = stream.getWriter();
    await writer.write("| a |\n|---|\n");
    expect(html()).toBe("");
    runFrames();
    expect(html()).toContain("<table>");
    expect(html()).not.toContain("<tbody>");
    await writer.write("| 1 |\n");
    // Rows batch like every other update: nothing lands until the frame runs.
    expect(html()).not.toContain("<td>1</td>");
    runFrames();
    expect(html()).toContain("<tbody><tr><td>1</td></tr></tbody>");
    const closed = writer.close();
    runFrames();
    await closed;
    writer.releaseLock();
  });

  it("holds task checkboxes and extended autolinks until their paragraph completes", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("- [x] done\n");
    expect(html()).toBe("<ul><li></li></ul>");
    await writer.write("\n");
    expect(html()).toContain("<input type=\"checkbox\" disabled checked> done");
    await writer.close();
    writer.releaseLock();

    const auto = makeTestDom();
    const autoStream = createGFMStream({ container: auto.target, document: auto.document });
    const autoWriter = autoStream.getWriter();
    await autoWriter.write("www.example.com\n");
    expect(auto.html()).toBe("");
    await autoWriter.close();
    autoWriter.releaseLock();
    expect(auto.html()).toBe(
      "<p><a href=\"http://www.example.com\">www.example.com</a></p>",
    );
  });
});

describe("incremental lists", () => {
  it("commits list items as they arrive", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("- a\n");
    expect(html()).toBe("<ul><li></li></ul>");
    await writer.write("- b\n");
    expect(html()).toBe("<ul><li>a</li><li></li></ul>");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<ul><li>a</li><li>b</li></ul>");
  });

  it("keeps one loose list across a blank line", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["- a\n\n- b\n"]);
    expect(html()).toBe("<ul><li><p>a</p></li><li><p>b</p></li></ul>");
  });

  it("keeps nested lists open across a blank line", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["- a\n  - b\n\n- c\n"]);
    expect(html()).toBe("<ul><li><p>a</p><ul><li>b</li></ul></li><li><p>c</p></li></ul>");
  });
});

describe("nested lists", () => {
  it("nests indented items and returns on dedent", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("- a\n  - b\n");
    expect(html()).toBe("<ul><li>a<ul><li></li></ul></li></ul>");
    await writer.write("- c\n");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>");
  });

  it("nests ordered lists with mixed markers", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["- a\n  1. x\n  2. y\n- b\n"]);
    expect(html()).toBe("<ul><li>a<ol><li>x</li><li>y</li></ol></li><li>b</li></ul>");
  });
});

describe("stream and renderer accessors", () => {
  it("exposes the renderer, target, and config", async () => {
    const { document, target } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const renderer = new GFMRenderer(domTarget);
    const stream = new MarkdownStream(renderer);
    expect(stream.renderer).toBe(renderer);
    expect(stream.target).toBe(domTarget);
    expect(renderer.target).toBe(domTarget);
    expect(renderer.config).toEqual({});
    await writeAll(stream, ["# a\n"]);
  });
});

describe("batched line delivery", () => {
  const DOC = "# t\n\n- a\n- b\n\n| h |\n|---|\n| 1 |\n";
  const PER_LINE = ["# t\n", "\n", "- a\n", "- b\n", "\n", "| h |\n", "|---|\n", "| 1 |\n"];

  async function renderAll(chunks: string[]): Promise<string> {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), chunks);
    return html();
  }

  it("renders identical HTML however chunks split lines", async () => {
    const whole = await renderAll([DOC]);
    expect(await renderAll(PER_LINE)).toBe(whole);
    expect(await renderAll(["# t\n\n- ", "a\n- b\n\n| h |\n", "|---|\n| 1 |\n"])).toBe(whole);
    expect(whole).toContain("<table>");
  });

  it("coalesces multi-line chunks into fewer batches", async () => {
    async function run(chunks: string[]): Promise<{ html: string; batches: number }> {
      const { document, target, html } = makeTestDom();
      const counting = new BatchCountingTarget(createDOMTarget({ document, container: target }));
      await writeAll(new MarkdownStream(new GFMRenderer(counting)), chunks);
      return { html: html(), batches: counting.batches };
    }
    const one = await run([DOC]);
    const many = await run(PER_LINE);
    expect(one.html).toBe(many.html);
    expect(one.batches).toBe(2); // one delivery batch + close flush
    expect(many.batches).toBe(9); // one per line + close flush
  });

  it("wedges when the renderer throws", async () => {
    const { document, target } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const stream = new MarkdownStream(new ThrowingRenderer(domTarget));
    const writer = stream.getWriter();
    await expect(writer.write("a\nboom\nc\n")).rejects.toThrow("boom");
    await expect(writer.write("d\n")).rejects.toThrow("boom");
    writer.releaseLock();
  });
});

describe("renderer flush", () => {
  it("never duplicates output when flushed twice", async () => {
    for (const Renderer of [GFMRenderer, CommonMarkRenderer] as const) {
      const { document, target, html } = makeTestDom();
      const renderer = new Renderer(createDOMTarget({ document, container: target }));
      renderer.writeLines(["# t", "", "- a", "- b"]);
      await renderer.flush();
      const once = html();
      expect(once).toContain("<h1>t</h1>");
      expect(once).toContain("<li>b</li>");
      await renderer.flush();
      expect(html()).toBe(once);
    }
  });
});

describe("config after close", () => {
  it("silently accepts setConfig on a closed stream", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    await writeAll(stream, ["# a\n"]);
    expect(() => stream.setConfig({})).not.toThrow();
    expect(stream.renderer.config).toEqual({});
    expect(html()).toBe("<h1>a</h1>");
  });

  it("silently accepts setConfig on an aborted stream", async () => {
    const { document, target } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n");
    await writer.abort(new Error("stop"));
    writer.releaseLock();
    expect(() => stream.setConfig({})).not.toThrow();
  });
});
