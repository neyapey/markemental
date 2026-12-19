import { describe, expect, it } from "vitest";
import {
  UnknownNodeError,
  UnsupportedAttributesError,
  appendMany,
  createDOMTarget,
  type DOMDocumentLike,
  type DOMNodeLike,
  type HTMLTarget,
  type NodeId,
} from "../src/index";
import { makeTestDocument, makeTestRaf } from "./helpers";

/** Minimal DOM node without attribute support. */
function makeBareNode(): DOMNodeLike {
  const children: DOMNodeLike[] = [];
  return {
    nodeType: 1,
    textContent: null,
    childNodes: children,
    ownerDocument: null,
    appendChild: (child) => {
      children.push(child);
      return child;
    },
    insertBefore: (child) => {
      children.unshift(child);
      return child;
    },
    removeChild: (child) => {
      const at = children.indexOf(child);
      if (at !== -1) children.splice(at, 1);
      return child;
    },
    replaceChild: (replacement, old) => {
      const at = children.indexOf(old);
      if (at !== -1) children[at] = replacement;
      return old;
    },
  };
}

/** Minimal document without attribute support. */
function makeBareDocument(): { document: DOMDocumentLike; target: DOMNodeLike } {
  return {
    document: {
      createElement: () => makeBareNode(),
      createTextNode: () => makeBareNode(),
    },
    target: makeBareNode(),
  };
}

/** Run a throwing closure and return the error. */
function catchSync(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected function to throw");
}

describe("DOMTarget nodes", () => {
  it("appends elements parent-first", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.appendEmpty(null, "p");
    target.appendText(p, "hello ");
    target.append(p, "strong", "world");
    await target.flush();
    expect(html()).toBe("<p>hello <strong>world</strong></p>");
  });

  it("treats the twin as bare-plus-text", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const a = createDOMTarget({ document, container: first.node });
    const b = createDOMTarget({ document, container: second.node });
    a.append(null, "p", "x", { class: "twin" });
    const p = b.appendEmpty(null, "p", { class: "twin" });
    b.appendText(p, "x");
    await a.flush();
    await b.flush();
    expect(first.html()).toBe(second.html());
    expect(first.html()).toBe('<p class="twin">x</p>');
  });

  it("creates no child for empty twin text", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    target.append(null, "p", "");
    await target.flush();
    expect(html()).toBe("<p></p>");
    const kids = (node as unknown as { childNodes: ArrayLike<{ childNodes: ArrayLike<unknown> }> })
      .childNodes;
    expect(kids[0]?.childNodes.length).toBe(0);
  });

  it("sets attributes at creation", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    target.appendEmpty(null, "code", { class: "language-js" });
    const anchor = target.appendEmpty(null, "a", { href: "https://x.y" });
    target.appendText(anchor, "x");
    await target.flush();
    expect(html()).toBe('<code class="language-js"></code><a href="https://x.y">x</a>');
  });

  it("throws when the DOM cannot set attributes", async () => {
    const { document, target: container } = makeBareDocument();
    const target = createDOMTarget({ document, container: container });
    const error = catchSync(() => target.appendEmpty(null, "a", { href: "https://x.y" }));
    expect(error).toBeInstanceOf(UnsupportedAttributesError);
    expect((error as UnsupportedAttributesError).tag).toBe("a");
    expect((error as UnsupportedAttributesError).attributes).toEqual(["href"]);
    target.appendEmpty(null, "p");
    await target.flush();
  });

  it("prepends before existing children", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.append(null, "p", "after");
    target.prependEmpty(p, "img", { src: "f.ico", alt: "" });
    const q = target.appendEmpty(null, "p");
    target.appendText(q, "tail");
    target.prepend(q, "span", "head");
    await target.flush();
    expect(html()).toBe(
      '<p><img alt="" src="f.ico">after</p><p><span>head</span>tail</p>',
    );
  });

  it("refuses to prepend to the top level", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    expect(() =>
      target.prependEmpty(null as unknown as NodeId, "p"),
    ).toThrow(TypeError);
    await target.flush();
  });

  it("replaces nodes in place and retires the old subtree", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    target.append(null, "p", "a");
    const p = target.appendEmpty(null, "p");
    const stale = target.appendText(p, "b");
    target.append(null, "p", "c");
    const h = target.replaceWithEmpty(p, "h2");
    target.appendText(h, "b");
    await target.flush();
    expect(html()).toBe("<p>a</p><h2>b</h2><p>c</p>");
    expect(() => target.appendText(p, "x")).toThrow("Unknown node id");
    expect(() => target.appendText(stale, "x")).toThrow("Unknown node id");
  });

  it("replaces with initial text", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.append(null, "p", "Title");
    target.replace(p, "h1", "Title");
    await target.flush();
    expect(html()).toBe("<h1>Title</h1>");
    expect(() => target.remove(p)).toThrow("Unknown node id");
  });

  it("removes nodes and retires their subtree", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const first = target.appendEmpty(null, "p");
    const stale = target.appendText(first, "a");
    target.append(null, "p", "b");
    target.remove(first);
    await target.flush();
    expect(html()).toBe("<p>b</p>");
    expect(() => target.appendText(first, "x")).toThrow("Unknown node id");
    expect(() => target.appendText(stale, "x")).toThrow("Unknown node id");
  });

  it("throws for unknown ids on every method", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    target.appendEmpty(null, "p");
    const unknown = 999_999;
    expect(() => target.append(unknown, "p", "x")).toThrow("Unknown node id");
    expect(() => target.appendEmpty(unknown, "p")).toThrow("Unknown node id");
    expect(() => target.appendText(unknown, "x")).toThrow("Unknown node id");
    expect(() => target.prepend(unknown, "img", "")).toThrow("Unknown node id");
    expect(() => target.prependEmpty(unknown, "img")).toThrow("Unknown node id");
    expect(() => target.replace(unknown, "h1", "x")).toThrow("Unknown node id");
    expect(() => target.replaceWithEmpty(unknown, "h1")).toThrow("Unknown node id");
    expect(() => target.remove(unknown)).toThrow("Unknown node id");
    await target.flush();
  });

  it("issues unique numeric ids", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    const first = target.appendEmpty(null, "p");
    const ids = [first, target.append(null, "p", "x"), target.appendText(first, "x")];
    expect(ids.every((id) => typeof id === "number")).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    await target.flush();
  });

  it("runs batches and returns their value", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const id = target.batch(() => target.append(null, "p", "a"));
    const nested = target.batch(() => target.batch(() => target.append(null, "p", "b")));
    expect(typeof id).toBe("number");
    expect(typeof nested).toBe("number");
    expect(() =>
      target.batch(() => {
        throw new Error("boom");
      }),
    ).toThrow("boom");
    target.batch(() => target.append(null, "p", "c"));
    await target.flush();
    expect(html()).toBe("<p>a</p><p>b</p><p>c</p>");
  });

  it("flushes synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    target.appendEmpty(null, "hr");
    expect(target.flush()).toBeUndefined();
    expect(html()).toContain("<hr");
  });
});

describe("animated DOMTarget", () => {
  it("defers appends to frames", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames, pendingFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.appendEmpty(null, "p");
    target.appendText(p, "a");
    expect(html()).toBe("");
    expect(pendingFrames()).toBe(1);
    runFrames();
    expect(html()).toBe("<p>a</p>");
    await target.flush();
  });

  it("treats the twin as bare-plus-text", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const { raf, runFrames } = makeTestRaf();
    const a = createDOMTarget({ document, container: first.node, raf });
    const b = createDOMTarget({ document, container: second.node, raf });
    a.append(null, "p", "x", { class: "twin" });
    const p = b.appendEmpty(null, "p", { class: "twin" });
    b.appendText(p, "x");
    runFrames();
    expect(first.html()).toBe(second.html());
    expect(first.html()).toBe('<p class="twin">x</p>');
    await a.flush();
    await b.flush();
  });

  it("lets fresh ids parent immediately", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const ul = target.appendEmpty(null, "ul");
    target.append(ul, "li", "x");
    runFrames();
    expect(html()).toBe("<ul><li>x</li></ul>");
    await target.flush();
  });

  it("applies queued updates in order", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.append(null, "p", "a");
    const q = target.replaceWithEmpty(p, "p");
    target.appendText(q, "b");
    runFrames();
    expect(html()).toBe("<p>b</p>");
    await target.flush();
  });

  it("removes queued nodes before the frame lands", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.append(null, "p", "a");
    target.remove(p);
    runFrames();
    expect(html()).toBe("");
    await target.flush();
  });

  it("throws eagerly when the DOM cannot set attributes", async () => {
    const { document, target: container } = makeBareDocument();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: container, raf });
    expect(() => target.appendEmpty(null, "a", { href: "https://x.y" })).toThrow(
      UnsupportedAttributesError,
    );
    runFrames();
    await target.flush();
  });

  it("snapshots attributes at creation time", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const attrs = { class: "a" };
    target.append(null, "code", "", attrs);
    attrs.class = "b";
    runFrames();
    expect(html()).toBe('<code class="a"></code>');
    await target.flush();
  });

  it("validates ids synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const unknown = 999_999;
    expect(() => target.append(unknown, "p", "x")).toThrow("Unknown node id");
    expect(() => target.remove(unknown)).toThrow("Unknown node id");
    expect(() => target.appendText(unknown, "x")).toThrow("Unknown node id");
    expect(() => target.prependEmpty(unknown, "img")).toThrow("Unknown node id");
    expect(() => target.replaceWithEmpty(unknown, "h1")).toThrow("Unknown node id");
    runFrames();
    await target.flush();
  });

  it("retires removed subtrees synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const div = target.appendEmpty(null, "div");
    const span = target.appendEmpty(div, "span");
    const deep = target.appendText(span, "x");
    target.remove(span);
    expect(() => target.appendText(span, "z")).toThrow(UnknownNodeError);
    expect(() => target.remove(deep)).toThrow(UnknownNodeError);
    runFrames();
    expect(html()).toBe("<div></div>");
    await target.flush();
  });

  it("keeps ids usable across frames", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const ul = target.appendEmpty(null, "ul");
    runFrames();
    target.append(ul, "li", "x");
    runFrames();
    expect(html()).toBe("<ul><li>x</li></ul>");
    await target.flush();
  });

  it("resolves flush after the frame lands", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    target.appendEmpty(null, "p");
    const flushed = target.flush();
    runFrames();
    await flushed;
    expect(html()).toBe("<p></p>");
  });

  it("resolves flush immediately when idle", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    await target.flush();
    expect(html()).toBe("");
  });
});

describe("appendMany", () => {
  it("appends one element per count with shared attributes", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const row = target.appendEmpty(null, "tr");
    const cells = appendMany(target, row, "td", 3, { align: "left" });
    cells.forEach((cell, i) => target.appendText(cell, `c${i}`));
    expect(cells.length).toBe(3);
    expect(new Set(cells).size).toBe(3);
    await target.flush();
    expect(html()).toBe(
      '<tr><td align="left">c0</td><td align="left">c1</td><td align="left">c2</td></tr>',
    );
  });

  it("appends nothing for zero or negative counts", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    expect(appendMany(target, null, "td", 0)).toEqual([]);
    expect(appendMany(target, null, "td", -3)).toEqual([]);
    await target.flush();
    expect(html()).toBe("");
  });
});

describe("target errors", () => {
  async function expectErrorContract(
    target: HTMLTarget,
    settle: () => Promise<void>,
  ): Promise<void> {
    const unknownId = 999_999;
    const unknown = catchSync(() => target.remove(unknownId));
    expect(unknown).toBeInstanceOf(UnknownNodeError);
    expect((unknown as UnknownNodeError).nodeId).toBe(unknownId);

    for (const call of [
      () => target.append(unknownId, "p", "x"),
      () => target.appendEmpty(unknownId, "p"),
      () => target.appendText(unknownId, "x"),
      () => target.prepend(unknownId, "img", ""),
      () => target.prependEmpty(unknownId, "img"),
      () => target.replace(unknownId, "h1", "x"),
      () => target.replaceWithEmpty(unknownId, "h1"),
    ]) {
      expect(catchSync(call)).toBeInstanceOf(UnknownNodeError);
    }

    const badPrepend = catchSync(() => target.prependEmpty(null as unknown as NodeId, "p"));
    expect(badPrepend).toBeInstanceOf(TypeError);

    const p = target.append(null, "p", "a");
    const child = target.appendText(p, "b");
    target.remove(p);
    expect(catchSync(() => target.appendText(p, "x"))).toBeInstanceOf(UnknownNodeError);
    expect(catchSync(() => target.remove(child))).toBeInstanceOf(UnknownNodeError);

    await settle();
  }

  it("throws specific errors on the sync target", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    await expectErrorContract(createDOMTarget({ document, container: node }), async () => {});
  });

  it("throws specific errors on the animated target", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    await expectErrorContract(target, async () => {
      runFrames();
      await target.flush();
    });
  });
});
