import { describe, expect, it } from "vitest";
import {
  createDOMTarget,
  createMarkdownStream,
  type BlockId,
  type BlockNode,
  type ChildNode,
  type MarkdownRenderer,
  type Target,
} from "../src/index";
import { makeTestDocument, makeTestDom, makeTestRaf } from "./helpers";

/** Config for the example renderer below. */
interface LinePrefixConfig {
  prefix?: string;
}

/** Minimal user-provided renderer: one paragraph per non-blank line. */
class LineParagraphRenderer implements MarkdownRenderer<LinePrefixConfig> {
  private _target: Target;
  private _config: LinePrefixConfig;

  constructor(target: Target, config: LinePrefixConfig = {}) {
    this._target = target;
    this._config = config;
  }

  writeLine(line: string): void {
    if (line.trim() === "") return;
    this._target.appendBlock({
      kind: "paragraph",
      inlines: [{ kind: "text", text: `${this._config.prefix ?? ""}${line}` }],
    });
  }

  async flush(): Promise<void> {
    await this._target.flush();
  }

  setTarget(target: Target): void {
    this._target = target;
  }

  setConfig(config: LinePrefixConfig): void {
    this._config = config;
  }
}

/** Fully custom target: collects nodes instead of attaching them to a DOM. */
class CollectingTarget implements Target {
  readonly blocks: Array<{ id: BlockId; block: BlockNode }> = [];
  private _nodes = new Map<BlockId, BlockNode | ChildNode>();
  private _parents = new Map<BlockId, BlockId>();
  private _next = 0;

  childrenOf(parentId: BlockId): ChildNode[] {
    const found: ChildNode[] = [];
    for (const [childId, parent] of this._parents) {
      if (parent === parentId) found.push(this._nodes.get(childId) as ChildNode);
    }
    return found;
  }

  private _mint(): BlockId {
    this._next += 1;
    return `test-${this._next}`;
  }

  private _must(id: BlockId): BlockNode | ChildNode {
    const node = this._nodes.get(id);
    if (node === undefined) throw new Error(`Unknown block id: ${id}`);
    return node;
  }

  appendBlock(block: BlockNode): BlockId {
    const id = this._mint();
    this.blocks.push({ id, block });
    this._nodes.set(id, block);
    return id;
  }

  updateBlock(id: BlockId, block: BlockNode): void {
    this._must(id);
    this._nodes.set(id, block);
    const at = this.blocks.findIndex((entry) => entry.id === id);
    if (at !== -1) this.blocks[at] = { id, block };
  }

  replaceBlock(id: BlockId, block: BlockNode): BlockId {
    this._must(id);
    this._nodes.delete(id);
    const next = this._mint();
    this._nodes.set(next, block);
    const at = this.blocks.findIndex((entry) => entry.id === id);
    if (at !== -1) this.blocks[at] = { id: next, block };
    return next;
  }

  appendChild(parentId: BlockId, child: ChildNode): BlockId {
    this._must(parentId);
    const id = this._mint();
    this._nodes.set(id, child);
    this._parents.set(id, parentId);
    return id;
  }

  updateChild(parentId: BlockId, childId: BlockId, child: ChildNode): void {
    this._must(parentId);
    this._must(childId);
    if (this._parents.get(childId) !== parentId) {
      throw new Error(`updateChild: ${childId} is not a child of ${parentId}`);
    }
    this._nodes.set(childId, child);
  }

  flush(): Promise<void> {
    return Promise.resolve();
  }
}

describe("user-provided renderer", () => {
  it("renders through createMarkdownStream with a DOM target", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget(document, target);
    const stream = createMarkdownStream(new LineParagraphRenderer(domTarget, {}), domTarget);
    const writer = stream.getWriter();
    await writer.write("hello\nwor");
    expect(html()).toBe("<p>hello</p>");
    await writer.write("ld\n\nbye\n");
    await writer.close();
    writer.releaseLock();
    expect(html()).toBe("<p>hello</p><p>world</p><p>bye</p>");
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
    expect(html()).toBe("<p>a</p><p>b</p>");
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
    expect(
      collecting.blocks.map((entry) =>
        entry.block.kind === "paragraph" ? entry.block.inlines : entry.block.kind,
      ),
    ).toEqual([
      [{ kind: "text", text: "x" }],
      [{ kind: "text", text: "y" }],
    ]);
  });

  it("retargets the stream and updates renderer config on the fly", async () => {
    const { document, container } = makeTestDocument();
    const first = container();
    const second = container();
    const targetA = createDOMTarget(document, first.node);
    const stream = createMarkdownStream(new LineParagraphRenderer(targetA, {}), targetA);
    const writer = stream.getWriter();
    await writer.write("a\n");
    expect(first.html()).toBe("<p>a</p>");
    stream.setConfig({ prefix: "|" });
    stream.setTarget(createDOMTarget(document, second.node));
    await writer.write("b\n");
    await writer.close();
    writer.releaseLock();
    expect(first.html()).toBe("<p>a</p>");
    expect(second.html()).toBe("<p>|b</p>");
  });
});
