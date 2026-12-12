import { describe, expect, it } from "vitest";
import {
  MarkdownStream,
  UnknownNodeError,
  createDOMTarget,
  escapeHTML,
  type HTMLTarget,
  type MarkdownRenderer,
  type NodeId,
} from "../src/index";
import { makeTestDom, makeTestRaf } from "./helpers";

/** Config for the example renderer below. */
interface LinePrefixConfig {
  prefix?: string;
}

/** Minimal user-provided renderer: one paragraph per non-blank line. */
class LineParagraphRenderer implements MarkdownRenderer<LinePrefixConfig> {
  #target: HTMLTarget;
  #config: LinePrefixConfig;

  constructor(target: HTMLTarget, config: LinePrefixConfig = {}) {
    this.#target = target;
    this.#config = config;
  }

  get target(): HTMLTarget {
    return this.#target;
  }

  get config(): LinePrefixConfig {
    return this.#config;
  }

  writeLine(line: string): void {
    if (line.trim() === "") return;
    this.#target.batch(() => {
      this.#target.append(null, "p", `${this.#config.prefix ?? ""}${line}`, { class: "line" });
    });
  }

  async flush(): Promise<void> {
    await this.#target.flush();
  }

  setConfig(config: LinePrefixConfig): void {
    this.#config = config;
  }
}

/** A node in the collecting target below. */
interface CollectedNode {
  tag: string | null;
  text: string;
  attrs: Array<[string, string]>;
  children: NodeId[];
}

/** Fully custom target: collects nodes instead of attaching them to a DOM. */
class CollectingTarget implements HTMLTarget {
  #nodes = new Map<NodeId, CollectedNode>();
  #parents = new Map<NodeId, NodeId | null>();
  #roots: NodeId[] = [];
  #next = 0;

  /** Serialize collected root nodes to HTML (elements and text only). */
  toHTML(): string {
    return this.#roots.map((id) => this.#render(id)).join("");
  }

  #render(id: NodeId): string {
    const node = this.#nodes.get(id) as CollectedNode;
    if (node.tag === null) return escapeHTML(node.text);
    const attrs = node.attrs.map(([name, value]) => ` ${name}="${escapeHTML(value)}"`).join("");
    return `<${node.tag}${attrs}>${node.children.map((child) => this.#render(child)).join("")}</${node.tag}>`;
  }

  #mint(): NodeId {
    this.#next += 1;
    return `test-${this.#next}`;
  }

  #must(id: NodeId): CollectedNode {
    const node = this.#nodes.get(id);
    if (node === undefined) throw new UnknownNodeError(id);
    return node;
  }

  #birth(parent: NodeId | null, node: CollectedNode): NodeId {
    if (parent !== null) this.#must(parent);
    const id = this.#mint();
    this.#nodes.set(id, node);
    this.#parents.set(id, parent);
    if (parent === null) this.#roots.push(id);
    else (this.#nodes.get(parent) as CollectedNode).children.push(id);
    return id;
  }

  #retire(id: NodeId): void {
    const node = this.#nodes.get(id);
    if (node === undefined) return;
    for (const child of [...node.children]) this.#retire(child);
    const parent = this.#parents.get(id);
    if (parent !== null && parent !== undefined) {
      const siblings = (this.#nodes.get(parent) as CollectedNode).children;
      siblings.splice(siblings.indexOf(id), 1);
    } else {
      this.#roots.splice(this.#roots.indexOf(id), 1);
    }
    this.#nodes.delete(id);
    this.#parents.delete(id);
  }

  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this.#birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    if (text !== "") {
      const tid = this.#mint();
      this.#nodes.set(tid, { tag: null, text, attrs: [], children: [] });
      this.#parents.set(tid, id);
      (this.#nodes.get(id) as CollectedNode).children.push(tid);
    }
    return id;
  }

  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = {}): NodeId {
    return this.#birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
  }

  appendText(parent: NodeId | null, text: string): NodeId {
    return this.#birth(parent, { tag: null, text, attrs: [], children: [] });
  }

  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level");
    const id = this.#birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    const siblings = (this.#nodes.get(parent) as CollectedNode).children;
    siblings.splice(siblings.indexOf(id), 1);
    siblings.unshift(id);
    if (text !== "") this.appendText(id, text);
    return id;
  }

  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level");
    const id = this.#birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    const siblings = (this.#nodes.get(parent) as CollectedNode).children;
    siblings.splice(siblings.indexOf(id), 1);
    siblings.unshift(id);
    return id;
  }

  replace(oldId: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this.replaceWithEmpty(oldId, tag, attrs);
    if (text !== "") this.appendText(id, text);
    return id;
  }

  replaceWithEmpty(oldId: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    this.#must(oldId);
    const parent = this.#parents.get(oldId) as NodeId | null;
    const siblings = parent === null ? this.#roots : (this.#nodes.get(parent) as CollectedNode).children;
    const at = siblings.indexOf(oldId);
    this.#retire(oldId);
    const id = this.#mint();
    this.#nodes.set(id, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    this.#parents.set(id, parent);
    siblings.splice(at, 0, id);
    return id;
  }

  remove(id: NodeId): void {
    this.#must(id);
    this.#retire(id);
  }

  batch<T>(fn: () => T): T {
    return fn();
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}

describe("user-provided renderer", () => {
  it("renders through MarkdownStream with a DOM target", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const stream = new MarkdownStream(new LineParagraphRenderer(domTarget));
    const writer = stream.getWriter();
    await writer.write("hello\nwor");
    expect(html()).toBe('<p class="line">hello</p>');
    await writer.write("ld\n\nbye\n");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe(
      '<p class="line">hello</p><p class="line">world</p><p class="line">bye</p>',
    );
  });

  it("composes with a frame-batched target", async () => {
    const { document, target, html } = makeTestDom();
    const { raf, runFrames, pendingFrames } = makeTestRaf();
    const domTarget = createDOMTarget({ document, container: target, raf });
    const stream = new MarkdownStream(new LineParagraphRenderer(domTarget));
    const writer = stream.getWriter();
    await writer.write("a\nb\n");
    expect(html()).toBe("");
    expect(pendingFrames()).toBe(1);
    runFrames();
    expect(html()).toBe('<p class="line">a</p><p class="line">b</p>');
    const closed = writer.close();
    runFrames();
    await closed;
    writer.releaseLock();
  });

  it("works with a fully custom target", async () => {
    const collecting = new CollectingTarget();
    const stream = new MarkdownStream(new LineParagraphRenderer(collecting));
    const writer = stream.getWriter();
    await writer.write("x\ny\n");
    await writer.close();
    writer.releaseLock();
    expect(collecting.toHTML()).toBe('<p class="line">x</p><p class="line">y</p>');
  });

  it("updates renderer config on the fly", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const stream = new MarkdownStream(new LineParagraphRenderer(domTarget));
    const writer = stream.getWriter();
    await writer.write("a\n");
    expect(html()).toBe('<p class="line">a</p>');
    stream.setConfig({ prefix: "|" });
    await writer.write("b\n");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe('<p class="line">a</p><p class="line">|b</p>');
  });
});
