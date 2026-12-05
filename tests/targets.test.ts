import { describe, expect, it } from "vitest";
import {
  DetachedNodeError,
  HierarchyError,
  UnknownNodeError,
  UnsupportedAttributesError,
  createDOMTarget,
  type DOMDocumentLike,
  type DOMNodeLike,
  type HTMLTarget,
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
  it("appends built subtrees to the root", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.createElement("p");
    target.appendChild(p, target.createTextNode("hello "));
    const strong = target.createElement("strong");
    target.appendChild(strong, target.createTextNode("world"));
    target.appendChild(p, strong);
    target.appendChild(null, p);
    await target.flush();
    expect(html()).toBe("<p>hello <strong>world</strong></p>");
  });

  it("attaches detached subtrees with children", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const ul = target.createElement("ul");
    const li = target.createElement("li");
    target.appendChild(li, target.createTextNode("a"));
    target.appendChild(ul, li);
    expect(html()).toBe("");
    target.appendChild(null, ul);
    await target.flush();
    expect(html()).toBe("<ul><li>a</li></ul>");
  });

  it("sets attributes at creation", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const code = target.createElement("code", { class: "language-js" });
    target.appendChild(null, code);
    const anchor = target.createElement("a", { href: "https://x.y" });
    target.appendChild(anchor, target.createTextNode("x"));
    target.appendChild(null, anchor);
    await target.flush();
    expect(html()).toBe(
      '<code class="language-js"></code><a href="https://x.y">x</a>',
    );
  });

  it("throws when the DOM cannot set attributes", async () => {
    const { document, target: container } = makeBareDocument();
    const target = createDOMTarget({ document, container: container });
    const error = catchSync(() => target.createElement("a", { href: "https://x.y" }));
    expect(error).toBeInstanceOf(UnsupportedAttributesError);
    expect((error as UnsupportedAttributesError).tag).toBe("a");
    expect((error as UnsupportedAttributesError).attributes).toEqual(["href"]);
    const plain = target.createElement("p");
    target.appendChild(null, plain);
    await target.flush();
  });

  it("changes attributes by replacing the node", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const before = target.createElement("code", { class: "language-js" });
    target.appendChild(null, before);
    const after = target.createElement("code", { class: "language-ts" });
    target.replaceNode(before, after);
    await target.flush();
    expect(html()).toBe('<code class="language-ts"></code>');
  });

  it("replaces children with setTextContent and retires their ids", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.createElement("p");
    const stale = target.createTextNode("a");
    target.appendChild(p, stale);
    target.appendChild(null, p);
    target.setTextContent(p, "replaced");
    await target.flush();
    expect(html()).toBe("<p>replaced</p>");
    expect(() => target.setTextContent(stale, "x")).toThrow("Unknown node id");
  });

  it("replaces a node and retires the old id", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const p = target.createElement("p");
    target.appendChild(p, target.createTextNode("a"));
    target.appendChild(null, p);
    const h = target.createElement("h2");
    target.appendChild(h, target.createTextNode("a"));
    target.replaceNode(p, h);
    await target.flush();
    expect(html()).toBe("<h2>a</h2>");
    expect(() => target.setTextContent(p, "x")).toThrow("Unknown node id");
  });

  it("refuses to replace a detached node", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    const first = target.createElement("p");
    const second = target.createElement("p");
    expect(() => target.replaceNode(first, second)).toThrow("detached");
    await target.flush();
  });

  it("removes nodes and retires their subtree", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const first = target.createElement("p");
    target.appendChild(first, target.createTextNode("a"));
    target.appendChild(null, first);
    const second = target.createElement("p");
    target.appendChild(second, target.createTextNode("b"));
    target.appendChild(null, second);
    target.remove(first);
    await target.flush();
    expect(html()).toBe("<p>b</p>");
    expect(() => target.setTextContent(first, "x")).toThrow("Unknown node id");
  });

  it("moves attached nodes on append", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    const first = target.createElement("ul");
    target.appendChild(null, first);
    const second = target.createElement("ul");
    target.appendChild(null, second);
    const li = target.createElement("li");
    target.appendChild(li, target.createTextNode("a"));
    target.appendChild(first, li);
    target.appendChild(second, li);
    await target.flush();
    expect(html()).toBe("<ul></ul><ul><li>a</li></ul>");
  });

  it("throws for unknown ids on every method", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    const live = target.createElement("p");
    expect(() => target.appendChild("nope", live)).toThrow("Unknown node id");
    expect(() => target.appendChild(null, "nope")).toThrow("Unknown node id");
    expect(() => target.replaceNode("nope", live)).toThrow("Unknown node id");
    expect(() => target.replaceNode(live, "nope")).toThrow("Unknown node id");
    expect(() => target.remove("nope")).toThrow("Unknown node id");
    expect(() => target.setTextContent("nope", "x")).toThrow("Unknown node id");
    await target.flush();
  });

  it("issues unique string ids", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const target = createDOMTarget({ document, container: node });
    const ids = [
      target.createElement("p"),
      target.createElement("p"),
      target.createTextNode("x"),
    ];
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    await target.flush();
  });

  it("flushes synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const target = createDOMTarget({ document, container: node });
    target.appendChild(null, target.createElement("hr"));
    expect(target.flush()).toBeUndefined();
    expect(html()).toContain("<hr");
  });
});

describe("animated DOMTarget", () => {
  it("defers node creation and appends to frames", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames, pendingFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.createElement("p");
    target.appendChild(p, target.createTextNode("a"));
    target.appendChild(null, p);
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
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.createElement("p");
    target.appendChild(null, p);
    target.setTextContent(p, "a");
    const q = target.createElement("p");
    target.replaceNode(p, q);
    target.setTextContent(q, "b");
    runFrames();
    expect(html()).toBe("<p>b</p>");
    await target.flush();
  });

  it("removes queued nodes before the frame lands", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const p = target.createElement("p");
    target.appendChild(null, p);
    target.remove(p);
    runFrames();
    expect(html()).toBe("");
    await target.flush();
  });

  it("throws on frames when the DOM cannot set attributes", async () => {
    const { document, target: container } = makeBareDocument();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: container, raf });
    target.createElement("a", { href: "https://x.y" });
    expect(catchSync(() => runFrames())).toBeInstanceOf(UnsupportedAttributesError);
    await target.flush();
  });

  it("keeps ids usable across frames", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const ul = target.createElement("ul");
    target.appendChild(null, ul);
    runFrames();
    const li = target.createElement("li");
    target.appendChild(ul, li);
    target.setTextContent(li, "x");
    runFrames();
    expect(html()).toBe("<ul><li>x</li></ul>");
    await target.flush();
  });

  it("snapshots attributes at creation time", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const attrs = { class: "a" };
    const el = target.createElement("code", attrs);
    attrs.class = "b";
    target.appendChild(null, el);
    runFrames();
    expect(html()).toBe('<code class="a"></code>');
    await target.flush();
  });

  it("validates ids synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    expect(() => target.appendChild(null, "nope")).toThrow("Unknown node id");
    expect(() => target.remove("nope")).toThrow("Unknown node id");
    expect(() => target.setTextContent("nope", "x")).toThrow("Unknown node id");
    expect(() => target.replaceNode("nope", target.createElement("p"))).toThrow("Unknown node id");
    expect(() =>
      target.replaceNode(target.createElement("p"), target.createElement("p")),
    ).toThrow("detached");
    runFrames();
    await target.flush();
  });

  it("retires text-cleared subtrees synchronously", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    const div = target.createElement("div");
    const span = target.createElement("span");
    const deep = target.createTextNode("x");
    target.appendChild(span, deep);
    target.appendChild(div, span);
    target.appendChild(null, div);
    target.setTextContent(div, "y");
    expect(() => target.setTextContent(span, "z")).toThrow(UnknownNodeError);
    expect(() => target.remove(deep)).toThrow(UnknownNodeError);
    runFrames();
    expect(html()).toBe("<div>y</div>");
    await target.flush();
  });

  it("resolves flush after the frame lands", async () => {
    const { document, container } = makeTestDocument();
    const { node, html } = container();
    const { raf, runFrames } = makeTestRaf();
    const target = createDOMTarget({ document, container: node, raf });
    target.appendChild(null, target.createElement("p"));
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

describe("target errors", () => {
  async function expectErrorContract(
    target: HTMLTarget,
    settle: () => Promise<void>,
  ): Promise<void> {
    const unknown = catchSync(() => target.remove("nope"));
    expect(unknown).toBeInstanceOf(UnknownNodeError);
    expect((unknown as UnknownNodeError).nodeId).toBe("nope");

    const detachedId = target.createElement("p");
    const detached = catchSync(() =>
      target.replaceNode(detachedId, target.createElement("p")),
    );
    expect(detached).toBeInstanceOf(DetachedNodeError);
    expect((detached as DetachedNodeError).nodeId).toBe(detachedId);

    const ul = target.createElement("ul");
    const li = target.createElement("li");
    target.appendChild(ul, li);
    target.appendChild(null, ul);
    const cycle = catchSync(() => target.appendChild(li, ul));
    expect(cycle).toBeInstanceOf(HierarchyError);
    expect((cycle as HierarchyError).nodeId).toBe(ul);
    expect((cycle as HierarchyError).parentId).toBe(li);

    const replacement = catchSync(() => target.replaceNode(li, ul));
    expect(replacement).toBeInstanceOf(HierarchyError);

    const attached = target.createElement("section");
    target.appendChild(null, attached);
    target.replaceNode(attached, attached);
    const lone = target.createElement("section");
    const sameDetached = catchSync(() => target.replaceNode(lone, lone));
    expect(sameDetached).toBeInstanceOf(DetachedNodeError);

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
