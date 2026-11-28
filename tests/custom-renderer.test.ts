import { describe, expect, it } from "vitest";
import {
  DetachedNodeError,
  HierarchyError,
  UnknownNodeError,
  createDOMTarget,
  createMarkdownStream,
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

  writeLine(line: string): void {
    if (line.trim() === "") return;
    const paragraph = this._target.createElement("p", { class: "line" });
    const text = this._target.createTextNode(`${this._config.prefix ?? ""}${line}`);
    this._target.appendChild(paragraph, text);
    this._target.appendChild(null, paragraph);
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

  private _assertAcyclic(child: NodeId, parent: NodeId | null): void {
    if (parent === null) return;
    let at: NodeId | null | undefined = parent;
    while (at !== null && at !== undefined) {
      if (at === child) throw new HierarchyError(child, parent);
      at = this._parents.get(at);
    }
  }

  private _retire(id: NodeId): void {
    const node = this._nodes.get(id);
    if (node === undefined) return;
    for (const child of node.children) this._retire(child);
    this._nodes.delete(id);
    this._parents.delete(id);
    this._roots = this._roots.filter((root) => root !== id);
  }

  createElement(tag: string, attrs: Record<string, string> = {}): NodeId {
    const id = this._mint();
    this._nodes.set(id, { tag, text: "", attrs: Object.entries(attrs), children: [] });
    return id;
  }

  createTextNode(text: string): NodeId {
    const id = this._mint();
    this._nodes.set(id, { tag: null, text, attrs: [], children: [] });
    return id;
  }

  appendChild(parent: NodeId | null, child: NodeId): void {
    if (parent !== null) this._must(parent);
    this._must(child);
    this._assertAcyclic(child, parent);
    this._detach(child);
    if (parent === null) this._roots.push(child);
    else (this._nodes.get(parent) as CollectedNode).children.push(child);
    this._parents.set(child, parent);
  }

  replaceNode(oldId: NodeId, newId: NodeId): void {
    this._must(oldId);
    this._must(newId);
    if (oldId === newId) return;
    const parent = this._parents.get(oldId);
    if (parent === undefined) throw new DetachedNodeError(oldId);
    this._assertAcyclic(newId, parent);
    this._detach(newId);
    const siblings = parent === null ? this._roots : (this._nodes.get(parent) as CollectedNode).children;
    siblings[siblings.indexOf(oldId)] = newId;
    this._parents.set(newId, parent);
    this._retire(oldId);
  }

  remove(id: NodeId): void {
    this._must(id);
    this._detach(id);
    this._retire(id);
  }

  setTextContent(node: NodeId, text: string): void {
    const target = this._must(node);
    for (const child of target.children) this._retire(child);
    target.children = [];
    if (target.tag === null) target.text = text;
    else {
      const id = this._mint();
      this._nodes.set(id, { tag: null, text, attrs: [], children: [] });
      target.children.push(id);
      this._parents.set(id, node);
    }
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }

  private _detach(id: NodeId): void {
    const parent = this._parents.get(id);
    if (parent === undefined) return;
    const siblings = parent === null ? this._roots : (this._nodes.get(parent) as CollectedNode).children;
    const at = siblings.indexOf(id);
    if (at !== -1) siblings.splice(at, 1);
    this._parents.delete(id);
  }
}

function escapeHTML(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

describe("user-provided renderer", () => {
  it("renders through createMarkdownStream with a DOM target", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget(document, target);
    const stream = createMarkdownStream(new LineParagraphRenderer(domTarget, {}), domTarget);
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
    const domTarget = createDOMTarget(document, target, { raf });
    const stream = createMarkdownStream(new LineParagraphRenderer(domTarget, {}), domTarget);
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
    const stream = createMarkdownStream(new LineParagraphRenderer(collecting, {}), collecting);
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
    const targetA = createDOMTarget(document, first.node);
    const stream = createMarkdownStream(new LineParagraphRenderer(targetA, {}), targetA);
    const writer = stream.getWriter();
    await writer.write("a\n");
    expect(first.html()).toBe('<p class="line">a</p>');
    stream.setConfig({ prefix: "|" });
    stream.setTarget(createDOMTarget(document, second.node));
    await writer.write("b\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe('<p class="line">a</p>');
    expect(second.html()).toBe('<p class="line">|b</p>');
  });
});
