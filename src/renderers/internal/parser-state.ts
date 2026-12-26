import {
  cloneScan,
  consumeIndent,
  consumeIndentRun,
  consumeQuoteMarker,
  consumeQuoteMarkerAt,
  isBlankLine,
  isFenceClose,
  isRuleLineAt,
  matchFenceOpenAt,
  matchHeadingAt,
  matchListMarker,
  matchListMarkerAt,
  matchSetextUnderlineAt,
  measureIndent,
  restText,
  startScan,
  type ListMarker,
  type ScanState,
} from "./parser/blocks";
import {
  parseLinkLabel,
  scanBareDest,
  scanLinkTitle,
  scanPointyDest,
  skipLinkGap,
  validLabelContent,
} from "./parser/inline";
import { normalizeLabel } from "./parser/text";
import { htmlBlockEnds, matchHtmlBlockStart } from "./html";
import type { SanitizerMode } from "../sanitizer";
import type { Block } from "./block";
import type { ParseFragment, TableAlignment } from "./fragments";

interface QuoteFrame {
  kind: "quote";
}

interface ListFrame {
  kind: "list";
  ordered: boolean;
  listKind: string;
  start: number;
  loose: boolean;
}

interface ItemFrame {
  kind: "item";
  contentIndent: number;
  blocks: number;
  trailingBlank: boolean;
  /** True once a blank stranded an empty item: only siblings rejoin it. */
  abandoned: boolean;
}

type Frame = QuoteFrame | ListFrame | ItemFrame;

/**
 * Sentinel `_matchContainers` returns after a sibling marker consumed the
 * whole line: the remainder already opened its blocks, so the caller
 * returns without further processing.
 */
const SIBLING_DONE = -1;

const QUOTE_START: ParseFragment = { kind: "quoteStart" };
const QUOTE_END: ParseFragment = { kind: "quoteEnd" };
const ITEM_START: ParseFragment = { kind: "itemStart" };
const ITEM_END: ParseFragment = { kind: "itemEnd" };
const LIST_LOOSE: ParseFragment = { kind: "listLoose" };
const LIST_END: ParseFragment = { kind: "listEnd" };
const TABLE_END: ParseFragment = { kind: "tableEnd" };

type Leaf =
  | { kind: "para"; lines: string[]; task?: { checked: boolean; rest?: string } }
  | { kind: "fence"; marker: string; length: number; indent: number; info: string; content: string[] }
  | { kind: "code"; lines: string[]; heldLines: string[] }
  | { kind: "def"; lines: string[] }
  | { kind: "html"; type: number; lines: string[] };

function paragraphBlock(leaf: Extract<Leaf, { kind: "para" }>): Block {
  const task = leaf.task;
  if (task === undefined) {
    return { kind: "paragraph", lines: leaf.lines };
  }
  if (task.rest === undefined) {
    return { kind: "paragraph", lines: leaf.lines, task: { checked: task.checked } };
  }
  const lines = leaf.lines.slice();
  lines[0] = task.rest;
  return { kind: "paragraph", lines, task: { checked: task.checked } };
}

/**
 * Shared incremental line-driven parser for block structure.
 *
 * @remarks
 * Internal base owned by the flavor states below. See SPEC.md §7
 * for buffering, holdback, and fragment rules. Truly private
 * state uses `#` like everywhere else; `protected` members stay
 * underscore-prefixed because `#` members cannot cross the
 * base/subclass boundary.
 *
 * @internal
 */
export class BlockParserState {
  protected _frames: Frame[] = [];
  protected _leaf: Leaf | null = null;
  protected _refs = new Map<string, { dest: string; title: string | null }>();

  /**
   * @param emit - Receives parse fragments in document order.
   * @param _getMode - Reads the active sanitizer mode.
   */
  constructor(
    protected _emit: (fragment: ParseFragment) => void,
    protected _getMode: () => SanitizerMode = () => "sanitize",
  ) {}

  /**
   * Feed one source line; completed fragments emit to the handler.
   *
   * @param line - Next source line, without its line break.
   */
  addLine(line: string): void {
    if (this._leaf?.kind === "fence") {
      this._fenceLine(line);
      return;
    }
    if (this._leaf?.kind === "html") {
      this._htmlLine(line);
      return;
    }
    if (isBlankLine(line)) {
      this._blankLine(line);
      return;
    }
    this._contentLine(line);
  }

  /**
   * Close every open context and emit the trailing remainder.
   */
  flush(): void {
    this._finalizeLeaf();
    this._closeFrames(0);
  }

  /**
   * Look up a reference definition by normalized label.
   *
   * @param label - Normalized label.
   * @returns Raw destination and title, or null when undefined.
   */
  getRef(label: string): { dest: string; title: string | null } | null {
    return this._refs.get(label) ?? null;
  }

  /**
   * Feed a line to the open fence: matching containers strip prefixes and
   * the remainder either closes the fence or appends content. Anything
   * else ends the fence and reprocesses the line outside it.
   *
   * @param line - Next source line.
   */
  protected _fenceLine(line: string): void {
    const fence = this._leaf as Extract<Leaf, { kind: "fence" }>;
    const s = startScan();
    const matched = this._matchContainers(line, s);
    if (matched === SIBLING_DONE) return;
    const blank = isBlankLine(line);
    if (matched < this._frames.length) {
      // Fenced code takes no lazy lines: anything unmatched ends it.
      this._finalizeLeaf();
      this._closeFrames(matched);
      if (blank) this._blankLine(line);
      else this._contentLine(line);
      return;
    }
    if (!blank && isFenceClose(line, s, fence.marker, fence.length)) {
      this._emitBlock({
        kind: "fence",
        lines: fence.content,
        language: firstInfoWord(fence.info),
      });
      this._leaf = null;
      return;
    }
    if (fence.indent > 0) {
      const indent = measureIndent(line, s);
      if (indent > 0) consumeIndent(line, s, Math.min(fence.indent, indent));
    }
    fence.content.push(restText(line, s));
  }

  /**
   * Feed a line to the open HTML block: matching containers strip prefixes;
   * types 1–5 accept blank lines, while types 6–7 end at a blank line or an
   * unmatched container. Types 1–5 end when their closing pattern appears.
   *
   * @param line - Next source line.
   */
  protected _htmlLine(line: string): void {
    const leaf = this._leaf as Extract<Leaf, { kind: "html" }>;
    const s = startScan();
    const matched = this._matchContainers(line, s);
    if (matched === SIBLING_DONE) return;
    const blank = isBlankLine(line);
    if (matched < this._frames.length) {
      this._finalizeLeaf();
      this._closeFrames(matched);
      if (blank) this._blankLine(line);
      else this._contentLine(line);
      return;
    }
    if (blank && leaf.type >= 6) {
      this._finalizeLeaf();
      this._blankLine(line);
      return;
    }
    const content = restText(line, s);
    leaf.lines.push(content);
    if (leaf.type <= 5 && htmlBlockEnds(leaf.type, content)) {
      this._finalizeLeaf();
    }
  }

  /**
   * Open an HTML block leaf for a matched start line.
   *
   * @param line - Start line.
   * @param s - Scan at the content start (container prefixes stripped).
   * @param type - CommonMark HTML block type 1–7.
   */
  protected _startHtmlBlock(line: string, s: ScanState, type: number): void {
    const content = restText(line, s);
    if (type <= 5 && htmlBlockEnds(type, content)) {
      this._emitBlock({ kind: "html", lines: [content] });
      return;
    }
    this._leaf = { kind: "html", type, lines: [content] };
  }

  /**
   * Match open containers against a line outer to inner, consuming their
   * prefixes into the scan. Sibling list items close and reopen inline.
   *
   * @param line - Next source line.
   * @param s - Scan to advance past matched prefixes.
   * @returns How many leading frames matched.
   */
  protected _matchContainers(line: string, s: ScanState): number {
    const blank = isBlankLine(line);
    let k = 0;
    while (k < this._frames.length) {
      const frame = this._frames[k] as Frame;
      if (frame.kind === "quote") {
        if (!consumeQuoteMarker(line, s)) return k;
        k++;
        continue;
      }
      if (frame.kind === "list") {
        const item = this._frames[k + 1] as ItemFrame | undefined;
        // A bare list only exists transiently while reprocessing a line
        // that closed its item: nothing more can match below it.
        if (item === undefined || item.kind !== "item") return k;
        // A blank line matches item indents vacuously: there is no content
        // to contradict them. Quotes still need their marker.
        if (blank) {
          k += 2;
          continue;
        }
        const marker = matchListMarker(line, s);
        if (
          marker !== null &&
          !isRuleLineAt(line, marker.startOffset) &&
          marker.ordered === frame.ordered &&
          marker.kind === frame.listKind &&
          (item.abandoned || marker.indent < item.contentIndent)
        ) {
          this._siblingItem(k, marker);
          this._blockStarts(line, marker.content);
          this._clearTrailingBlanks();
          return SIBLING_DONE;
        }
        if (item.abandoned) return k;
        if (!consumeIndent(line, s, item.contentIndent)) return k;
        k += 2;
        continue;
      }
      return k;
    }
    return k;
  }

  /**
   * Close the current item of the list at `k` and open a sibling, emitting
   * the boundary. A trailing blank between the items loosens the list.
   *
   * @param k - Index of the list frame.
   * @param marker - The sibling marker (its start is disregarded).
   */
  protected _siblingItem(k: number, marker: ListMarker): void {
    const old = this._frames[k + 1] as ItemFrame;
    // The loosen flip emits after closing: the renderer applies it to the
    // innermost open list, which is only this one once nested containers
    // below the old item are gone.
    const loosens = old.trailingBlank;
    this._finalizeLeaf();
    this._closeFrames(k + 1);
    if (loosens) this._loosen(k);
    this._frames.push({
      kind: "item",
      contentIndent: marker.contentIndent,
      blocks: 0,
      trailingBlank: false,
      abandoned: false,
    });
    this._emit(ITEM_START);
  }

  /**
   * Mark the list at `k` loose, telling the renderer to correct committed
   * items. Only the first flip emits.
   *
   * @param k - Index of the list frame.
   */
  protected _loosen(k: number): void {
    const frame = this._frames[k] as ListFrame;
    if (frame.loose) return;
    frame.loose = true;
    this._emit(LIST_LOOSE);
  }

  /**
   * Process a non-blank line with no fence open: match containers, then
   * either continue lazily, close and reprocess, or open blocks.
   *
   * @param line - Next source line.
   * @returns True when the line added visible content.
   */
  protected _contentLine(line: string): boolean {
    if (this._frames.length === 0) {
      return this._blockStarts(line, startScan());
    }
    const s = startScan();
    let matched = this._matchContainers(line, s);
    if (matched === SIBLING_DONE) return true;
    // An abandoned item strands its list too: only a sibling marker (taken
    // during matching) rejoins it.
    const stranded = this._frames[matched] as Frame | undefined;
    if (stranded?.kind === "item" && stranded.abandoned) matched--;
    if (isBlankRemainder(line, s)) {
      // A blank remainder spares lists even when deeper containers did not
      // match: the line is blank where it counts.
      this._blankLine(line);
      return false;
    }
    if (matched < this._frames.length) {
      if (this._leaf?.kind === "para" && lazyContinues(line, s, this._getMode())) {
        this._leaf.lines.push(stripLeadingSpacesTabs(restText(line, s)));
        this._clearTrailingBlanks();
        return true;
      }
      this._finalizeLeaf();
      this._closeFrames(matched);
      return this._contentLine(line);
    }
    const visible = this._blockStarts(line, s);
    if (visible) this._clearTrailingBlanks();
    return visible;
  }

  /**
   * Open blocks for a remainder whose containers all matched.
   *
   * @param line - Next source line.
   * @param s - Scan at the remainder.
   * @returns True when the remainder added visible content.
   */
  protected _blockStarts(line: string, s: ScanState): boolean {
    if (this._leaf?.kind === "code") {
      if (measureIndent(line, s) >= 4) {
        const code = this._leaf;
        code.lines.push(...code.heldLines);
        code.heldLines.length = 0;
        consumeIndent(line, s, 4);
        code.lines.push(restText(line, s));
        return true;
      }
      this._finalizeLeaf();
    }
    const probe = cloneScan(s);
    const indent = consumeIndentRun(line, probe);
    if (probe.offset >= line.length) {
      // A blank remainder after a fresh opener (empty item, bare quote
      // marker) opens nothing: the line itself was not blank, so no blank
      // processing applies. True blank remainders route through
      // `_contentLine`, which calls `_blankLine` directly.
      return false;
    }
    if (this._leaf?.kind === "def") {
      const text = restText(line, s);
      const candidate = [...this._leaf.lines, text];
      const parsed = parseRefdef(candidate);
      if (parsed.status === "extendable") {
        this._leaf.lines.push(text);
        return false;
      }
      if (parsed.status === "complete" && parsed.consumed > this._leaf.lines.length) {
        this._storeRef(parsed);
        this._leaf = null;
        return false;
      }
      if (parsed.status === "complete") {
        this._storeRef(parsed);
        this._leaf = null;
        return this._contentLine(line);
      }
      const para = this._leaf.lines;
      this._openInItem();
      this._leaf = { kind: "para", lines: para };
      return this._blockStarts(line, s);
    }
    const offset = probe.offset;
    if (indent <= 3) {
      const code = line.charCodeAt(offset);
      if (code === 60 && this._getMode() !== "escape") {
        const htmlType = matchHtmlBlockStart(line, offset, this._leaf?.kind === "para");
        if (htmlType !== null) {
          this._closePara();
          this._openInItem();
          this._startHtmlBlock(line, s, htmlType);
          return true;
        }
      }
      if (code === 62) {
        if (consumeQuoteMarkerAt(line, probe)) {
          this._closePara();
          this._openInItem();
          this._frames.push({ kind: "quote" });
          this._emit(QUOTE_START);
          this._blockStarts(line, probe);
          return true;
        }
      } else if (code === 35) {
        const heading = matchHeadingAt(line, offset);
        if (heading !== null) {
          this._closePara();
          this._openInItem();
          this._emitBlock({ kind: "heading", lines: [heading.text], level: heading.level });
          return true;
        }
      } else if (code === 96 || code === 126) {
        const fence = matchFenceOpenAt(line, offset, indent);
        if (fence !== null) {
          this._closePara();
          this._openInItem();
          this._leaf = {
            kind: "fence",
            marker: fence.marker,
            length: fence.length,
            indent: fence.indent,
            info: fence.info,
            content: [],
          };
          return true;
        }
      } else if (code === 61 || code === 45) {
        if (this._leaf?.kind === "para") {
          const setext = matchSetextUnderlineAt(line, offset);
          if (setext !== null) {
            // Converting the open paragraph reuses its block count: it stays one.
            const lines = this._leaf.lines.map(stripTrailingSpacesTabs);
            this._leaf = null;
            this._emitBlock({ kind: "heading", lines, level: setext });
            return true;
          }
        }
        if (code === 45) {
          if (isRuleLineAt(line, offset)) {
            this._openRule();
            return true;
          }
          const marker = matchListMarkerAt(line, probe, indent);
          if (marker !== null && this._listInterrupts(marker)) {
            this._openList(line, marker);
            return true;
          }
        }
      } else if (code === 42 || code === 95) {
        if (isRuleLineAt(line, offset)) {
          this._openRule();
          return true;
        }
        if (code === 42) {
          const marker = matchListMarkerAt(line, probe, indent);
          if (marker !== null && this._listInterrupts(marker)) {
            this._openList(line, marker);
            return true;
          }
        }
      } else if (code === 43) {
        const marker = matchListMarkerAt(line, probe, indent);
        if (marker !== null && this._listInterrupts(marker)) {
          this._openList(line, marker);
          return true;
        }
      } else if (code >= 48 && code <= 57) {
        const marker = matchListMarkerAt(line, probe, indent);
        if (marker !== null && this._listInterrupts(marker)) {
          this._openList(line, marker);
          return true;
        }
      } else if (code === 91 && this._leaf?.kind !== "para") {
        const defStart = matchRefdefStartAt(line, offset);
        if (defStart !== null) {
          this._leaf = { kind: "def", lines: [restText(line, s)] };
          const parsed = parseRefdef(this._leaf.lines);
          if (parsed.status === "complete") {
            this._storeRef(parsed);
            this._leaf = null;
            return false;
          } else if (parsed.status === "invalid") {
            this._openInItem();
            this._leaf = { kind: "para", lines: this._leaf.lines };
            return true;
          }
          return false;
        }
      }
    }
    if (this._leaf?.kind !== "para" && indent >= 4) {
      this._openInItem();
      consumeIndent(line, s, 4);
      this._leaf = { kind: "code", lines: [restText(line, s)], heldLines: [] };
      return true;
    }
    if (this._tryTableStart(line, s)) return true;
    this._paraText(restText(line, probe));
    return true;
  }

  /**
   * Open a rule block, closing an open paragraph first.
   */
  protected _openRule(): void {
    this._closePara();
    this._openInItem();
    this._emitBlock({ kind: "rule", lines: [] });
  }

  /**
   * Open a list and its first item, then classify the rest of the line.
   *
   * @param line - Source line.
   * @param marker - The list marker that opened the item.
   */
  protected _openList(line: string, marker: ListMarker): void {
    this._closePara();
    this._openInItem();
    this._frames.push({
      kind: "list",
      ordered: marker.ordered,
      listKind: marker.kind,
      start: marker.start,
      loose: false,
    });
    this._emit({ kind: "listStart", ordered: marker.ordered, start: marker.start });
    this._frames.push({
      kind: "item",
      contentIndent: marker.contentIndent,
      blocks: 0,
      trailingBlank: false,
      abandoned: false,
    });
    this._emit(ITEM_START);
    this._blockStarts(line, marker.content);
  }

  /**
   * Classify a line that matches no CommonMark opener. The base parser has
   * no pipe syntax, so this never consumes; {@link GFMState} overrides it
   * to start table candidates.
   *
   * @param _line - Next source line.
   * @param _s - Scan at the remainder.
   * @returns Always false here.
   */
  protected _tryTableStart(_line: string, _s: ScanState): boolean {
    void _line;
    void _s;
    return false;
  }

  /**
   * Whether a list marker may start a list here: bullets always interrupt,
   * ordered markers need start 1 by a paragraph, and empty items never do.
   *
   * @param marker - The marker to test.
   * @returns True when a list opens.
   */
  protected _listInterrupts(marker: ListMarker): boolean {
    if (this._leaf?.kind !== "para") return true;
    if (marker.empty) return false;
    if (!marker.ordered) return true;
    return marker.start === 1;
  }

  /**
   * Append paragraph text, opening the paragraph first if needed.
   *
   * @param text - Content text for the line.
   */
  protected _paraText(text: string): void {
    if (this._leaf?.kind !== "para") {
      this._openInItem();
      this._leaf = { kind: "para", lines: [] };
    }
    (this._leaf as Extract<Leaf, { kind: "para" }>).lines.push(text);
  }

  /**
   * Process a blank line: it closes leaves, ends quotes it does not
   * reach, and marks trailing blanks on the items left open. Lists and
   * their items always survive a blank; an item still empty strands as
   * abandoned, rejoinable only by a sibling marker.
   *
   * @param line - The blank source line.
   */
  protected _blankLine(line: string): void {
    if (this._leaf?.kind === "code") {
      // Blank lines inside indented code keep their spaces past the code
      // indent; trailing ones drop when the block closes. The blank only
      // joins the code when its containers match: otherwise the code ends
      // and the blank processes normally.
      const s = startScan();
      if (this._matchContainers(line, s) === this._frames.length) {
        consumeIndent(line, s, Math.min(4, measureIndent(line, s)));
        this._leaf.heldLines.push(restText(line, s));
        return;
      }
    }
    this._finalizeLeaf();
    const scope = this._blankScope(line);
    this._closeFrames(scope.cut);
    for (let i = 0; i < this._frames.length; i++) {
      const frame = this._frames[i] as Frame;
      // Only items inside the blank's scope strand or loosen: a blank
      // nested in a quote is not a blank in the outer item.
      if (frame.kind !== "item" || i <= scope.quotes) continue;
      if (frame.blocks === 0) frame.abandoned = true;
      frame.trailingBlank = true;
    }
  }

  /**
   * Where a blank line cuts and what it touches: quotes must show their
   * marker, while lists and items spare across blanks. A quote the blank
   * does not reach closes with its whole subtree.
   *
   * @param line - The blank source line.
   * @returns First frame index to close, and the deepest matched quote.
   */
  protected _blankScope(line: string): { cut: number; quotes: number } {
    const s = startScan();
    let k = 0;
    let quotes = -1;
    while (k < this._frames.length) {
      const frame = this._frames[k] as Frame;
      if (frame.kind === "quote") {
        if (!consumeQuoteMarker(line, s)) break;
        quotes = k;
        k++;
      } else if (frame.kind === "list") {
        k += 2;
      } else break;
    }
    for (let i = k; i < this._frames.length; i++) {
      if ((this._frames[i] as Frame).kind === "quote") return { cut: i, quotes };
    }
    return { cut: this._frames.length, quotes };
  }

  /**
   * Emit the open leaf, if any, and clear it. Reference candidates resolve
   * to definitions or fall back to paragraph text.
   */
  protected _finalizeLeaf(): void {
    const leaf = this._leaf;
    this._leaf = null;
    if (leaf === null) return;
    if (leaf.kind === "para") {
      this._emitBlock(paragraphBlock(leaf));
    } else if (leaf.kind === "code") {
      this._emitBlock({ kind: "code", lines: leaf.lines });
    } else if (leaf.kind === "fence") {
      this._emitBlock({ kind: "fence", lines: leaf.content, language: firstInfoWord(leaf.info) });
    } else if (leaf.kind === "html") {
      this._emitBlock({ kind: "html", lines: leaf.lines });
    } else {
      const parsed = parseRefdef(leaf.lines, true);
      if (parsed.status === "complete") {
        this._storeRef(parsed);
        // Leftover lines past the definition reopen as paragraph text.
        const rest = leaf.lines.slice(parsed.consumed);
        if (rest.length > 0) {
          this._openInItem();
          this._emitBlock({ kind: "paragraph", lines: rest });
        }
      } else {
        this._openInItem();
        this._emitBlock({ kind: "paragraph", lines: leaf.lines });
      }
    }
  }

  /**
   * Close the open paragraph, if any, emitting it.
   */
  protected _closePara(): void {
    if (this._leaf?.kind === "para") {
      const leaf = this._leaf;
      this._leaf = null;
      this._emitBlock(paragraphBlock(leaf));
    }
  }

  /**
   * Close frames from index `from` inward out, emitting their ends.
   *
   * @param from - First frame index to close.
   */
  protected _closeFrames(from: number): void {
    while (this._frames.length > from) {
      const frame = this._frames.pop() as Frame;
      this._emit(
        frame.kind === "quote"
          ? QUOTE_END
          : frame.kind === "list"
            ? LIST_END
            : ITEM_END,
      );
    }
  }

  /**
   * Clear trailing-blank marks on every open item: a content line reached
   * their scope.
   */
  protected _clearTrailingBlanks(): void {
    for (const frame of this._frames) {
      if (frame.kind === "item") frame.trailingBlank = false;
    }
  }

  /**
   * Count a block opening directly inside an item, loosening its list when
   * a blank separates it from earlier content.
   */
  protected _openInItem(): void {
    const top = this._frames[this._frames.length - 1];
    if (top === undefined || top.kind !== "item") return;
    if (top.trailingBlank && top.blocks > 0) {
      this._loosen(this._frames.length - 2);
    }
    top.trailingBlank = false;
    top.blocks++;
  }

  /**
   * Store a parsed definition, announcing first-seen labels.
   *
   * @param parsed - The completed definition.
   */
  protected _storeRef(parsed: { label: string; dest: string; title: string | null }): void {
    const label = normalizeLabel(parsed.label);
    if (this._refs.has(label)) return;
    this._refs.set(label, { dest: parsed.dest, title: parsed.title });
    this._emit({ kind: "refDef", label });
  }

  /**
   * Emit a leaf block.
   *
   * @param block - The block without its source count.
   */
  protected _emitBlock(block: Block): void {
    this._emit({ kind: "block", block });
  }
}

/**
 * Whether the remainder of a line from a scan is blank.
 */
function isBlankRemainder(line: string, s: ScanState): boolean {
  let i = s.tabFill > 0 ? s.offset + 1 : s.offset;
  for (; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code !== 32 && code !== 9) return false;
  }
  return true;
}

/**
 * Whether an unmatched remainder continues the open paragraph lazily: it
 * must not open a fence, heading, rule, setext underline, quote, or an
 * interrupting list item.
 */
function lazyContinues(line: string, s: ScanState, mode: SanitizerMode): boolean {
  const probe = cloneScan(s);
  const indent = consumeIndentRun(line, probe);
  if (probe.offset >= line.length) return false;
  if (indent > 3) return true;
  const offset = probe.offset;
  const code = line.charCodeAt(offset);
  if (code === 60 && mode !== "escape") {
    return matchHtmlBlockStart(line, offset, true) === null;
  }
  if (code === 62) return false;
  if (code === 96 || code === 126) return matchFenceOpenAt(line, offset, indent) === null;
  if (code === 35) return matchHeadingAt(line, offset) === null;
  if (code === 42 || code === 45) {
    if (isRuleLineAt(line, offset)) return false;
    return matchListMarkerAt(line, probe, indent) === null;
  }
  if (code === 95) return !isRuleLineAt(line, offset);
  if (code === 43 || (code >= 48 && code <= 57)) {
    return matchListMarkerAt(line, probe, indent) === null;
  }
  return true;
}

function stripLeadingSpacesTabs(text: string): string {
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    if (ch !== " " && ch !== "\t") break;
    i++;
  }
  return text.slice(i);
}

function stripTrailingSpacesTabs(text: string): string {
  let end = text.length;
  while (end > 0) {
    const ch = text[end - 1] as string;
    if (ch !== " " && ch !== "\t") break;
    end--;
  }
  return text.slice(0, end);
}

function firstInfoWord(info: string): string | undefined {
  const len = info.length;
  let start = 0;
  while (start < len) {
    const code = info.charCodeAt(start);
    if (code !== 32 && code !== 9) break;
    start++;
  }
  let end = start;
  while (end < len) {
    const code = info.charCodeAt(end);
    if (code === 32 || code === 9) break;
    end++;
  }
  return end === start ? undefined : info.slice(start, end);
}

/**
 * A reference definition label opener: `[label]:` with the label rules.
 */
export interface RefdefStart {
  /** Raw label between the brackets. */
  label: string;
  /** Offset just past the colon, on the same line. */
  afterColon: number;
}

/**
 * Match a reference definition start at the scan: an opening bracket whose
 * label either closes with a colon on this line or stays open to close on
 * a later one. Closed labels without a colon are paragraph text, never
 * candidates.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns The label (possibly empty while open) and colon offset, or null.
 */
export function matchRefdefStart(line: string, s: ScanState): RefdefStart | null {
  const probe = cloneScan(s);
  if (consumeIndentRun(line, probe) > 3) return null;
  return matchRefdefStartAt(line, probe.offset);
}

/**
 * Match a reference definition start from a probe after indentation.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content column.
 * @returns The label (possibly empty while open) and colon offset, or null.
 */
export function matchRefdefStartAt(line: string, offset: number): RefdefStart | null {
  if (offset >= line.length || line.charCodeAt(offset) !== 91) return null;
  const rest = line.slice(offset);
  const label = parseLinkLabel(rest, 0);
  if (label === null) return { label: "", afterColon: -1 };
  if (!validLabelContent(label.text) || rest[label.end] !== ":") return null;
  return { label: label.text, afterColon: offset + label.end + 1 };
}

export interface ParsedRefdef {
  status: "complete" | "extendable" | "invalid";
  label: string;
  dest: string;
  title: string | null;
  consumed: number;
}

/**
 * Parse buffered reference definition candidate lines. A definition is
 * complete once destination and optional title parse with nothing after
 * on their lines; extendable while more lines could still complete it.
 *
 * @remarks
 * Title failures split by line: a title starting on the destination's own
 * line poisons the whole definition when it fails, while a title starting
 * later falls back to a destination-only definition with the title lines
 * reprocessed as fresh content.
 *
 * @param lines - Candidate lines, container prefixes stripped.
 * @param atEnd - True when no more lines can arrive (blank, close, flush):
 * extendable states resolve instead of waiting.
 * @returns The parse outcome with lines consumed when complete.
 */
export function parseRefdef(lines: string[], atEnd = false): ParsedRefdef {
  const text = lines.join("\n");
  const invalid: ParsedRefdef = { status: "invalid", label: "", dest: "", title: null, consumed: 0 };
  const more = (label: string, dest: string): ParsedRefdef => ({
    status: "extendable",
    label,
    dest,
    title: null,
    consumed: 0,
  });
  let i = 0;
  while (text[i] === " " || text[i] === "\t") i++;
  const label = parseLinkLabel(text, i);
  if (label === null) {
    // The label may still close on a later line unless already broken.
    if (!labelViable(text, i) || atEnd) return invalid;
    return more("", "");
  }
  if (!validLabelContent(label.text) || text[label.end] !== ":") return invalid;
  let j = skipLinkGap(text, label.end + 1);
  if (j === -1) return invalid;
  if (j >= text.length) {
    if (atEnd) return invalid;
    return more(label.text, "");
  }
  let dest: string;
  if (text[j] === "<") {
    const pointy = scanPointyDest(text, j);
    if (pointy === null) return invalid;
    dest = pointy.raw;
    j = pointy.end;
  } else {
    const bare = scanBareDest(text, j);
    if (bare === null) return invalid;
    dest = bare.raw;
    j = bare.end;
  }
  const destLine = lineOf(text, j);
  let k = j;
  while (text[k] === " " || text[k] === "\t") k++;
  if (k >= text.length) {
    if (atEnd) return complete(label.text, dest, null, text, j);
    return more(label.text, dest);
  }
  if (text[k] === "\n") {
    let m = k + 1;
    while (text[m] === " " || text[m] === "\t") m++;
    if (m >= text.length) {
      if (atEnd) return complete(label.text, dest, null, text, j);
      return more(label.text, dest);
    }
    if (text[m] === "\n") return complete(label.text, dest, null, text, j);
    const next = text[m] as string;
    if (next !== '"' && next !== "'" && next !== "(") {
      return complete(label.text, dest, null, text, j);
    }
    return finishTitle(text, m, destLine, label.text, dest, invalid, more, atEnd);
  }
  const quote = text[k] as string;
  if (quote !== '"' && quote !== "'" && quote !== "(") return invalid;
  // A same-line title needs separating whitespace; the bare scanner would
  // otherwise have swallowed a pointy-adjacent quote into the destination.
  if (k === j) return invalid;
  return finishTitle(text, k, destLine, label.text, dest, invalid, more, atEnd);
}

function finishTitle(
  text: string,
  at: number,
  destLine: number,
  label: string,
  dest: string,
  invalid: ParsedRefdef,
  more: (label: string, dest: string) => ParsedRefdef,
  atEnd: boolean,
): ParsedRefdef {
  const title = scanLinkTitle(text, at);
  const sameLine = lineOf(text, at) === destLine;
  if (title === null) {
    // An unterminated title waits for more lines unless paren titles
    // already broke their own rule or input ended.
    if (titleBroken(text, at)) {
      if (sameLine) return invalid;
      return complete(label, dest, null, text, destEnd(text, destLine));
    }
    if (atEnd) {
      if (sameLine) return invalid;
      return complete(label, dest, null, text, destEnd(text, destLine));
    }
    return more(label, dest);
  }
  let t = title.end;
  while (text[t] === " " || text[t] === "\t") t++;
  if (t < text.length && text[t] !== "\n") {
    if (sameLine) return invalid;
    return complete(label, dest, null, text, destEnd(text, destLine));
  }
  return complete(label, dest, title.raw, text, title.end);
}

function complete(
  label: string,
  dest: string,
  title: string | null,
  text: string,
  end: number,
): ParsedRefdef {
  return { status: "complete", label, dest, title, consumed: lineOf(text, end) + 1 };
}

/** Line index (0-based) of the offset. */
function lineOf(text: string, offset: number): number {
  const limit = Math.min(offset, text.length);
  let line = 0;
  let at = -1;
  for (;;) {
    const next = text.indexOf("\n", at + 1);
    if (next === -1 || next >= limit) return line;
    at = next;
    line++;
  }
}

/** Offset just past the end of a line index (before its line break). */
function destEnd(text: string, destLine: number): number {
  let start = 0;
  for (let line = 0; line < destLine; line++) {
    const next = text.indexOf("\n", start);
    if (next === -1) return text.length;
    start = next + 1;
  }
  const next = text.indexOf("\n", start);
  return next === -1 ? text.length : next;
}

/** Whether an unclosed label could still complete: no nested open. */
function labelViable(text: string, i: number): boolean {
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j] as string;
    if (ch === "\\" && j + 1 < text.length) {
      j += 2;
      continue;
    }
    if (ch === "[") return false;
    j++;
  }
  return j - i <= 1001;
}

/** Whether a paren title already broke its rule (unescaped paren inside). */
function titleBroken(text: string, i: number): boolean {
  if (text[i] !== "(") return false;
  let j = i + 1;
  while (j < text.length) {
    const ch = text[j] as string;
    if (ch === "\\" && j + 1 < text.length) {
      j += 2;
      continue;
    }
    if (ch === "(" || ch === ")") return true;
    j++;
  }
  return false;
}

/**
 * Incremental line-driven parser for CommonMark structure.
 *
 * @remarks
 * The base behavior unchanged: tables are not recognized, so table-looking
 * lines stay plain paragraph text.
 *
 * @internal
 */
export class CommonMarkState extends BlockParserState {}

interface TableCandidate {
  index: number;
  cells: string[];
}

interface OpenTable {
  width: number;
  aligns: TableAlignment[];
}

/**
 * Incremental line-driven parser for GFM structure.
 *
 * @remarks
 * Extends {@link BlockParserState} with GFM tables and task list markers.
 * Tables commit at the delimiter row and stream one fragment per row; task
 * markers become checkbox state on a list item's first paragraph. All leaf
 * and list parsing is inherited unchanged.
 *
 * @internal
 */
export class GFMState extends BlockParserState {
  #candidate: TableCandidate | null = null;
  #table: OpenTable | null = null;

  /**
   * Append paragraph text, recognizing a task list marker on the first
   * paragraph of a list item.
   *
   * @param text - Content text for the line.
   */
  protected override _paraText(text: string): void {
    if (this._leaf?.kind !== "para") {
      const top = this._frames[this._frames.length - 1];
      if (top !== undefined && top.kind === "item" && top.blocks === 0) {
        const marker = parseTaskMarker(text);
        if (marker !== null) {
          super._paraText(text);
          this.#markTask(marker);
          return;
        }
      }
    }
    super._paraText(text);
  }

  /**
   * Close the open leaf, dropping any unconfirmed table candidate and
   * closing an open table first.
   */
  protected override _finalizeLeaf(): void {
    this.#candidate = null;
    this.#closeTable();
    super._finalizeLeaf();
  }

  /**
   * Classify a remainder: an open table row or interruption first, then a
   * pending header candidate's delimiter check, then base block starts.
   *
   * @param line - Next source line.
   * @param s - Scan at the remainder.
   * @returns True when the remainder added visible content.
   */
  protected override _blockStarts(line: string, s: ScanState): boolean {
    if (this.#table !== null) {
      const probe = cloneScan(s);
      const indent = consumeIndentRun(line, probe);
      if (
        probe.offset >= line.length ||
        startsBlockRemainder(line, probe, indent, this._getMode())
      ) {
        this.#closeTable();
      } else {
        const cells = splitTableRow(restText(line, probe));
        if (cells.length === 0) {
          this.#closeTable();
        } else {
          this._emit({ kind: "tableRow", cells });
          return true;
        }
      }
    }
    if (this.#candidate !== null) {
      const candidate = this.#candidate;
      const leaf = this._leaf;
      if (leaf?.kind === "para" && candidate.index === leaf.lines.length - 1) {
        const probe = cloneScan(s);
        const indent = consumeIndentRun(line, probe);
        if (indent <= 3 && probe.offset < line.length) {
          const rest = restText(line, probe);
          const delimCells = splitTableRow(rest);
          if (
            delimCells.length === candidate.cells.length &&
            isDelimiterCells(delimCells)
          ) {
            this.#candidate = null;
            const aligns = delimCells.map(parseTableAlignment);
            const header = candidate.cells;
            leaf.lines.pop();
            this._leaf = null;
            if (leaf.lines.length > 0) {
              this._emitBlock(paragraphBlock(leaf));
              this._openInItem();
            }
            this._emit({ kind: "tableHead", header, aligns });
            this.#table = { width: header.length, aligns };
            return true;
          }
        }
      }
      this.#candidate = null;
    }
    return super._blockStarts(line, s);
  }

  /**
   * Start a table header candidate on a pipe line, holding it as paragraph
   * text until the next line proves it a table.
   *
   * @param line - Next source line.
   * @param s - Scan at the remainder.
   * @returns True when the line is held as a candidate.
   */
  protected override _tryTableStart(line: string, s: ScanState): boolean {
    if (!line.includes("|")) return false;
    if (this._leaf !== null && this._leaf.kind !== "para") return false;
    const probe = cloneScan(s);
    consumeIndentRun(line, probe);
    if (probe.offset >= line.length) return false;
    const remainder = restText(line, probe);
    if (!hasUnescapedPipe(remainder)) return false;
    const cells = splitTableRow(remainder);
    if (cells.length === 0) return false;
    this._paraText(remainder);
    const leaf = this._leaf as Extract<Leaf, { kind: "para" }>;
    this.#candidate = { index: leaf.lines.length - 1, cells };
    return true;
  }

  #closeTable(): void {
    if (this.#table === null) return;
    this.#table = null;
    this._emit(TABLE_END);
  }

  #markTask(marker: { checked: boolean; rest: string }): void {
    const leaf = this._leaf;
    if (leaf !== null && leaf.kind === "para") {
      leaf.task = { checked: marker.checked, rest: marker.rest };
    }
  }
}

/**
 * Parse a GFM task list marker at a paragraph line's start.
 *
 * @param text - Paragraph line content.
 * @returns Checkbox state and remaining text, or null when not a marker.
 */
function parseTaskMarker(text: string): { checked: boolean; rest: string } | null {
  const len = text.length;
  let i = 0;
  while (i < len && isTableSpace(text.charCodeAt(i))) i++;
  if (i + 2 >= len || text.charCodeAt(i) !== 91 || text.charCodeAt(i + 2) !== 93) {
    return null;
  }
  const state = text.charCodeAt(i + 1);
  let checked: boolean;
  if (state === 120 || state === 88) checked = true;
  else if (isTableSpace(state)) checked = false;
  else return null;
  const after = i + 3;
  if (after >= len || !isTableSpace(text.charCodeAt(after))) return null;
  return { checked, rest: text.slice(after) };
}

/**
 * Whether a remainder at a probe starts a block-level construct: quote,
 * heading, fence, rule, list item, reference definition, or indented code.
 *
 * @param line - Source line.
 * @param probe - Scan after container prefixes and shape indentation.
 * @param indent - Indentation columns consumed into `probe`.
 * @returns True when the remainder starts a block.
 */
function startsBlockRemainder(
  line: string,
  probe: ScanState,
  indent: number,
  mode: SanitizerMode,
): boolean {
  if (probe.offset >= line.length) return false;
  if (indent >= 4) return true;
  const offset = probe.offset;
  const code = line.charCodeAt(offset);
  if (code === 60 && mode !== "escape") {
    if (matchHtmlBlockStart(line, offset, false) !== null) return true;
  }
  if (code === 62) {
    const quote = cloneScan(probe);
    if (consumeQuoteMarkerAt(line, quote)) return true;
  } else if (code === 35) {
    if (matchHeadingAt(line, offset) !== null) return true;
  } else if (code === 96 || code === 126) {
    if (matchFenceOpenAt(line, offset, indent) !== null) return true;
  } else if (code === 45) {
    if (isRuleLineAt(line, offset)) return true;
    if (matchListMarkerAt(line, probe, indent) !== null) return true;
  } else if (code === 42) {
    if (isRuleLineAt(line, offset)) return true;
    if (matchListMarkerAt(line, probe, indent) !== null) return true;
  } else if (code === 43 || (code >= 48 && code <= 57)) {
    if (matchListMarkerAt(line, probe, indent) !== null) return true;
  } else if (code === 95) {
    if (isRuleLineAt(line, offset)) return true;
  } else if (code === 91) {
    if (matchRefdefStartAt(line, offset) !== null) return true;
  }
  return false;
}

/**
 * Whether a line holds at least one unescaped pipe.
 *
 * @param line - Source line to scan.
 * @returns True when a pipe separator is present.
 */
function hasUnescapedPipe(line: string): boolean {
  let slashes = 0;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code === 92) {
      slashes++;
      continue;
    }
    if (code === 124 && slashes % 2 === 0) return true;
    slashes = 0;
  }
  return false;
}

function isTableSpace(cp: number): boolean {
  return cp === 32 || cp === 9 || cp === 11 || cp === 12;
}

function isDelimiterCells(cells: string[]): boolean {
  if (cells.length === 0) return false;
  for (const cell of cells) {
    if (!isDelimCell(cell)) return false;
  }
  return true;
}

function isDelimCell(cell: string): boolean {
  let start = 0;
  let end = cell.length;
  while (start < end && isTableSpace(cell.charCodeAt(start))) start++;
  while (end > start && isTableSpace(cell.charCodeAt(end - 1))) end--;
  if (cell[start] === ":") start++;
  if (cell[end - 1] === ":") end--;
  if (end - start < 1) return false;
  for (let i = start; i < end; i++) {
    if (cell[i] !== "-") return false;
  }
  return true;
}

/**
 * Split a table row line into trimmed cells, honoring escaped pipes.
 *
 * @param line - Raw row line, with or without outer pipes.
 * @returns Cells in order.
 */
export function splitTableRow(line: string): string[] {
  const text = stripEdgeSpaces(line);
  if (text === "") return [];
  let start = 0;
  let end = text.length;
  if (text.charCodeAt(0) === 124) {
    start = 1;
    if (start === end) return [];
  }
  if (
    end > start &&
    text.charCodeAt(end - 1) === 124 &&
    !isEscapedAt(text, end - 1)
  ) {
    end--;
  }
  const cells: string[] = [];
  let cell = "";
  let i = start;
  while (i < end) {
    const ch = text.charCodeAt(i);
    if (ch === 92 && i + 1 < end) {
      const next = text.charCodeAt(i + 1);
      if (next === 124) {
        cell += "|";
        i += 2;
        continue;
      }
      if (next === 92) {
        cell += "\\\\";
        i += 2;
        continue;
      }
    }
    if (ch === 124) {
      cells.push(stripEdgeSpaces(cell));
      cell = "";
      i++;
      continue;
    }
    cell += text[i] as string;
    i++;
  }
  cells.push(stripEdgeSpaces(cell));
  return cells;
}

function isEscapedAt(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i--) slashes++;
  return slashes % 2 === 1;
}

function stripEdgeSpaces(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isTableSpace(text.charCodeAt(start))) start++;
  while (end > start && isTableSpace(text.charCodeAt(end - 1))) end--;
  return text.slice(start, end);
}

/**
 * Parse column alignment from a delimiter cell.
 *
 * @param cell - Raw delimiter cell (dashes with optional edge colons).
 * @returns The alignment, or null for none.
 */
export function parseTableAlignment(cell: string): TableAlignment {
  const trimmed = stripEdgeSpaces(cell);
  const left = trimmed.startsWith(":");
  const right = trimmed.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}
