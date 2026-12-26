import {
  decodeEntities,
  isAsciiLetterCp,
  isAsciiPunctCp,
  isDigitCp,
  isUnicodePunctCp,
  isUnicodeWhitespaceCp,
  matchEntity,
  normalizeLabel,
  prevCodePoint,
} from "./text";
import {
  filterHtmlAttrs,
  findRawTextClose,
  isRcdataTag,
  isVoidTag,
  RAW_TEXT_TAGS,
  scanInlineHtml,
  type ScannedHtml,
} from "../html";
import type { SanitizerPolicy } from "../sanitizer";
import {
  findExtendedUrlStart,
  hasExtendedAutolinkHint,
  matchExtendedUrlAutolink,
  splitEmailAutolinks,
} from "./autolinks";

/**
 * Parsed inline content: text, code, emphasis, links, images, breaks.
 *
 * @remarks
 * Internal to the built-in renderers. Inlines never span blocks, so one
 * node list per leaf block bounds memory by block size.
 *
 * @internal
 */
export type InlineNode =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "em"; children: InlineNode[] }
  | { kind: "strong"; children: InlineNode[] }
  | { kind: "del"; children: InlineNode[] }
  | { kind: "link"; dest: string; title: string | null; children: InlineNode[] }
  | { kind: "image"; dest: string; title: string | null; alt: string }
  | { kind: "htmlOpen"; tag: string; attrs: Record<string, string> | null; void: boolean }
  | { kind: "htmlClose"; tag: string }
  | { kind: "br" }
  | { kind: "softbreak" };

/**
 * A reference definition as stored by the block parser: raw destination
 * and title with escapes and entities still encoded.
 *
 * @internal
 */
export interface InlineReference {
  /** Raw destination (link text form). */
  dest: string;
  /** Raw title without its quotes, or null when absent. */
  title: string | null;
}

/**
 * Options for inline parsing.
 *
 * @internal
 */
export interface InlineOptions {
  /** Enable GFM-only inlines (strikethrough and extended autolinks). */
  gfm: boolean;
  /** Honor hard breaks (two spaces, backslash-newline). Headings pass false. */
  hardBreaks: boolean;
  /** Look up a normalized reference label; null when undefined. */
  resolveRef: (label: string) => InlineReference | null;
  /** Active sanitizer policy for raw HTML and destinations. */
  sanitizer: SanitizerPolicy;
}

/**
 * Parsed inlines plus the normalized labels that were looked up but are
 * not (yet) defined, so the renderer can retain the block for forward
 * reference correction.
 *
 * @internal
 */
export interface InlineResult {
  /** Parsed nodes in order. */
  nodes: InlineNode[];
  /** Normalized labels without a definition so far. */
  unresolved: string[];
  /** Plain source text when the lines contain no inline syntax. */
  plain?: string;
}

interface Bracket {
  isImage: boolean;
  active: boolean;
  contentStart: number;
  outIndex: number;
  delimCount: number;
}

interface Delimiter {
  char: string;
  length: number;
  origLength: number;
  node: { kind: "text"; text: string };
  canOpen: boolean;
  canClose: boolean;
  dead: boolean;
}

const EMPTY_UNRESOLVED: string[] = [];
const EMPTY_NODES: InlineNode[] = [];

const SPECIAL_CM_RE = /[\\`*_\[\]<&\n!]/;
const SPECIAL_GFM_RE = /[\\`*_\[\]<&\n!~]/;

function isInlineSpecialCode(cp: number, gfm: boolean): boolean {
  switch (cp) {
    case 0x5c:
    case 0x60:
    case 0x2a:
    case 0x5f:
    case 0x5b:
    case 0x5d:
    case 0x3c:
    case 0x26:
    case 0x0a:
    case 0x21:
      return true;
    case 0x7e:
      return gfm;
    default:
      return false;
  }
}

function nextInlineSpecial(
  src: string,
  from: number,
  gfm: boolean,
  allowAutolinks: boolean,
  extendedHints: boolean,
): number {
  const len = src.length;
  let next = from;
  while (next < len && !isInlineSpecialCode(src.charCodeAt(next), gfm)) next++;
  if (extendedHints && allowAutolinks) {
    const auto = findExtendedUrlStart(src, from, next);
    if (auto !== -1) next = auto;
  }
  return next;
}

interface InlineTail {
  dest: string;
  title: string | null;
  end: number;
}

/**
 * Decode backslash escapes and entities in destinations, titles, and fence
 * info strings. Backslash before punctuation yields the punctuation;
 * anything else stays literal.
 *
 * @param raw - Raw text.
 * @returns The decoded text.
 */
export function decodeEscapesAndEntities(raw: string): string {
  if (!raw.includes("\\") && !raw.includes("&")) return raw;
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i] as string;
    if (ch === "\\" && i + 1 < raw.length && isAsciiPunctCp(raw.charCodeAt(i + 1))) {
      out += raw[i + 1];
      i += 2;
      continue;
    }
    if (ch === "&") {
      const entity = matchEntity(raw, i);
      if (entity !== null) {
        out += entity.text;
        i = entity.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** Merge adjacent text nodes: split runs serialize identically. */
function consolidateText(nodes: InlineNode[]): void {
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i] as InlineNode;
    if (node.kind === "text") {
      const next = nodes[i + 1];
      if (next !== undefined && next.kind === "text") {
        node.text += next.text;
        nodes.splice(i + 1, 1);
        continue;
      }
    } else if (node.kind === "em" || node.kind === "strong" || node.kind === "del") {
      consolidateText(node.children);
    }
    i++;
  }
}

function applyEmailAutolinks(nodes: InlineNode[], policy: SanitizerPolicy): void {
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i] as InlineNode;
    if (node.kind === "text") {
      const segments = splitEmailAutolinks(node.text);
      if (segments !== null) {
        const replacement: InlineNode[] = segments.map((segment) => {
          if (segment.kind === "text") return { kind: "text", text: segment.text };
          if (!policy.allowsDestination(segment.dest)) return { kind: "text", text: segment.label };
          return {
            kind: "link",
            dest: segment.dest,
            title: null,
            children: [{ kind: "text", text: segment.label }],
          };
        });
        nodes.splice(i, 1, ...replacement);
        i += replacement.length;
        continue;
      }
    } else if (node.kind === "em" || node.kind === "strong" || node.kind === "del") {
      applyEmailAutolinks(node.children, policy);
    }
    i++;
  }
}

/** Render nodes to plain text for image alt attributes. */
function plainText(nodes: InlineNode[]): string {
  let out = "";
  for (const node of nodes) {
    switch (node.kind) {
      case "text":
      case "code":
        out += node.text;
        break;
      case "em":
      case "strong":
      case "del":
      case "link":
        out += plainText(node.children);
        break;
      case "image":
        out += node.alt;
        break;
      case "htmlOpen":
      case "htmlClose":
        break;
      case "br":
      case "softbreak":
        out += "\n";
        break;
    }
  }
  return out;
}

class InlineParser {
  #src: string;
  #options: InlineOptions;
  #out: InlineNode[] = [];
  #brackets: Bracket[] = [];
  #delims: Delimiter[] = [];
  #unresolved: Set<string> | null = null;
  #sealed = false;
  #extendedHints: boolean;

  constructor(src: string, options: InlineOptions) {
    this.#src = src;
    this.#options = options;
    this.#extendedHints = options.gfm && hasExtendedAutolinkHint(src);
  }

  parse(): InlineResult {
    let i = 0;
    while (i < this.#src.length) {
      i = this.#step(i);
    }
    // Unclosed brackets stay literal; insert innermost first so recorded
    // indexes stay valid.
    for (let b = this.#brackets.length - 1; b >= 0; b--) {
      const bracket = this.#brackets[b] as Bracket;
      this.#out.splice(bracket.outIndex, 0, {
        kind: "text",
        text: bracket.isImage ? "![" : "[",
      });
    }
    this.#brackets.length = 0;
    processEmphasis(this.#out, this.#delims);
    if (this.#options.gfm && this.#src.includes("@")) {
      consolidateText(this.#out);
      applyEmailAutolinks(this.#out, this.#options.sanitizer);
    }
    return {
      nodes: this.#out,
      unresolved: this.#unresolved === null ? EMPTY_UNRESOLVED : [...this.#unresolved],
    };
  }

  #step(i: number): number {
    const src = this.#src;
    const code = src.charCodeAt(i);
    if (
      this.#extendedHints &&
      this.#brackets.length === 0 &&
      (code === 119 || code === 72 || code === 104)
    ) {
      const auto = matchExtendedUrlAutolink(src, i);
      if (auto !== null && this.#options.sanitizer.allowsDestination(auto.dest)) {
        this.#out.push({
          kind: "link",
          dest: auto.dest,
          title: null,
          children: [{ kind: "text", text: auto.label }],
        });
        this.#sealed = false;
        return auto.end;
      }
    }
    if (code === 92) return this.#backslash(i);
    if (code === 96) return this.#codeSpan(i);
    if (code === 42 || code === 95) return this.#emphasisRun(i);
    if (code === 126 && this.#options.gfm) return this.#emphasisRun(i);
    if (code === 91) return this.#openBracket(i, false);
    if (code === 93) return this.#closeBracket(i);
    if (code === 60) return this.#angle(i);
    if (code === 38) return this.#entity(i);
    if (code === 10) return this.#newline(i);
    if (code === 33) return this.#bang(i);
    const end = nextInlineSpecial(
      src,
      i + 1,
      this.#options.gfm,
      this.#brackets.length === 0,
      this.#extendedHints,
    );
    this.#pushText(src.slice(i, end));
    return end;
  }

  #pushText(text: string): void {
    // Delimiter runs own their text nodes for later truncation; nothing
    // ever merges into them.
    if (!this.#sealed) {
      const last = this.#out[this.#out.length - 1];
      if (last !== undefined && last.kind === "text") {
        last.text += text;
        return;
      }
    }
    this.#sealed = false;
    this.#out.push({ kind: "text", text });
  }

  #literal(i: number, text: string): number {
    this.#pushText(text);
    return i + text.length;
  }

  #backslash(i: number): number {
    const next = this.#src[i + 1];
    if (next === "\n") {
      if (this.#options.hardBreaks) {
        this.#out.push({ kind: "br" });
        this.#sealed = false;
        this.#pushText("\n");
        return i + 2;
      }
      this.#pushText("\\");
      return this.#newline(i + 1);
    }
    if (next !== undefined && isAsciiPunctCp(next.charCodeAt(0))) {
      this.#pushText(next);
      return i + 2;
    }
    this.#pushText("\\");
    return i + 1;
  }

  #codeSpan(i: number): number {
    const src = this.#src;
    const len = src.length;
    let run = 0;
    while (i + run < len && src.charCodeAt(i + run) === 96) run++;
    let j = i + run;
    let found = -1;
    while (j < len) {
      const next = src.indexOf("`", j);
      if (next === -1) break;
      let closer = 0;
      while (next + closer < len && src.charCodeAt(next + closer) === 96) closer++;
      if (closer === run) {
        found = next;
        break;
      }
      j = next + closer;
    }
    if (found === -1) {
      this.#pushText(src.slice(i, i + run));
      return i + run;
    }
    let content = src.slice(i + run, found);
    if (content.includes("\n")) content = content.split("\n").join(" ");
    if (
      content.length >= 2 &&
      content.startsWith(" ") &&
      content.endsWith(" ") &&
      content.trim() !== ""
    ) {
      content = content.slice(1, -1);
    }
    this.#out.push({ kind: "code", text: content });
    return found + run;
  }

  #emphasisRun(i: number): number {
    const char = this.#src[i] as string;
    let run = 0;
    while (this.#src[i + run] === char) run++;
    const before = prevCodePoint(this.#src, i);
    const afterIndex = i + run;
    const afterCp = afterIndex < this.#src.length ? (this.#src.codePointAt(afterIndex) as number) : null;
    const beforeWs = before === null || isUnicodeWhitespaceCp(before);
    const afterWs = afterCp === null || isUnicodeWhitespaceCp(afterCp);
    const beforePunct = before !== null && isUnicodePunctCp(before);
    const afterPunct = afterCp !== null && isUnicodePunctCp(afterCp);
    const leftFlanking = !afterWs && (!afterPunct || beforeWs || beforePunct);
    const rightFlanking = !beforeWs && (!beforePunct || afterWs || afterPunct);
    let canOpen: boolean;
    let canClose: boolean;
    if (char === "_") {
      canOpen = leftFlanking && (!rightFlanking || beforePunct);
      canClose = rightFlanking && (!leftFlanking || afterPunct);
    } else if (char === "~") {
      if (run !== 1 && run !== 2) {
        this.#out.push({ kind: "text", text: char.repeat(run) });
        this.#sealed = true;
        return i + run;
      }
      canOpen = leftFlanking;
      canClose = rightFlanking;
    } else {
      canOpen = leftFlanking;
      canClose = rightFlanking;
    }
    const node: { kind: "text"; text: string } = { kind: "text", text: char.repeat(run) };
    this.#out.push(node);
    this.#sealed = true;
    if (canOpen || canClose) {
      this.#delims.push({ char, length: run, origLength: run, node, canOpen, canClose, dead: false });
    }
    return i + run;
  }

  #isEscaped(at: number): boolean {
    let slashes = 0;
    let j = at - 1;
    while (j >= 0 && this.#src[j] === "\\") {
      slashes++;
      j--;
    }
    return slashes % 2 === 1;
  }

  #bang(i: number): number {
    // `![` opens an image bracket; anything else is a literal `!`. An
    // escaped `\!` never reaches here as a pair: the backslash step emits
    // the `!` first, so the `[` opens a plain link bracket.
    if (this.#src[i + 1] === "[") return this.#openBracket(i + 1, true);
    this.#pushText("!");
    return i + 1;
  }

  #openBracket(i: number, isImage: boolean): number {
    // The bracket stays unemitted: link formation splices only the content,
    // and a literal outcome inserts the bracket back at the recorded index.
    // Sealed so content starts a fresh node: without it, content would merge
    // into preceding text and the splice would come up empty.
    this.#sealed = true;
    this.#brackets.push({
      isImage,
      active: true,
      contentStart: i + 1,
      outIndex: this.#out.length,
      delimCount: this.#delims.length,
    });
    return i + 1;
  }

  /** Insert a literal bracket pair back where a failed `]` match consumed it. */
  #literalBracket(top: Bracket): void {
    this.#out.splice(top.outIndex, 0, { kind: "text", text: top.isImage ? "![" : "[" });
    this.#pushText("]");
  }

  #closeBracket(i: number): number {
    const top = this.#brackets[this.#brackets.length - 1];
    if (top === undefined) {
      this.#pushText("]");
      return i + 1;
    }
    this.#brackets.pop();
    if (!top.active) {
      this.#literalBracket(top);
      return i + 1;
    }
    // Inline link or image: `(` must follow immediately.
    if (this.#src[i + 1] === "(") {
      const tail = parseInlineTail(this.#src, i + 1);
      if (tail !== null) {
        this.#formLink(top, decodeEscapesAndEntities(tail.dest), decodeTitle(tail.title));
        return tail.end;
      }
    }
    // Reference link, collapsed link, or shortcut. A parsed label resolves
    // on its own; anything else falls back to the raw bracket text, so a
    // failed inline tail still allows a shortcut (and an invalid label
    // shape rescans as new brackets).
    const after = this.#src[i + 1] === "[" ? parseLinkLabel(this.#src, i + 1) : null;
    if (after !== null && after.text !== "" && !validLabelContent(after.text)) {
      this.#literalBracket(top);
      return i + 1;
    }
    const raw = after !== null && after.text !== "" ? after.text : this.#src.slice(top.contentStart, i);
    const end = after !== null ? after.end : i + 1;
    if (validLabelContent(raw)) {
      const normalized = normalizeLabel(raw);
      const ref = this.#options.resolveRef(normalized);
      if (ref !== null) {
        this.#formLink(top, decodeEscapesAndEntities(ref.dest), decodeTitle(ref.title));
        return end;
      }
      (this.#unresolved ??= new Set()).add(normalized);
    }
    this.#literalBracket(top);
    return i + 1;
  }

  #formLink(top: Bracket, rawDest: string, title: string | null): void {
    const children = this.#out.splice(top.outIndex);
    const inner = this.#delims.splice(top.delimCount);
    processEmphasis(children, inner);
    const dest = this.#options.sanitizer.sanitizeLinkDest(rawDest);
    if (dest === null) {
      // Disallowed destinations stay literal: links keep their children
      // without the anchor; images keep their alt text. Outer brackets
      // stay active, since no link formed to forbid them.
      if (top.isImage) this.#out.push({ kind: "text", text: plainText(children) });
      else for (const child of children) this.#out.push(child);
      return;
    }
    if (top.isImage) {
      this.#out.push({ kind: "image", dest, title, alt: plainText(children) });
      return;
    }
    this.#out.push({ kind: "link", dest, title, children });
    // Links may not contain other links: deactivate open link brackets.
    // Image brackets stay active; descriptions may contain links.
    for (const bracket of this.#brackets) {
      if (!bracket.isImage) bracket.active = false;
    }
  }

  #angle(i: number): number {
    const policy = this.#options.sanitizer;
    if (policy.mode !== "escape") {
      const scanned = scanInlineHtml(this.#src, i, this.#options.gfm);
      if (scanned !== null) return this.#htmlToken(scanned);
    }
    const close = this.#src.indexOf(">", i + 1);
    if (close === -1) {
      this.#pushText("<");
      return i + 1;
    }
    const inner = this.#src.slice(i + 1, close);
    const uri = matchUriAutolink(inner);
    if (uri !== null) {
      const dest = policy.sanitizeLinkDest(uri);
      if (dest !== null) {
        this.#out.push({ kind: "link", dest, title: null, children: [{ kind: "text", text: uri }] });
        return close + 1;
      }
    }
    const email = matchEmailAutolink(inner);
    if (email !== null && policy.allowsDestination(`mailto:${email}`)) {
      this.#out.push({
        kind: "link",
        dest: `mailto:${email}`,
        title: null,
        children: [{ kind: "text", text: email }],
      });
      return close + 1;
    }
    // Anything else stays literal and the inside rescans as inline content.
    this.#pushText("<");
    return i + 1;
  }

  #htmlToken(scanned: ScannedHtml): number {
    const policy = this.#options.sanitizer;
    const token = scanned.token;
    const src = this.#src;
    if (token.kind === "text") return scanned.end;
    if (token.kind === "comment" || token.kind === "pi" || token.kind === "declaration" || token.kind === "cdata") {
      return scanned.end;
    }
    if (token.kind === "close") {
      if (policy.allowsTag(token.tag)) this.#out.push({ kind: "htmlClose", tag: token.tag });
      return scanned.end;
    }
    const tag = token.tag;
    const allowed = policy.allowsTag(tag);
    if (RAW_TEXT_TAGS.has(tag)) {
      const close = findRawTextClose(src, scanned.end, tag);
      if (close === null) {
        if (!allowed) return src.length;
        this.#out.push({
          kind: "htmlOpen",
          tag,
          attrs: filterHtmlAttrs(policy, tag, token.attrs),
          void: false,
        });
        const content = src.slice(scanned.end);
        if (content.length > 0) {
          this.#out.push({
            kind: "text",
            text: isRcdataTag(tag) ? decodeEntities(content) : content,
          });
        }
        return src.length;
      }
      const closing = scanInlineHtml(src, close.tagStart, this.#options.gfm);
      const end = closing === null ? close.tagStart + tag.length + 2 : closing.end;
      if (!allowed) return end;
      this.#out.push({
        kind: "htmlOpen",
        tag,
        attrs: filterHtmlAttrs(policy, tag, token.attrs),
        void: false,
      });
      const content = src.slice(scanned.end, close.contentEnd);
      if (content.length > 0) {
        this.#out.push({
          kind: "text",
          text: isRcdataTag(tag) ? decodeEntities(content) : content,
        });
      }
      this.#out.push({ kind: "htmlClose", tag });
      return end;
    }
    if (!allowed) return scanned.end;
    this.#out.push({
      kind: "htmlOpen",
      tag,
      attrs: filterHtmlAttrs(policy, tag, token.attrs),
      void: isVoidTag(tag),
    });
    return scanned.end;
  }

  #entity(i: number): number {
    const entity = matchEntity(this.#src, i);
    if (entity === null) {
      this.#pushText("&");
      return i + 1;
    }
    this.#pushText(entity.text);
    return entity.end;
  }

  #newline(i: number): number {
    let spaces = 0;
    const last = this.#out[this.#out.length - 1];
    if (last !== undefined && last.kind === "text") {
      let end = last.text.length;
      while (end > 0) {
        const ch = last.text[end - 1] as string;
        if (ch !== " " && ch !== "\t") break;
        if (ch === " ") spaces++;
        end--;
      }
      last.text = last.text.slice(0, end);
      if (last.text === "") this.#out.pop();
    }
    // A hard break renders as `<br />` plus the line ending itself.
    if (this.#options.hardBreaks && spaces >= 2) {
      this.#out.push({ kind: "br" });
      this.#sealed = false;
      this.#pushText("\n");
    } else this.#out.push({ kind: "softbreak" });
    return i + 1;
  }
}

/** Decode an optional raw title; null stays null. */
function decodeTitle(raw: string | null): string | null {
  return raw === null ? null : decodeEscapesAndEntities(raw);
}

/**
 * Skip spaces and tabs plus up to one line ending (a link gap). Shared by
 * inline links and reference definitions, whose separators match.
 *
 * @param src - Text to scan.
 * @param i - Offset to start from.
 * @returns The offset past the gap, or -1 when a second line ending intrudes.
 */
export function skipLinkGap(src: string, i: number): number {
  while (src[i] === " " || src[i] === "\t") i++;
  if (src[i] === "\n") {
    i++;
    while (src[i] === " " || src[i] === "\t") i++;
    if (src[i] === "\n") return -1;
  }
  return i;
}

/**
 * Scan a `<...>` link destination at `<`: no line endings, no unescaped
 * angle brackets inside. Escapes ride along raw for later decoding.
 *
 * @param src - Text to scan.
 * @param i - Offset of `<`.
 * @returns Raw destination and end offset, or null.
 */
export function scanPointyDest(src: string, i: number): { raw: string; end: number } | null {
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j] as string;
    if (ch === "\\" && j + 1 < src.length && isAsciiPunctCp(src.charCodeAt(j + 1))) {
      j += 2;
      continue;
    }
    if (ch === "\n" || ch === "<") return null;
    if (ch === ">") return { raw: src.slice(i + 1, j), end: j + 1 };
    j++;
  }
  return null;
}

/**
 * Scan a bare link destination: no spaces or controls, balanced unescaped
 * parentheses. Stops at (rather than failing on) the first separator.
 *
 * @param src - Text to scan.
 * @param i - Offset to start from.
 * @returns Raw destination and end offset, or null when empty or unbalanced.
 */
export function scanBareDest(src: string, i: number): { raw: string; end: number } | null {
  let j = i;
  let depth = 0;
  const len = src.length;
  while (j < len) {
    const cp = src.charCodeAt(j);
    if (cp === 92 && j + 1 < len && isAsciiPunctCp(src.charCodeAt(j + 1))) {
      j += 2;
      continue;
    }
    if (cp === 40) {
      depth++;
      j++;
      continue;
    }
    if (cp === 41) {
      if (depth === 0) break;
      depth--;
      j++;
      continue;
    }
    if (cp <= 0x20 || cp === 0x7f) break;
    j++;
  }
  if (j === i || depth !== 0) return null;
  return { raw: src.slice(i, j), end: j };
}

/**
 * Scan a link title at its opening quote (`"`, `'`, or `(`). Titles may
 * span line endings; escapes ride along raw for later decoding.
 *
 * @param src - Text to scan.
 * @param i - Offset of the opening quote.
 * @returns Raw title and end offset, or null.
 */
export function scanLinkTitle(src: string, i: number): { raw: string; end: number } | null {
  const quote = src[i] as string;
  if (quote !== '"' && quote !== "'" && quote !== "(") return null;
  const closer = quote === "(" ? ")" : quote;
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j] as string;
    if (ch === "\\" && j + 1 < src.length && isAsciiPunctCp(src.charCodeAt(j + 1))) {
      j += 2;
      continue;
    }
    if (ch === closer) return { raw: src.slice(i + 1, j), end: j + 1 };
    if (quote === "(" && (ch === "(" || ch === ")")) return null;
    j++;
  }
  return null;
}

/**
 * Parse an inline link tail (`(dest "title")`) at the opening paren.
 *
 * @param src - Text to scan.
 * @param paren - Offset of `(`.
 * @returns Raw destination and title plus the end offset, or null.
 */
export function parseInlineTail(src: string, paren: number): InlineTail | null {
  let j = skipLinkGap(src, paren + 1);
  if (j === -1) return null;
  if (src[j] === ")") return { dest: "", title: null, end: j + 1 };
  let dest: string;
  if (src[j] === "<") {
    const pointy = scanPointyDest(src, j);
    if (pointy === null) return null;
    dest = pointy.raw;
    j = pointy.end;
  } else {
    const bare = scanBareDest(src, j);
    if (bare === null) return null;
    dest = bare.raw;
    j = bare.end;
  }
  const gapEnd = skipLinkGap(src, j);
  if (gapEnd === -1) return null;
  if (src[gapEnd] === ")") return { dest, title: null, end: gapEnd + 1 };
  // A title needs separating whitespace from the destination.
  if (gapEnd === j) return null;
  const title = scanLinkTitle(src, gapEnd);
  if (title === null) return null;
  const tailEnd = skipLinkGap(src, title.end);
  if (tailEnd === -1 || src[tailEnd] !== ")") return null;
  return { dest, title: title.raw, end: tailEnd + 1 };
}

export interface LinkLabel {
  /** Raw label text between the brackets. */
  text: string;
  /** Offset just past `]`. */
  end: number;
}

/**
 * Parse a link label at `[`: no unescaped brackets inside, must close.
 *
 * @param src - Text to scan.
 * @param open - Offset of `[`.
 * @returns The raw label and end offset, or null for no label shape.
 */
export function parseLinkLabel(src: string, open: number): LinkLabel | null {
  let j = open + 1;
  while (j < src.length) {
    const ch = src[j] as string;
    if (ch === "\\" && j + 1 < src.length) {
      j += 2;
      continue;
    }
    if (ch === "[" || ch === "]") break;
    j++;
  }
  if (src[j] !== "]") return null;
  return { text: src.slice(open + 1, j), end: j + 1 };
}

/**
 * Whether raw label content can resolve: at most 999 characters, at least
 * one beyond spaces, tabs, and line endings, and no unescaped brackets.
 *
 * @param raw - Raw label without its brackets.
 * @returns True when the label may match a definition.
 */
export function validLabelContent(raw: string): boolean {
  if (raw.length === 0 || raw.length > 999) return false;
  let seen = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i] as string;
    if (ch === "\\" && i + 1 < raw.length) {
      seen = true;
      i += 2;
      continue;
    }
    if (ch === "[" || ch === "]") return false;
    if (ch !== " " && ch !== "\t" && ch !== "\n") seen = true;
    i++;
  }
  return seen;
}

function isSchemeChar(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0x2b ||
    cp === 0x2e ||
    cp === 0x2d
  );
}

/**
 * Match a URI autolink body: a 2–32 character scheme, a colon, and zero or
 * more characters beyond controls, space, and angle brackets.
 *
 * @param inner - Text between `<` and `>`.
 * @returns The URI, or null when the body is not one.
 */
export function matchUriAutolink(inner: string): string | null {
  if (inner.length === 0 || !isAsciiLetterCp(inner.charCodeAt(0))) return null;
  let i = 1;
  while (i < inner.length && isSchemeChar(inner.charCodeAt(i))) i++;
  if (i < 2 || i > 32 || inner[i] !== ":") return null;
  for (let j = i + 1; j < inner.length; j++) {
    const cp = inner.charCodeAt(j);
    if (cp <= 0x20 || cp === 0x7f || cp === 0x3c || cp === 0x3e) return null;
  }
  return inner;
}

function isEmailLocalChar(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0x2e ||
    cp === 0x21 ||
    (cp >= 0x23 && cp <= 0x27) ||
    cp === 0x2a ||
    cp === 0x2b ||
    cp === 0x2f ||
    cp === 0x3d ||
    cp === 0x3f ||
    cp === 0x5e ||
    cp === 0x5f ||
    cp === 0x60 ||
    (cp >= 0x7b && cp <= 0x7e) ||
    cp === 0x2d
  );
}

function scanDomainLabel(inner: string, i: number): number {
  const start = i;
  if (i >= inner.length) return -1;
  const first = inner.charCodeAt(i);
  const firstOk = isAsciiLetterCp(first) || isDigitCp(first);
  if (!firstOk) return -1;
  i++;
  while (i < inner.length) {
    const cp = inner.charCodeAt(i);
    if (isAsciiLetterCp(cp) || isDigitCp(cp) || cp === 0x2d) i++;
    else break;
  }
  if (i - start > 63) return -1;
  if (inner.charCodeAt(i - 1) === 0x2d) return -1;
  return i;
}

/**
 * Match an email autolink body per the HTML5 email grammar.
 *
 * @param inner - Text between `<` and `>`.
 * @returns The address, or null when the body is not one.
 */
export function matchEmailAutolink(inner: string): string | null {
  let i = 0;
  while (i < inner.length && isEmailLocalChar(inner.charCodeAt(i))) i++;
  if (i === 0 || inner[i] !== "@") return null;
  i++;
  i = scanDomainLabel(inner, i);
  if (i === -1) return null;
  while (inner[i] === ".") {
    i = scanDomainLabel(inner, i + 1);
    if (i === -1) return null;
  }
  return i === inner.length ? inner : null;
}

function bottomIndex(char: string, canOpen: boolean, origLength: number): number {
  const base = char === "_" ? 0 : char === "*" ? 6 : 12;
  return base + (canOpen ? 3 : 0) + (origLength % 3);
}

interface EmphasisOp {
  openerIdx: number;
  closerIdx: number;
  use: number;
  tag: "em" | "strong" | "del";
  dropOpener: boolean;
  dropCloser: boolean;
}

// Small node lists are cheaper with direct array splices; larger ones use
// the linked-list path below to avoid quadratic re-indexing.
const EMPHASIS_LINKED_LIST_THRESHOLD = 256;

function applyEmphasisDirect(
  nodes: InlineNode[],
  opener: Delimiter,
  closer: Delimiter,
  use: number,
  tag: "em" | "strong" | "del",
  dropOpener: boolean,
  dropCloser: boolean,
): void {
  opener.node.text = opener.node.text.slice(0, opener.node.text.length - use);
  closer.node.text = closer.node.text.slice(0, closer.node.text.length - use);
  const at = nodes.indexOf(opener.node);
  const to = nodes.indexOf(closer.node);
  const children = nodes.splice(at + 1, to - at - 1);
  nodes.splice(at + 1, 0, { kind: tag, children } as InlineNode);
  let closerPos = at + 2;
  if (dropOpener) {
    nodes.splice(at, 1);
    closerPos--;
  }
  if (dropCloser) nodes.splice(closerPos, 1);
}

/**
 * Resolve emphasis in a node list against its delimiter runs, wrapping
 * matched spans in place. Runs that never match stay literal text.
 *
 * @param nodes - Nodes to rewrite in place.
 * @param runs - Delimiter runs in source order.
 */
export function processEmphasis(nodes: InlineNode[], runs: Delimiter[]): void {
  if (runs.length === 0) return;
  // Lower bounds per (char, can-open, length mod 3): a failed closer proves
  // same-class followers need not look beneath it.
  const bottoms: Array<Delimiter | null> = [];
  for (let k = 0; k < 18; k++) bottoms.push(null);
  const linked = nodes.length > EMPHASIS_LINKED_LIST_THRESHOLD;
  const ops: EmphasisOp[] | null = linked ? [] : null;
  let closerIdx = 0;
  while (closerIdx < runs.length) {
    const closer = runs[closerIdx] as Delimiter;
    if (closer.dead || !closer.canClose) {
      closerIdx++;
      continue;
    }
    const strikethrough = closer.char === "~";
    const bottomSlot = bottomIndex(closer.char, closer.canOpen, closer.origLength);
    const bottom = bottoms[bottomSlot];
    let openerIdx = closerIdx - 1;
    let odd = false;
    while (openerIdx >= 0) {
      const opener = runs[openerIdx] as Delimiter;
      if (opener === bottom || opener.dead) {
        if (opener === bottom) break;
        openerIdx--;
        continue;
      }
      if (opener.char !== closer.char || !opener.canOpen) {
        openerIdx--;
        continue;
      }
      if (strikethrough && opener.origLength !== closer.origLength) {
        openerIdx--;
        continue;
      }
      odd =
        !strikethrough &&
        (closer.canOpen || opener.canClose) &&
        closer.origLength % 3 !== 0 &&
        (opener.origLength + closer.origLength) % 3 === 0;
      if (!odd) break;
      openerIdx--;
    }
    if (openerIdx < 0 || runs[openerIdx] === bottom) {
      bottoms[bottomSlot] = closerIdx > 0 ? (runs[closerIdx - 1] as Delimiter) : null;
      if (!closer.canOpen) closer.dead = true;
      closerIdx++;
      continue;
    }
    const opener = runs[openerIdx] as Delimiter;
    const use = strikethrough
      ? opener.length
      : opener.length >= 2 && closer.length >= 2
        ? 2
        : 1;
    const tag: "em" | "strong" | "del" = strikethrough ? "del" : use === 2 ? "strong" : "em";
    const matchedCloserIdx = closerIdx;
    opener.length -= use;
    closer.length -= use;
    for (let k = openerIdx + 1; k < matchedCloserIdx; k++) (runs[k] as Delimiter).dead = true;
    const dropOpener = opener.length === 0;
    const dropCloser = closer.length === 0;
    if (dropOpener) opener.dead = true;
    if (dropCloser) closer.dead = true;
    if (ops === null) {
      applyEmphasisDirect(nodes, opener, closer, use, tag, dropOpener, dropCloser);
    } else {
      ops.push({
        openerIdx,
        closerIdx: matchedCloserIdx,
        use,
        tag,
        dropOpener,
        dropCloser,
      });
    }
    if (dropCloser) closerIdx++;
  }
  if (ops === null || ops.length === 0) return;
  // Apply matches in a linked list of node indices so wrapping spans and
  // dropping empty delimiter runs are O(1) instead of O(nodes) splices.
  const n = nodes.length;
  const values = nodes.slice();
  const prev: number[] = new Array(n);
  const next: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    prev[i] = i - 1;
    next[i] = i + 1;
  }
  next[n - 1] = -1;
  let head = 0;
  // Delimiter runs are created in node order, so one walk records each
  // run's list position without a lookup table.
  const runItems: number[] = new Array(runs.length);
  let runAt = 0;
  for (let i = 0; i < n; i++) {
    if (runAt < runs.length && (runs[runAt] as Delimiter).node === nodes[i]) {
      runItems[runAt] = i;
      runAt++;
    }
  }
  for (const op of ops) {
    const openerItem = runItems[op.openerIdx] as number;
    const closerItem = runItems[op.closerIdx] as number;
    const children: InlineNode[] = [];
    let cursor = next[openerItem] as number;
    while (cursor !== closerItem) {
      children.push(values[cursor] as InlineNode);
      cursor = next[cursor] as number;
    }
    const opener = runs[op.openerIdx] as Delimiter;
    const closer = runs[op.closerIdx] as Delimiter;
    opener.node.text = opener.node.text.slice(0, opener.node.text.length - op.use);
    closer.node.text = closer.node.text.slice(0, closer.node.text.length - op.use);
    const wrapper = values.length;
    values.push({ kind: op.tag, children } as InlineNode);
    prev.push(-1);
    next.push(-1);
    if (op.dropOpener) {
      const p = prev[openerItem] as number;
      if (p === -1) head = wrapper;
      else next[p] = wrapper;
      prev[wrapper] = p;
    } else {
      next[openerItem] = wrapper;
      prev[wrapper] = openerItem;
    }
    if (op.dropCloser) {
      const nx = next[closerItem] as number;
      if (nx !== -1) prev[nx] = wrapper;
      next[wrapper] = nx;
    } else {
      next[wrapper] = closerItem;
      prev[closerItem] = wrapper;
    }
  }
  nodes.length = 0;
  for (let cur = head; cur !== -1; cur = next[cur] as number) nodes.push(values[cur] as InlineNode);
}

function stripTrailingSpacesTabs(line: string): string {
  let end = line.length;
  while (end > 0) {
    const code = line.charCodeAt(end - 1);
    if (code !== 32 && code !== 9) break;
    end--;
  }
  return line.slice(0, end);
}

/**
 * Parse block content lines into inline nodes. Lines join with line breaks;
 * constructs may span them.
 *
 * @param lines - Content lines without line breaks.
 * @param options - Flavor, breaks, and reference lookup.
 * @returns Parsed nodes plus labels looked up but undefined.
 */
export function parseInlineLines(lines: string[], options: InlineOptions): InlineResult {
  const len = lines.length;
  if (len === 0) return { nodes: EMPTY_NODES, unresolved: EMPTY_UNRESOLVED };
  const special = options.gfm ? SPECIAL_GFM_RE : SPECIAL_CM_RE;
  if (len === 1) {
    const source = stripTrailingSpacesTabs(lines[0] as string);
    if (source === "") return { nodes: EMPTY_NODES, unresolved: EMPTY_UNRESOLVED };
    if (!special.test(source) && !(options.gfm && hasExtendedAutolinkHint(source))) {
      return { nodes: EMPTY_NODES, unresolved: EMPTY_UNRESOLVED, plain: source };
    }
    return new InlineParser(source, options).parse();
  }
  let source = "";
  let plain = true;
  for (let at = 0; at < len; at++) {
    if (at > 0) source += "\n";
    let line = lines[at] as string;
    if (!options.hardBreaks || at === len - 1) {
      line = stripTrailingSpacesTabs(line);
    } else if (line.length > 0 && (line.endsWith(" ") || line.endsWith("\t"))) {
      plain = false;
    }
    if (plain && special.test(line)) plain = false;
    source += line;
  }
  if (plain && source !== "" && !(options.gfm && hasExtendedAutolinkHint(source))) {
    return { nodes: EMPTY_NODES, unresolved: EMPTY_UNRESOLVED, plain: source };
  }
  return new InlineParser(source, options).parse();
}


