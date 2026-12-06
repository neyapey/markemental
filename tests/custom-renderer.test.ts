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
import { makeTestDocument, makeTestDom, makeTestRaf } from "./helpers";

/** Config for the example renderer below. */
interface LinePrefixConfig {
  prefix?: string;
}

/** Minimal user-provided renderer: one paragraph per non-blank line. */
class LineParagraphRenderer implements MarkdownRenderer<LinePrefixConfig> {
  private _target: HTMLTarget;
  private _config: LinePrefixConfig;

  constructor(target: HTMLTarget, config: LinePrefixConfig = {}) {
    this._target = target;
    this._config = config;
  }

  get target(): HTMLTarget {
    return this._target;
  }

  get config(): LinePrefixConfig {
    return this._config;
  }

  writeLine(line: string): void {
    if (line.trim() === "") return;
    this._target.batch(() => {
      this._target.append(null, "p", `${this._config.prefix ?? ""}${line}`, { class: "line" });
    });
  }

  async flush(): Promise<void> {
    await this._target.flush();
  }

  setTarget(target: HTMLTarget): void {
    this._target = target;
  }

  setConfig(config: LinePrefixConfig): void {
    this._config = config;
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
  private _nodes = new Map<NodeId, CollectedNode>();
  private _parents = new Map<NodeId, NodeId | null>();
  private _roots: NodeId[] = [];
  private _next = 0;

  /** Serialize collected root nodes to HTML (elements and text only). */
  toHTML(): string {
    return this._roots.map((id) => this._render(id)).join("");
  }

  private _render(id: NodeId): string {
    const node = this._nodes.get(id) as CollectedNode;
    if (node.tag === null) return escapeHTML(node.text);
    const attrs = node.attrs.map(([name, value]) => ` ${name}="${escapeHTML(value)}"`).join("");
    return `<${node.tag}${attrs}>${node.children.map((child) => this._render(child)).join("")}</${node.tag}>`;
  }

  private _mint(): NodeId {
    this._next += 1;
    return `test-${this._next}`;
  }

  private _must(id: NodeId): CollectedNode {
    const node = this._nodes.get(id);
    if (node === undefined) throw new UnknownNodeError(id);
    return node;
  }

  private _birth(parent: NodeId | null, node: CollectedNode): NodeId {
    if (parent !== null) this._must(parent);
    const id = this._mint();
    this._nodes.set(id, node);
    this._parents.set(id, parent);
    if (parent === null) this._roots.push(id);
    else (this._nodes.get(parent) as CollectedNode).children.push(id);
    return id;
  }

  private _retire(id: NodeId): void {
    const node = this._nodes.get(id);
    if (node === undefined) return;
    for (const child of [...node.children]) this._retire(child);
    const parent = this._parents.get(id);
    if (parent !== null && parent !== undefined) {
      const siblings = (this._nodes.get(parent) as CollectedNode).children;
      siblings.splice(siblings.indexOf(id), 1);
    } else {
      this._roots.splice(this._roots.indexOf(id), 1);
    }
    this._nodes.delete(id);
    this._parents.delete(id);
  }

  append(parent: NodeId | null, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    if (text !== "") {
      const tid = this._mint();
      this._nodes.set(tid, { tag: null, text, attrs: [], children: [] });
      this._parents.set(tid, id);
      (this._nodes.get(id) as CollectedNode).children.push(tid);
    }
    return id;
  }

  appendEmpty(parent: NodeId | null, tag: string, attrs: Record<string, string> = {}): NodeId {
    return this._birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
  }

  appendText(parent: NodeId | null, text: string): NodeId {
    return this._birth(parent, { tag: null, text, attrs: [], children: [] });
  }

  prepend(parent: NodeId, tag: string, text: string, attrs: Record<string, string> = {}): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level");
    const id = this._birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    const siblings = (this._nodes.get(parent) as CollectedNode).children;
    siblings.splice(siblings.indexOf(id), 1);
    siblings.unshift(id);
    if (text !== "") this.appendText(id, text);
    return id;
  }

  prependEmpty(parent: NodeId, tag: string, attrs: Record<string, string> = {}): NodeId {
    if ((parent as NodeId | null) === null) throw new TypeError("Cannot prepend to the top level");
    const id = this._birth(parent, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    const siblings = (this._nodes.get(parent) as CollectedNode).children;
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
    this._must(oldId);
    const parent = this._parents.get(oldId) as NodeId | null;
    const siblings = parent === null ? this._roots : (this._nodes.get(parent) as CollectedNode).children;
    const at = siblings.indexOf(oldId);
    this._retire(oldId);
    const id = this._mint();
    this._nodes.set(id, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    this._parents.set(id, parent);
    siblings.splice(at, 0, id);
    return id;
  }

  remove(id: NodeId): void {
    this._must(id);
    this._retire(id);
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

  it("retargets the stream and updates renderer config on the fly", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const targetA = createDOMTarget({ document, container: first.node });
    const stream = new MarkdownStream(new LineParagraphRenderer(targetA));
    const writer = stream.getWriter();
    await writer.write("a\n");
    expect(first.html()).toBe('<p class="line">a</p>');
    stream.setConfig({ prefix: "|" });
    stream.setTarget(createDOMTarget({ document, container: second.node }));
    await writer.write("b\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe('<p class="line">a</p>');
    expect(second.html()).toBe('<p class="line">|b</p>');
  });
});
