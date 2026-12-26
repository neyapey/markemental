import { HTMLTarget, NodeId } from "../../api/target";
import { Block } from "./block";
import type { ParseFragment } from "./fragments";
import { tokenizeHtml } from "./html";
import type { SanitizerPolicy } from "./sanitizer";
import {
  decodeEscapesAndEntities,
  parseInlineLines,
  type InlineNode,
  type InlineOptions,
  type InlineReference,
} from "./parser/inline";

interface QuoteFrame {
  kind: "quote";
  id: NodeId;
}

interface ListFrame {
  kind: "list";
  id: NodeId;
  loose: boolean;
  items: ItemFrame[];
}

interface ItemFrame {
  kind: "item";
  id: NodeId;
  list: ListFrame;
  loose: boolean;
  journal: ParseFragment[];
  unresolved: Set<string> | null;
  ancestors: NodeId[];
}

interface HtmlFrame {
  kind: "html";
  id: NodeId;
  tag: string;
}

type Frame = QuoteFrame | ListFrame | ItemFrame | HtmlFrame;

interface RetainedBlock {
  id: NodeId;
  tag: string;
  attrs?: Record<string, string>;
  task?: { checked: boolean };
  lines: string[];
  heading: boolean;
  unresolved: Set<string>;
  ancestors: NodeId[];
  discarded: boolean;
}

interface RetainedItem {
  frame: ItemFrame;
  discarded: boolean;
}

interface OpenTable {
  table: NodeId;
  body: NodeId | null;
  aligns: Array<"left" | "center" | "right" | null>;
  width: number;
}

function taskCheckboxAttrs(checked: boolean): Record<string, string> {
  return checked
    ? { checked: "", disabled: "", type: "checkbox" }
    : { disabled: "", type: "checkbox" };
}

/**
 * Emit parsed inline nodes into the target.
 *
 * @param target - Destination for rendered output.
 * @param parentId - Node the inlines append to.
 * @param nodes - Nodes to emit.
 *
 * @internal
 */
export function emitInlineNodes(target: HTMLTarget, parentId: NodeId, nodes: InlineNode[]): void {
  let current = parentId;
  let text = "";
  const stack: Array<{ tag: string; id: NodeId; parent: NodeId }> = [];
  const flushText = (): void => {
    if (text !== "") {
      target.appendText(current, text);
      text = "";
    }
  };
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
        text += node.text;
        break;
      case "code":
        flushText();
        target.append(current, "code", node.text);
        break;
      case "em":
      case "strong":
      case "del": {
        flushText();
        const tag = node.kind === "em" ? "em" : node.kind === "strong" ? "strong" : "del";
        const only = node.children.length === 1 ? (node.children[0] as InlineNode) : undefined;
        if (only !== undefined && only.kind === "text") {
          target.append(current, tag, only.text);
        } else {
          emitInlineNodes(target, target.appendEmpty(current, tag), node.children);
        }
        break;
      }
      case "link": {
        flushText();
        const attrs: Record<string, string> =
          node.title === null ? { href: node.dest } : { href: node.dest, title: node.title };
        const only = node.children.length === 1 ? (node.children[0] as InlineNode) : undefined;
        if (only !== undefined && only.kind === "text") {
          target.append(current, "a", only.text, attrs);
        } else {
          const anchor = target.appendEmpty(current, "a", attrs);
          emitInlineNodes(target, anchor, node.children);
        }
        break;
      }
      case "image":
        flushText();
        target.appendEmpty(
          current,
          "img",
          node.title === null
            ? { src: node.dest, alt: node.alt }
            : { src: node.dest, alt: node.alt, title: node.title },
        );
        break;
      case "htmlOpen":
        flushText();
        if (node.void) {
          target.appendEmpty(current, node.tag, node.attrs ?? undefined);
        } else {
          const id = target.appendEmpty(current, node.tag, node.attrs ?? undefined);
          stack.push({ tag: node.tag, id, parent: current });
          current = id;
        }
        break;
      case "htmlClose": {
        flushText();
        const top = stack[stack.length - 1];
        if (top !== undefined && top.tag === node.tag) {
          current = top.parent;
          stack.pop();
          break;
        }
        for (let at = stack.length - 1; at >= 0; at--) {
          if ((stack[at] as { tag: string }).tag === node.tag) {
            current = (stack[at] as { parent: NodeId }).parent;
            stack.length = at;
            break;
          }
        }
        break;
      }
      case "br":
        flushText();
        target.appendEmpty(current, "br");
        break;
      case "softbreak":
        text += "\n";
        break;
    }
  }
  flushText();
}

/**
 * Applies parse fragments to a target, tracking open containers so nested
 * content — including content replayed for corrections — lands correctly.
 *
 * @remarks
 * Internal helper owned by a renderer. Both flavors use it; the `gfm`
 * flag only switches inline parsing. The applier retains blocks and items
 * holding unresolved reference labels until the stream flushes, and
 * replays them when definitions arrive or lists turn loose.
 *
 * @internal
 */
export class FragmentApplier {
  #target: HTMLTarget;
  #policy: SanitizerPolicy;
  #inlineBreaks: InlineOptions;
  #inlineNoBreaks: InlineOptions;
  #stack: Frame[] = [];
  #openItems = 0;
  #journalFloor = 0;
  #retainedBlocks: RetainedBlock[] = [];
  #retainedItems: RetainedItem[] = [];
  #table: OpenTable | null = null;

  /**
   * @param target - Destination for committed output.
   * @param gfm - Enable GFM-only inlines.
   * @param resolveRef - Reference lookup against the parser state.
   * @param policy - Active sanitizer policy.
   */
  constructor(
    target: HTMLTarget,
    gfm: boolean,
    resolveRef: (label: string) => InlineReference | null,
    policy: SanitizerPolicy,
  ) {
    this.#target = target;
    this.#policy = policy;
    this.#inlineBreaks = { gfm, hardBreaks: true, resolveRef, sanitizer: policy };
    this.#inlineNoBreaks = { gfm, hardBreaks: false, resolveRef, sanitizer: policy };
  }

  /**
   * Replace the active sanitizer policy for subsequent commits.
   *
   * @param policy - New normalized policy.
   */
  setSanitizer(policy: SanitizerPolicy): void {
    this.#policy = policy;
    this.#inlineBreaks.sanitizer = policy;
    this.#inlineNoBreaks.sanitizer = policy;
  }

  /**
   * Apply one fragment in document order.
   *
   * @param fragment - Fragment to commit.
   */
  apply(fragment: ParseFragment): void {
    // Ends pop before journaling, so they land only in ancestors: an item
    // replaying its own end would pop its replay frame and re-append
    // itself to its list forever.
    if (fragment.kind === "itemEnd" || fragment.kind === "listEnd" || fragment.kind === "quoteEnd") {
      this.#applyEnd(fragment.kind);
      if (this.#openItems !== 0) this.#journalToOpen(fragment);
      return;
    }
    // Notifications journal selectively: refDef is stream state, never
    // content, and listLoose journals only to ancestors (see #applyLoose),
    // since replaying it into its own list would flip forever.
    if (fragment.kind !== "refDef" && fragment.kind !== "listLoose" && this.#openItems !== 0) {
      this.#journalToOpen(fragment);
    }
    switch (fragment.kind) {
      case "block":
        this.#applyBlock(fragment.block);
        break;
      case "quoteStart": {
        const id = this.#target.appendEmpty(this.#parent(), "blockquote");
        // The reference renderer breaks the line after `<blockquote>`, so
        // an empty quote holds a newline where other empty containers hold
        // nothing. Insignificant whitespace either way.
        this.#target.appendText(id, "\n");
        this.#stack.push({ kind: "quote", id });
        break;
      }
      // Ends return early above, so no end cases appear here.
      case "listStart": {
        const parent = this.#parent();
        const id = this.#target.appendEmpty(
          parent,
          fragment.ordered ? "ol" : "ul",
          fragment.ordered && fragment.start !== 1 ? { start: String(fragment.start) } : undefined,
        );
        this.#stack.push({ kind: "list", id, loose: false, items: [] });
        break;
      }
      case "listLoose":
        this.#applyLoose(fragment);
        break;
      case "itemStart": {
        const list = this.#stack[this.#stack.length - 1] as ListFrame;
        const id = this.#target.appendEmpty(list.id, "li");
        this.#stack.push({
          kind: "item",
          id,
          list,
          loose: list.loose,
          journal: [],
          unresolved: null,
          ancestors: this.#ancestorItems(),
        });
        this.#openItems++;
        break;
      }
      case "refDef":
        this.#resolveForwardRefs(fragment.label);
        break;
      case "tableHead":
        this.#applyTableHead(fragment.header, fragment.aligns);
        break;
      case "tableRow":
        this.#applyTableRow(fragment.cells);
        break;
      case "tableEnd":
        this.#table = null;
        break;
    }
  }

  /**
   * Release retained blocks and items. Called once the stream flushes, when
   * no more definitions can arrive.
   */
  release(): void {
    this.#retainedBlocks.length = 0;
    this.#retainedItems.length = 0;
  }

  #journalToOpen(fragment: ParseFragment): void {
    if (this.#openItems === 0) return;
    for (let at = this.#journalFloor; at < this.#stack.length; at++) {
      const frame = this.#stack[at] as Frame;
      if (frame.kind === "item") frame.journal.push(fragment);
    }
  }

  #applyEnd(kind: "itemEnd" | "listEnd" | "quoteEnd"): void {
    this.#popHtmlFrames();
    const frame = this.#stack.pop() as Frame;
    if (kind === "itemEnd") {
      this.#openItems--;
      (frame as ItemFrame).list.items.push(frame as ItemFrame);
    } else if (kind === "listEnd") {
      for (const item of (frame as ListFrame).items) {
        if (item.unresolved !== null && item.unresolved.size > 0) {
          this.#retainedItems.push({ frame: item, discarded: false });
        }
      }
    }
  }

  #parent(): NodeId | null {
    for (let at = this.#stack.length - 1; at >= 0; at--) {
      const frame = this.#stack[at] as Frame;
      if (frame.kind === "item" || frame.kind === "quote" || frame.kind === "html") {
        return frame.id;
      }
    }
    return null;
  }

  #popHtmlFrames(): void {
    while (this.#stack.length > 0 && (this.#stack[this.#stack.length - 1] as Frame).kind === "html") {
      this.#stack.pop();
    }
  }

  #popHtmlAbove(index: number): void {
    while (this.#stack.length - 1 > index) {
      const top = this.#stack[this.#stack.length - 1] as Frame;
      if (top.kind !== "html") break;
      this.#stack.pop();
    }
  }

  #closeHtmlTag(tag: string): void {
    for (let at = this.#stack.length - 1; at >= 0; at--) {
      const frame = this.#stack[at] as Frame;
      if (frame.kind !== "html") return;
      if (frame.tag === tag) {
        this.#stack.length = at;
        return;
      }
    }
  }

  #emitHtmlBlock(lines: string[]): void {
    const raw = lines.length === 1 ? (lines[0] as string) : lines.join("\n");
    const policy = this.#policy;
    const tokens = tokenizeHtml(raw, policy);
    let suppressRaw: string | null = null;
    for (const token of tokens) {
      if (token.kind === "text") {
        if (suppressRaw === null && token.text.length > 0) {
          this.#target.appendText(this.#parent(), token.text);
        }
        continue;
      }
      if (token.kind === "open") {
        if (suppressRaw !== null) continue;
        if (!token.allowed) {
          if (token.rawText) suppressRaw = token.tag;
          continue;
        }
        const attrs = token.attrs;
        const id = this.#target.appendEmpty(this.#parent(), token.tag, attrs ?? undefined);
        if (!token.voidTag) this.#stack.push({ kind: "html", id, tag: token.tag });
        continue;
      }
      if (token.kind === "close") {
        if (suppressRaw !== null) {
          if (suppressRaw === token.tag) suppressRaw = null;
          continue;
        }
        if (!token.allowed) continue;
        this.#closeHtmlTag(token.tag);
        continue;
      }
    }
  }

  #ancestorItems(): NodeId[] {
    const ancestors: NodeId[] = [];
    for (const frame of this.#stack) {
      if (frame.kind === "item") ancestors.push(frame.id);
    }
    return ancestors;
  }

  #applyBlock(block: Block): void {
    const top = this.#stack[this.#stack.length - 1];
    const bare = block.kind === "paragraph" && top !== undefined && top.kind === "item" && !top.loose;
    let parent: NodeId | null;
    if (bare) parent = (top as ItemFrame).id;
    else if (top === undefined) parent = null;
    else if (top.kind === "item" || top.kind === "quote" || top.kind === "html") parent = top.id;
    else parent = this.#parent();
    if (block.kind === "html") {
      this.#emitHtmlBlock(block.lines);
      return;
    }
    if (block.kind === "rule") {
      this.#target.appendEmpty(parent, "hr");
      return;
    }
    if (block.kind === "fence" || block.kind === "code") {
      const pre = this.#target.appendEmpty(parent, "pre");
      const text = block.lines.join("\n");
      const language =
        block.kind === "fence" && block.language !== undefined
          ? decodeEscapesAndEntities(block.language)
          : undefined;
      this.#target.append(
        pre,
        "code",
        text === "" ? "" : `${text}\n`,
        language === undefined ? undefined : { class: `language-${language}` },
      );
      return;
    }
    const heading = block.kind === "heading";
    const tag = heading ? `h${block.level ?? 1}` : "p";
    const inlineOptions = heading ? this.#inlineNoBreaks : this.#inlineBreaks;
    const parsed = parseInlineLines(block.lines, inlineOptions);
    if (block.task === undefined) {
      if (parsed.plain !== undefined) {
        if (bare) this.#target.appendText(parent as NodeId, parsed.plain);
        else this.#target.append(parent, tag, parsed.plain);
        return;
      }
      const only = parsed.nodes.length === 1 ? parsed.nodes[0] : undefined;
      if (
        parsed.unresolved.length === 0 &&
        only !== undefined &&
        only.kind === "text" &&
        only.text !== ""
      ) {
        if (bare) this.#target.appendText(parent as NodeId, only.text);
        else this.#target.append(parent, tag, only.text);
        return;
      }
    }
    const id = bare ? (parent as NodeId) : this.#target.appendEmpty(parent, tag);
    if (block.task !== undefined) {
      this.#target.appendEmpty(id, "input", taskCheckboxAttrs(block.task.checked));
    }
    if (parsed.plain !== undefined) {
      this.#target.appendText(id, parsed.plain);
    } else {
      emitInlineNodes(this.#target, id, parsed.nodes);
    }
    if (parsed.unresolved.length === 0) return;
    if (bare) {
      for (let at = this.#journalFloor; at < this.#stack.length; at++) {
        const frame = this.#stack[at] as Frame;
        if (frame.kind === "item") {
          for (const label of parsed.unresolved) {
            (frame.unresolved ??= new Set()).add(label);
          }
        }
      }
      return;
    }
    this.#retainedBlocks.push({
      id,
      tag,
      task: block.task,
      lines: block.lines,
      heading,
      unresolved: new Set(parsed.unresolved),
      ancestors: this.#ancestorItems(),
      discarded: false,
    });
  }

  #applyLoose(fragment: ParseFragment): void {
    // A sibling flip arrives after its item closed, with the flipping list
    // itself on top; a new-block flip arrives with the open item on top.
    let top: Frame | undefined = this.#stack[this.#stack.length - 1];
    if (top !== undefined && top.kind === "html") {
      top = undefined;
      for (let at = this.#stack.length - 2; at >= 0; at--) {
        const frame = this.#stack[at] as Frame;
        if (frame.kind !== "html") {
          top = frame;
          break;
        }
      }
    }
    if (top === undefined || top.kind === "quote") return;
    const list = top.kind === "item" ? top.list : top;
    // Ancestors journal the flip so their replays reproduce it; the
    // flipping list's own items replay loose already.
    const listIdx = this.#stack.indexOf(list);
    for (let at = this.#journalFloor; at < listIdx; at++) {
      const frame = this.#stack[at] as Frame;
      if (frame.kind === "item") frame.journal.push(fragment);
    }
    list.loose = true;
    for (const item of [...list.items]) {
      item.loose = true;
      this.#replayItem(item);
    }
    if (top.kind === "item") {
      top.loose = true;
      this.#replayOpenItem(top);
    }
  }

  #replayOpenItem(item: ItemFrame): void {
    const itemIndex = this.#stack.indexOf(item);
    if (itemIndex >= 0) this.#popHtmlAbove(itemIndex);
    this.#discardSubtree(item.id);
    const journal = item.journal;
    item.journal = [];
    item.unresolved = null;
    item.id = this.#target.replaceWithEmpty(item.id, "li");
    const floor = this.#journalFloor;
    this.#journalFloor = this.#stack.indexOf(item);
    for (const fragment of journal) this.apply(fragment);
    this.#journalFloor = floor;
  }

  #replayItem(item: ItemFrame): void {
    const itemIndex = this.#stack.indexOf(item);
    if (itemIndex >= 0) this.#popHtmlAbove(itemIndex);
    this.#discardSubtree(item.id);
    const journal = item.journal;
    item.journal = [];
    item.unresolved = null;
    item.id = this.#target.replaceWithEmpty(item.id, "li");
    this.#stack.push(item);
    this.#openItems++;
    const floor = this.#journalFloor;
    this.#journalFloor = this.#stack.length - 1;
    for (const fragment of journal) this.apply(fragment);
    this.#journalFloor = floor;
    this.#stack.pop();
    this.#openItems--;
  }

  #discardSubtree(rootId: NodeId): void {
    for (const entry of this.#retainedBlocks) {
      if (entry.id === rootId || entry.ancestors.includes(rootId)) entry.discarded = true;
    }
    for (const entry of this.#retainedItems) {
      if (entry.frame.id === rootId || entry.frame.ancestors.includes(rootId)) entry.discarded = true;
    }
  }

  #resolveForwardRefs(label: string): void {
    if (this.#retainedBlocks.length === 0 && this.#retainedItems.length === 0) return;
    const blocks = this.#retainedBlocks.filter((entry) => !entry.discarded && entry.unresolved.has(label));
    const items = this.#retainedItems.filter(
      (entry) => !entry.discarded && entry.frame.unresolved !== null && entry.frame.unresolved.has(label),
    );
    type Unit =
      | { depth: number; block: RetainedBlock; item: null }
      | { depth: number; block: null; item: RetainedItem };
    const units: Unit[] = [];
    for (const entry of blocks) units.push({ depth: entry.ancestors.length, block: entry, item: null });
    for (const entry of items) {
      units.push({ depth: entry.frame.ancestors.length, block: null, item: entry });
    }
    // Ancestors first: replaying a unit discards its whole subtree.
    units.sort((a, b) => a.depth - b.depth);
    for (const unit of units) {
      if (unit.item !== null) {
        if (
          unit.item.discarded ||
          unit.item.frame.unresolved === null ||
          !unit.item.frame.unresolved.has(label)
        ) {
          continue;
        }
        this.#replayItem(unit.item.frame);
        // The replay refreshed this unit: only its descendants stay
        // discarded, so later definitions still find it.
        unit.item.discarded = false;
        continue;
      }
      const block = unit.block;
      if (block.discarded || !block.unresolved.has(label)) continue;
      this.#discardSubtree(block.id);
      block.id = this.#target.replaceWithEmpty(block.id, block.tag, block.attrs);
      if (block.task !== undefined) {
        this.#target.appendEmpty(block.id, "input", taskCheckboxAttrs(block.task.checked));
      }
      const parsed = parseInlineLines(block.lines, block.heading ? this.#inlineNoBreaks : this.#inlineBreaks);
      if (parsed.plain !== undefined) {
        this.#target.appendText(block.id, parsed.plain);
      } else {
        emitInlineNodes(this.#target, block.id, parsed.nodes);
      }
      block.unresolved = new Set(parsed.unresolved);
      block.discarded = false;
    }
    this.#retainedBlocks = this.#retainedBlocks.filter((entry) => !entry.discarded && entry.unresolved.size > 0);
    this.#retainedItems = this.#retainedItems.filter(
      (entry) =>
        !entry.discarded &&
        entry.frame.unresolved !== null &&
        entry.frame.unresolved.size > 0,
    );
  }

  #applyTableHead(header: string[], aligns: Array<"left" | "center" | "right" | null>): void {
    const table = this.#target.appendEmpty(this.#parent(), "table");
    const head = this.#target.appendEmpty(table, "thead");
    const headRow = this.#target.appendEmpty(head, "tr");
    for (let col = 0; col < header.length; col++) {
      const align = aligns[col] ?? null;
      const attrs = align === null ? undefined : { align };
      const cell = this.#target.appendEmpty(headRow, "th", attrs);
      this.#fillCell(cell, "th", header[col] ?? "", attrs);
    }
    this.#table = { table, body: null, aligns, width: header.length };
  }

  #applyTableRow(cells: string[]): void {
    const table = this.#table;
    if (table === null) return;
    table.body ??= this.#target.appendEmpty(table.table, "tbody");
    const row = this.#target.appendEmpty(table.body, "tr");
    for (let col = 0; col < table.width; col++) {
      const align = table.aligns[col] ?? null;
      const attrs = align === null ? undefined : { align };
      const cell = this.#target.appendEmpty(row, "td", attrs);
      this.#fillCell(cell, "td", cells[col] ?? "", attrs);
    }
  }

  #fillCell(
    id: NodeId,
    tag: string,
    text: string,
    attrs?: Record<string, string>,
  ): void {
    const parsed = parseInlineLines([text], this.#inlineBreaks);
    if (parsed.plain !== undefined) {
      this.#target.appendText(id, parsed.plain);
      return;
    }
    emitInlineNodes(this.#target, id, parsed.nodes);
    if (parsed.unresolved.length === 0) return;
    this.#retainedBlocks.push({
      id,
      tag,
      attrs,
      lines: [text],
      heading: false,
      unresolved: new Set(parsed.unresolved),
      ancestors: this.#ancestorItems(),
      discarded: false,
    });
  }
}
