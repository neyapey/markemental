import { describe, expect, it } from "vitest";
import { createDOMTarget, type InlineNode } from "../src/index";
import { makeTestDocument, makeTestRaf } from "./helpers";

function text(content: string): InlineNode[] {
  return [{ kind: "text", text: content }];
}

describe("DOMTarget blocks", () => {
  it("appends leaf blocks", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    target.appendBlock({ kind: "paragraph", inlines: text("hi") });
    target.appendBlock({ kind: "heading", level: 3, inlines: text("t") });
    target.appendBlock({ kind: "codeBlock", language: "js", text: "x\n" });
    target.appendBlock({ kind: "codeBlock", text: "y\n" });
    target.appendBlock({ kind: "quote", inlines: text("q") });
    target.appendBlock({ kind: "thematicBreak" });
    await target.flush();
    expect(html()).toBe(
      "<p>hi</p>" +
        "<h3>t</h3>" +
        '<pre><code class="language-js">x\n</code></pre>' +
        "<pre><code>y\n</code></pre>" +
        "<blockquote><p>q</p></blockquote>" +
        "<hr>",
    );
  });

  it("renders an empty code block without a trailing newline", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    target.appendBlock({ kind: "codeBlock", text: "" });
    await target.flush();
    expect(html()).toBe("<pre><code></code></pre>");
  });

  it("renders inline runs", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    target.appendBlock({
      kind: "paragraph",
      inlines: [
        { kind: "text", text: "a " },
        { kind: "strong", children: text("b") },
        { kind: "text", text: " " },
        { kind: "em", children: text("c") },
        { kind: "code", text: "d" },
        { kind: "link", href: "https://x.y", children: text("x") },
        { kind: "image", src: "p.png", alt: "a" },
        { kind: "strikethrough", children: text("s") },
        { kind: "break" },
        { kind: "text", text: "z" },
      ],
    });
    await target.flush();
    const out = html();
    expect(out.startsWith("<p>a <strong>b</strong> <em>c</em><code>d</code>")).toBe(true);
    expect(out).toContain('<a href="https://x.y">x</a>');
    expect(out).toContain("<img");
    expect(out).toContain('src="p.png"');
    expect(out).toContain('alt="a"');
    expect(out).toContain("<del>s</del>");
    expect(out).toContain("<br");
    expect(out.endsWith("z</p>")).toBe(true);
  });

  it("updates a block in place under a stable id", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const id = target.appendBlock({ kind: "paragraph", inlines: text("a") });
    target.updateBlock(id, { kind: "paragraph", inlines: text("b") });
    await target.flush();
    expect(html()).toBe("<p>b</p>");
    target.updateBlock(id, { kind: "paragraph", inlines: text("c") });
    await target.flush();
    expect(html()).toBe("<p>c</p>");
  });

  it("replaces a block and invalidates the old id", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const id = target.appendBlock({ kind: "paragraph", inlines: text("a") });
    const next = target.replaceBlock(id, { kind: "heading", level: 2, inlines: text("a") });
    expect(next).not.toBe(id);
    await target.flush();
    expect(html()).toBe("<h2>a</h2>");
    expect(() => target.updateBlock(id, { kind: "paragraph", inlines: text("x") })).toThrow(
      "Unknown block id",
    );
  });

  it("throws for unknown ids", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget(document, node);
    expect(() => target.updateBlock("nope", { kind: "paragraph", inlines: [] })).toThrow(
      "Unknown block id",
    );
    expect(() => target.replaceBlock("nope", { kind: "paragraph", inlines: [] })).toThrow(
      "Unknown block id",
    );
    expect(() =>
      target.appendChild("nope", { kind: "listItem", inlines: [] }),
    ).toThrow("Unknown block id");
    await target.flush();
  });
});

describe("DOMTarget containers", () => {
  it("appends list items and nested lists", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const list = target.appendBlock({ kind: "list", ordered: false });
    const item = target.appendChild(list, { kind: "listItem", inlines: text("a") });
    const nested = target.appendChild(item, { kind: "list", ordered: false });
    target.appendChild(nested, { kind: "listItem", inlines: text("b") });
    target.appendChild(list, { kind: "listItem", inlines: text("c") });
    await target.flush();
    expect(html()).toBe("<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>");
  });

  it("updates a list item", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const list = target.appendBlock({ kind: "list", ordered: true });
    const item = target.appendChild(list, { kind: "listItem", inlines: text("a") });
    target.updateChild(list, item, { kind: "listItem", inlines: text("b") });
    await target.flush();
    expect(html()).toBe("<ol><li>b</li></ol>");
  });

  it("appends table rows with alignment", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const table = target.appendBlock({
      kind: "table",
      head: [
        { inlines: text("a"), align: null },
        { inlines: text("b"), align: "center" },
      ],
    });
    target.appendChild(table, {
      kind: "tableRow",
      cells: [
        { inlines: text("1"), align: null },
        { inlines: text("2"), align: "center" },
      ],
    });
    await target.flush();
    expect(html()).toBe(
      '<table><thead><tr><th>a</th><th align="center">b</th></tr></thead>' +
        '<tbody><tr><td>1</td><td align="center">2</td></tr></tbody></table>',
    );
  });

  it("updates a table row", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node);
    const table = target.appendBlock({ kind: "table", head: [{ inlines: text("a"), align: null }] });
    const row = target.appendChild(table, {
      kind: "tableRow",
      cells: [{ inlines: text("1"), align: null }],
    });
    target.updateChild(table, row, {
      kind: "tableRow",
      cells: [{ inlines: text("2"), align: null }],
    });
    await target.flush();
    expect(html()).toContain("<tbody><tr><td>2</td></tr></tbody>");
  });

  it("rejects mismatched child updates", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget(document, node);
    const first = target.appendBlock({ kind: "list", ordered: false });
    const second = target.appendBlock({ kind: "list", ordered: false });
    const item = target.appendChild(first, { kind: "listItem", inlines: text("a") });
    expect(() =>
      target.updateChild(second, item, { kind: "listItem", inlines: text("b") }),
    ).toThrow("is not a child of");
    expect(() =>
      target.updateChild(first, "nope", { kind: "listItem", inlines: text("b") }),
    ).toThrow("Unknown block id");
    await target.flush();
  });

  it("issues unique ids", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget(document, node);
    const ids = [
      target.appendBlock({ kind: "paragraph", inlines: [] }),
      target.appendBlock({ kind: "list", ordered: false }),
    ];
    ids.push(target.appendChild(ids[1] as string, { kind: "listItem", inlines: [] }));
    expect(new Set(ids).size).toBe(ids.length);
    await target.flush();
  });
});

describe("animated DOMTarget", () => {
  it("defers updates to animation frames", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames, pendingFrames } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    target.appendBlock({ kind: "paragraph", inlines: text("a") });
    expect(html()).toBe("");
    expect(pendingFrames()).toBe(1);
    runFrames();
    expect(html()).toBe("<p>a</p>");
    await target.flush();
  });

  it("applies queued updates in order", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    const id = target.appendBlock({ kind: "paragraph", inlines: text("a") });
    target.updateBlock(id, { kind: "paragraph", inlines: text("b") });
    const list = target.appendBlock({ kind: "list", ordered: false });
    target.appendChild(list, { kind: "listItem", inlines: text("c") });
    runFrames();
    expect(html()).toBe("<p>b</p><ul><li>c</li></ul>");
    await target.flush();
  });

  it("streams table rows into the tbody", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    const table = target.appendBlock({
      kind: "table",
      head: [{ inlines: text("a"), align: null }],
    });
    target.appendChild(table, {
      kind: "tableRow",
      cells: [{ inlines: text("1"), align: null }],
    });
    runFrames();
    expect(html()).toBe(
      "<table><thead><tr><th>a</th></tr></thead>" +
        "<tbody><tr><td>1</td></tr></tbody></table>",
    );
    await target.flush();
  });

  it("resolves flush after the frame lands", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    target.appendBlock({ kind: "paragraph", inlines: text("a") });
    const flushed = target.flush();
    runFrames();
    await flushed;
    expect(html()).toBe("<p>a</p>");
  });

  it("resolves flush immediately when idle", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    await target.flush();
    expect(html()).toBe("");
  });

  it("validates ids synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const { raf } = makeTestRaf();
    const target = createDOMTarget(document, node, { raf });
    expect(() => target.updateBlock("nope", { kind: "paragraph", inlines: [] })).toThrow(
      "Unknown block id",
    );
    await target.flush();
  });
});

describe("target sanitizer", () => {
  it("sanitizes every committed node on the sync target", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const seen: string[] = [];
    const target = createDOMTarget(document, node, {
      sanitizer: (n) => {
        seen.push(n.kind);
        return n;
      },
    });
    const list = target.appendBlock({ kind: "list", ordered: false });
    target.appendChild(list, { kind: "listItem", inlines: text("a") });
    target.appendBlock({ kind: "paragraph", inlines: text("b") });
    await target.flush();
    expect(seen).toEqual(["list", "listItem", "paragraph"]);
    expect(html()).toBe("<ul><li>a</li></ul><p>b</p>");
  });

  it("commits the node returned by the sanitizer", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget(document, node, {
      sanitizer: (n) =>
        n.kind === "paragraph" ? { kind: "paragraph", inlines: text("[redacted]") } : n,
    });
    target.appendBlock({ kind: "paragraph", inlines: text("secret") });
    await target.flush();
    expect(html()).toBe("<p>[redacted]</p>");
  });

  it("sanitizes animated updates at commit time", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const seen: string[] = [];
    const target = createDOMTarget(document, node, {
      raf,
      sanitizer: (n) => {
        seen.push(n.kind);
        return n;
      },
    });
    target.appendBlock({ kind: "paragraph", inlines: text("a") });
    // The sanitizer runs when the node commits, not when the frame lands.
    expect(seen).toEqual(["paragraph"]);
    expect(html()).toBe("");
    runFrames();
    expect(html()).toBe("<p>a</p>");
    await target.flush();
  });
});
