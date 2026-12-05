import { describe, expect, it } from "vitest";
import {
  ClosedStreamError,
  GFMRenderer,
  MarkdownStream,
  createCommonMarkStream,
  createDOMTarget,
  createGFMStream,
  type HTMLTarget,
} from "../src/index";
import { chunkStream, makeTestDocument, makeTestDom, makeTestRaf, writeAll } from "./helpers";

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
    expect(html()).toBe("<h1>a</h1>");
    await writer.abort(new Error("stop"));
    await expect(writer.closed).rejects.toThrow("stop");
    writer.releaseLock();
    expect(html()).toBe("<h1>a</h1>");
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
  it("renders complete blocks per write and holds back the trailing block", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n\n# b\n\n# ");
    expect(html()).toBe("<h1>a</h1>");
    await writer.write("c\n");
    expect(html()).toBe("<h1>a</h1><h1>b</h1>");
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

describe("retargeting and config updates", () => {
  it("retargets mid-stream: earlier blocks stay, later blocks move", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const stream = createGFMStream({ container: first.node, document });
    const writer = stream.getWriter();
    await writer.write("# a\n\nb\n");
    expect(first.html()).toBe("<h1>a</h1>");
    stream.setTarget(createDOMTarget({ document, container: second.node }));
    await writer.write("\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe("<h1>a</h1>");
    expect(second.html()).toBe("<p>b</p>");
  });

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
  it("commits the table at the delimiter row and streams rows", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("| a | b |\n|---|---|\n");
    expect(html()).toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody></tbody></table>",
    );
    await writer.write("| 1 | 2 |\n");
    expect(html()).toContain("<tbody><tr><td>1</td><td>2</td></tr></tbody>");
    await writer.write("| 3 | 4 |\n");
    expect(html()).toContain("<td>3</td><td>4</td>");
    await writer.write("after\n");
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
    expect(html()).toBe("<p>| a | b | |---|---| | 1 | 2 |</p>");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<p>| a | b | |---|---| | 1 | 2 |</p><p>tail</p>");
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
    await writer.write("| 1 |\n");
    // Rows batch like every other update: nothing lands until the frame runs.
    expect(html()).not.toContain("<td>1</td>");
    runFrames();
    expect(html()).toContain("<td>1</td>");
    const closed = writer.close();
    runFrames();
    await closed;
    writer.releaseLock();
  });
});

describe("incremental lists", () => {
  it("commits list items as they arrive", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("- a\n");
    expect(html()).toBe("<ul><li>a</li></ul>");
    await writer.write("- b\n");
    expect(html()).toBe("<ul><li>a</li><li>b</li></ul>");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<ul><li>a</li><li>b</li></ul>");
  });

  it("starts a new list after a blank line", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["- a\n\n- b\n"]);
    expect(html()).toBe("<ul><li>a</li></ul><ul><li>b</li></ul>");
  });

  it("closes nested lists on a blank line", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createGFMStream({ container: target, document }), ["- a\n  - b\n\n- c\n"]);
    expect(html()).toBe("<ul><li>a<ul><li>b</li></ul></li></ul><ul><li>c</li></ul>");
  });
});

describe("nested lists", () => {
  it("nests indented items and returns on dedent", async () => {
    const { document, target, html } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("- a\n  - b\n");
    expect(html()).toBe("<ul><li>a<ul><li>b</li></ul></li></ul>");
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

  it("tracks retargeting through the accessors", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const renderer = new GFMRenderer(createDOMTarget({ document, container: first.node }));
    const stream = new MarkdownStream(renderer);
    const next: HTMLTarget = createDOMTarget({ document, container: second.node });
    stream.setTarget(next);
    expect(stream.target).toBe(next);
    expect(renderer.target).toBe(next);
    await writeAll(stream, ["# a\n"]);
    expect(first.html()).toBe("");
    expect(second.html()).toBe("<h1>a</h1>");
  });
});

describe("mid-stream retarget draining", () => {
  it("drains open lists into the old target", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const stream = createGFMStream({ container: first.node, document });
    const writer = stream.getWriter();
    await writer.write("- a\n");
    expect(first.html()).toBe("<ul><li>a</li></ul>");
    stream.setTarget(createDOMTarget({ document, container: second.node }));
    await writer.write("- b\n");
    expect(first.html()).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(second.html()).toBe("");
    await writer.write("\n- c\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(second.html()).toBe("<ul><li>c</li></ul>");
  });

  it("binds nested lists to their parent's target", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const stream = createGFMStream({ container: first.node, document });
    const writer = stream.getWriter();
    await writer.write("- a\n");
    stream.setTarget(createDOMTarget({ document, container: second.node }));
    await writer.write("  - nested\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe("<ul><li>a<ul><li>nested</li></ul></li></ul>");
    expect(second.html()).toBe("");
  });

  it("drains open tables into the old target", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const stream = createGFMStream({ container: first.node, document });
    const writer = stream.getWriter();
    await writer.write("| a |\n|---|\n");
    expect(first.html()).toContain("<table>");
    stream.setTarget(createDOMTarget({ document, container: second.node }));
    await writer.write("| 1 |\n");
    expect(first.html()).toContain("<td>1</td>");
    expect(second.html()).toBe("");
    await writer.write("\nafter\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe(
      "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>",
    );
    expect(second.html()).toBe("<p>after</p>");
  });
});

describe("closed stream guards", () => {
  it("throws when mutating a closed stream", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const stream = createGFMStream({ container: first.node, document });
    await writeAll(stream, ["# a\n"]);
    const next = createDOMTarget({ document, container: second.node });
    expect(() => stream.setTarget(next)).toThrow(ClosedStreamError);
    expect(() => stream.setTarget(next)).toThrow("closed MarkdownStream");
    expect(() => stream.setConfig({})).toThrow(ClosedStreamError);
    try {
      stream.setConfig({});
      expect.unreachable("setConfig on a closed stream must throw");
    } catch (error) {
      expect((error as ClosedStreamError).action).toBe("setConfig");
    }
  });

  it("throws when mutating an aborted stream", async () => {
    const { document, target } = makeTestDom();
    const stream = createGFMStream({ container: target, document });
    const writer = stream.getWriter();
    await writer.write("# a\n");
    await writer.abort(new Error("stop"));
    writer.releaseLock();
    expect(() => stream.setTarget(stream.target)).toThrow(ClosedStreamError);
    expect(() => stream.setConfig({})).toThrow(ClosedStreamError);
  });
});
