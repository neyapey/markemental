import { HTMLTarget, NodeId } from "../../api/target";
import { Block } from "./block";
import { appendInline, splitHardBreak } from "./parser/inline";

/** An open list waiting for more items (possibly nested). */
interface OpenListFrame {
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
 * @internal
 */
export class ListStack {
  private _target: HTMLTarget;
  private _gfm: boolean;
  private _open: OpenListFrame[] = [];

  /**
   * @param target - Destination for committed lists.
   * @param gfm - Enable GFM-only inlines inside items.
   */
  constructor(target: HTMLTarget, gfm: boolean) {
    this._target = target;
    this._gfm = gfm;
  }

  /**
   * Commit a list container, nested inside the latest item when one is open.
   *
   * @param ordered - Whether the list is ordered (`ol`) or bullet (`ul`).
   */
  openList(ordered: boolean): void {
    const top = this._open[this._open.length - 1];
    const parent = top?.currentItem ?? null;
    const list = this._target.appendEmpty(parent, ordered ? "ol" : "ul");
    this._open.push({ id: list, currentItem: null });
  }

  /**
   * Commit one item to the innermost open list.
   *
   * @param text - Raw item text after the marker.
   */
  addItem(text: string): void {
    const top = this._open[this._open.length - 1] as OpenListFrame;
    const item = this._target.appendEmpty(top.id, "li");
    appendInline(this._target, item, text, this._gfm);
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
      const heading = target.appendEmpty(null, `h${block.level ?? 1}`);
      appendJoinedLines(target, heading, block.lines, gfm);
      break;
    }
    case "paragraph": {
      const paragraph = target.appendEmpty(null, "p");
      appendParagraphLines(target, paragraph, block.lines, gfm);
      break;
    }
    case "fence": {
      const pre = target.appendEmpty(null, "pre");
      const text = block.lines.join("\n");
      target.append(
        pre,
        "code",
        text === "" ? "" : `${text}\n`,
        block.language === undefined ? {} : { class: `language-${block.language}` },
      );
      break;
    }
    case "quote": {
      const quote = target.appendEmpty(null, "blockquote");
      const body = target.appendEmpty(quote, "p");
      appendJoinedLines(target, body, block.lines, gfm);
      break;
    }
    case "rule":
      target.appendEmpty(null, "hr");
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
      if (hardBreak) target.appendEmpty(parentId, "br");
      else target.appendText(parentId, " ");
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
    if (at > 0) target.appendText(parentId, " ");
    appendInline(target, parentId, line, gfm);
  });
}
