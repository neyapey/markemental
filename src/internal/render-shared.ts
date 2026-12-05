import { HTMLTarget, NodeId } from "../api/html-target";
import { Block } from "./block";
import { appendInline, splitHardBreak } from "./parser/inline";

/** An open list waiting for more items (possibly nested). */
interface OpenListFrame {
  /** Target the list subtree is bound to. */
  scope: HTMLTarget;
  /** Committed list id items append to. */
  id: NodeId;
  /** Latest item; nested lists open inside it. Null until the first item. */
  currentItem: NodeId | null;
}

/**
 * Tracks open lists so items — including nested ones — commit to the
 * right container as they arrive.
 *
 * @remarks
 * Internal helper owned by a renderer. Both flavors use it; the `gfm`
 * flag only switches inline parsing inside items.
 *
 * Each frame binds the target that was current when its list opened, so
 * a mid-stream retarget drains open lists into the old target instead of
 * crashing on unknown ids; only newly opened lists bind the new target.
 *
 * @internal
 */
export class ListStack {
  private _target: HTMLTarget;
  private _gfm: boolean;
  private _open: OpenListFrame[] = [];

  /**
   * @param target - Destination for newly opened root lists.
   * @param gfm - Enable GFM-only inlines inside items.
   */
  constructor(target: HTMLTarget, gfm: boolean) {
    this._target = target;
    this._gfm = gfm;
  }

  /**
   * Point the stack at another target; newly opened root lists go there.
   * Already open lists stay bound to their own target.
   *
   * @param target - Target receiving future output.
   */
  setTarget(target: HTMLTarget): void {
    this._target = target;
  }

  /**
   * Commit a list container, nested inside the latest item when one is open.
   *
   * @param ordered - Whether the list is ordered (`ol`) or bullet (`ul`).
   */
  openList(ordered: boolean): void {
    const top = this._open[this._open.length - 1];
    const scope = top?.scope ?? this._target;
    const parent = top?.currentItem ?? null;
    const list = scope.createElement(ordered ? "ol" : "ul");
    scope.appendChild(parent, list);
    this._open.push({ scope, id: list, currentItem: null });
  }

  /**
   * Commit one item to the innermost open list.
   *
   * @param text - Raw item text after the marker.
   */
  addItem(text: string): void {
    const top = this._open[this._open.length - 1] as OpenListFrame;
    const item = top.scope.createElement("li");
    appendInline(top.scope, item, text, this._gfm);
    top.scope.appendChild(top.id, item);
    top.currentItem = item;
  }

  /**
   * Close the innermost open list.
   */
  closeList(): void {
    this._open.pop();
  }
}

/**
 * Write one parsed leaf block to the target.
 *
 * @param target - Destination for rendered output.
 * @param block - Parsed block to write.
 * @param gfm - Enable GFM-only inlines.
 *
 * @internal
 */
export function renderLeafBlock(target: HTMLTarget, block: Block, gfm: boolean): void {
  switch (block.kind) {
    case "heading": {
      const heading = target.createElement(`h${block.level ?? 1}`);
      appendJoinedLines(target, heading, block.lines, gfm);
      target.appendChild(null, heading);
      break;
    }
    case "paragraph": {
      const paragraph = target.createElement("p");
      appendParagraphLines(target, paragraph, block.lines, gfm);
      target.appendChild(null, paragraph);
      break;
    }
    case "fence": {
      const pre = target.createElement("pre");
      const code = target.createElement(
        "code",
        block.language === undefined ? {} : { class: `language-${block.language}` },
      );
      const text = block.lines.join("\n");
      target.appendChild(code, target.createTextNode(text === "" ? "" : `${text}\n`));
      target.appendChild(pre, code);
      target.appendChild(null, pre);
      break;
    }
    case "quote": {
      const quote = target.createElement("blockquote");
      const body = target.createElement("p");
      appendJoinedLines(target, body, block.lines, gfm);
      target.appendChild(quote, body);
      target.appendChild(null, quote);
      break;
    }
    case "rule":
      target.appendChild(null, target.createElement("hr"));
      break;
  }
}

/**
 * Write paragraph lines into a parent, honoring two-space hard breaks.
 *
 * @param target - Destination for rendered output.
 * @param parentId - Node the lines append to.
 * @param lines - Raw paragraph lines.
 * @param gfm - Enable GFM-only inlines.
 *
 * @internal
 */
export function appendParagraphLines(
  target: HTMLTarget,
  parentId: NodeId,
  lines: string[],
  gfm: boolean,
): void {
  lines.forEach((line, at) => {
    const { text, hardBreak } = splitHardBreak(line);
    appendInline(target, parentId, text, gfm);
    if (at < lines.length - 1) {
      if (hardBreak) target.appendChild(parentId, target.createElement("br"));
      else target.appendChild(parentId, target.createTextNode(" "));
    }
  });
}

function appendJoinedLines(
  target: HTMLTarget,
  parentId: NodeId,
  lines: string[],
  gfm: boolean,
): void {
  lines.forEach((line, at) => {
    if (at > 0) target.appendChild(parentId, target.createTextNode(" "));
    appendInline(target, parentId, line, gfm);
  });
}
