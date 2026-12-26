/**
 * Raw HTML scanning and tokenization for the integrated sanitizer.
 *
 * @remarks
 * Implements the CommonMark raw HTML grammar for inline tags and HTML block
 * starts/ends, plus a small tokenizer that turns raw HTML block content into
 * text/element tokens while decoding entities the way an HTML parser does.
 */

import { decodeEntities, isAsciiLetterCp } from "./parser/text";
import type { SanitizerPolicy } from "./sanitizer";

/**
 * One HTML attribute found on an opening tag.
 *
 * @internal
 */
export interface HtmlAttr {
  /** Lowercased attribute name. */
  name: string;
  /** Decoded attribute value (empty for boolean attributes). */
  value: string;
}

/**
 * A token produced from raw HTML source.
 *
 * @internal
 */
export type HtmlToken =
  | { kind: "text"; text: string }
  | { kind: "open"; tag: string; attrs: HtmlAttr[]; selfClosing: boolean }
  | { kind: "close"; tag: string }
  | { kind: "comment" }
  | { kind: "pi" }
  | { kind: "declaration" }
  | { kind: "cdata" };

/**
 * A recognized inline raw HTML token and the offset just past it.
 *
 * @internal
 */
export interface ScannedHtml {
  token: HtmlToken;
  end: number;
}

/** Tags whose content is raw text or RCDATA in HTML parsing. */
export const RAW_TEXT_TAGS = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "plaintext",
]);

const RCDATA_TAGS = new Set(["textarea", "title"]);

/**
 * Whether a raw-text tag decodes entities in its content (RCDATA).
 *
 * @param tag - Lowercased tag name.
 * @returns True for textarea and title.
 */
export function isRcdataTag(tag: string): boolean {
  return RCDATA_TAGS.has(tag);
}

/**
 * Filter a tag's attributes through the active sanitizer policy.
 *
 * @param policy - Active sanitizer policy.
 * @param tag - Lowercased tag name.
 * @param attrs - Decoded attributes in source order.
 * @returns The allowed attributes, or null when none remain.
 */
export function filterHtmlAttrs(
  policy: SanitizerPolicy,
  tag: string,
  attrs: HtmlAttr[],
): Record<string, string> | null {
  let out: Record<string, string> | null = null;
  for (const attr of attrs) {
    if (!policy.allowsAttr(tag, attr.name)) continue;
    if (policy.isUrlAttr(attr.name) && !policy.isUrlValueAllowed(attr.name, attr.value)) continue;
    if (out === null) out = {};
    out[attr.name] = attr.value;
  }
  return out;
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/**
 * Whether an element is an HTML void element (never has children).
 *
 * @param tag - Lowercased tag name.
 * @returns True for HTML void tags.
 */
export function isVoidTag(tag: string): boolean {
  return VOID_TAGS.has(tag);
}

const HTML_BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "base",
  "basefont",
  "blockquote",
  "body",
  "caption",
  "center",
  "col",
  "colgroup",
  "dd",
  "details",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "frame",
  "frameset",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hr",
  "html",
  "iframe",
  "legend",
  "li",
  "link",
  "main",
  "menu",
  "menuitem",
  "nav",
  "noframes",
  "ol",
  "optgroup",
  "option",
  "p",
  "param",
  "search",
  "section",
  "summary",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "title",
  "tr",
  "track",
  "ul",
]);

function isHtmlWs(cp: number): boolean {
  return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d || cp === 0x0c;
}

function isTagNameChar(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0x2d
  );
}

function isAttrNameStart(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    cp === 0x5f ||
    cp === 0x3a
  );
}

function isAttrNameChar(cp: number): boolean {
  return (
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a) ||
    (cp >= 0x30 && cp <= 0x39) ||
    cp === 0x5f ||
    cp === 0x2e ||
    cp === 0x3a ||
    cp === 0x2d
  );
}

/** Scan a closing tag at `</`. */
function scanCloseTag(src: string, i: number): ScannedHtml | null {
  const len = src.length;
  if (src.charCodeAt(i) !== 0x3c || src.charCodeAt(i + 1) !== 0x2f) return null;
  let j = i + 2;
  if (j >= len || !isAsciiLetterCp(src.charCodeAt(j))) return null;
  const start = j;
  j++;
  while (j < len && isTagNameChar(src.charCodeAt(j))) j++;
  const tag = src.slice(start, j).toLowerCase();
  while (j < len && isHtmlWs(src.charCodeAt(j))) j++;
  if (src.charCodeAt(j) !== 0x3e) return null;
  return { token: { kind: "close", tag }, end: j + 1 };
}

/** Scan an opening tag at `<`. */
function scanOpenTag(src: string, i: number): ScannedHtml | null {
  const len = src.length;
  if (src.charCodeAt(i) !== 0x3c) return null;
  let j = i + 1;
  if (j >= len || !isAsciiLetterCp(src.charCodeAt(j))) return null;
  const nameStart = j;
  j++;
  while (j < len && isTagNameChar(src.charCodeAt(j))) j++;
  const tag = src.slice(nameStart, j).toLowerCase();
  const attrs: HtmlAttr[] = [];
  const seen = new Set<string>();
  for (;;) {
    const wsStart = j;
    while (j < len && isHtmlWs(src.charCodeAt(j))) j++;
    const hadWs = j > wsStart;
    if (j >= len) return null;
    const cp = src.charCodeAt(j);
    if (cp === 0x3e) {
      return { token: { kind: "open", tag, attrs, selfClosing: false }, end: j + 1 };
    }
    if (cp === 0x2f) {
      if (src.charCodeAt(j + 1) === 0x3e) {
        return { token: { kind: "open", tag, attrs, selfClosing: true }, end: j + 2 };
      }
      return null;
    }
    if (!hadWs || !isAttrNameStart(cp)) return null;
    const attrStart = j;
    j++;
    while (j < len && isAttrNameChar(src.charCodeAt(j))) j++;
    const name = src.slice(attrStart, j).toLowerCase();
    const afterName = j;
    while (j < len && isHtmlWs(src.charCodeAt(j))) j++;
    let value = "";
    if (src.charCodeAt(j) === 0x3d) {
      j++;
      while (j < len && isHtmlWs(src.charCodeAt(j))) j++;
      if (j >= len) return null;
      const quote = src.charCodeAt(j);
      if (quote === 0x22 || quote === 0x27) {
        j++;
        const valueStart = j;
        while (j < len && src.charCodeAt(j) !== quote) j++;
        if (j >= len) return null;
        value = src.slice(valueStart, j);
        j++;
      } else {
        const valueStart = j;
        while (j < len) {
          const vc = src.charCodeAt(j);
          if (
            isHtmlWs(vc) ||
            vc === 0x22 ||
            vc === 0x27 ||
            vc === 0x3d ||
            vc === 0x3c ||
            vc === 0x3e ||
            vc === 0x60
          ) {
            break;
          }
          j++;
        }
        if (j === valueStart) return null;
        value = src.slice(valueStart, j);
      }
    } else {
      j = afterName;
    }
    if (!seen.has(name)) {
      seen.add(name);
      attrs.push({ name, value: decodeEntities(value) });
    }
  }
}

/**
 * Scan an HTML comment starting with `<!--`.
 *
 * @remarks
 * CommonMark 0.31 follows HTML5 comment rules (allowing `--` inside); GFM
 * 0.29 predates that change and rejects comments containing `--` or the
 * abrupt `<!-->`/`<!--->` forms.
 */
function scanComment(src: string, i: number, legacy: boolean): ScannedHtml | null {
  if (!src.startsWith("<!--", i)) return null;
  if (!legacy) {
    if (src.startsWith("<!-->", i)) return { token: { kind: "comment" }, end: i + 5 };
    if (src.startsWith("<!--->", i)) return { token: { kind: "comment" }, end: i + 6 };
  }
  const close = src.indexOf("-->", i + 4);
  if (close === -1) return null;
  const text = src.slice(i + 4, close);
  if (text.startsWith(">") || text.startsWith("->") || text.endsWith("-")) return null;
  if (legacy && text.includes("--")) return null;
  return { token: { kind: "comment" }, end: close + 3 };
}

/** Scan a processing instruction starting with `<?`. */
function scanPi(src: string, i: number): ScannedHtml | null {
  if (src.charCodeAt(i) !== 0x3c || src.charCodeAt(i + 1) !== 0x3f) return null;
  const close = src.indexOf("?>", i + 2);
  if (close === -1) return null;
  return { token: { kind: "pi" }, end: close + 2 };
}

/** Scan a declaration starting with `<!` plus an ASCII letter. */
function scanDeclaration(src: string, i: number): ScannedHtml | null {
  if (src.charCodeAt(i) !== 0x3c || src.charCodeAt(i + 1) !== 0x21) return null;
  if (!isAsciiLetterCp(src.charCodeAt(i + 2))) return null;
  const close = src.indexOf(">", i + 3);
  if (close === -1) return null;
  return { token: { kind: "declaration" }, end: close + 1 };
}

/** Scan a CDATA section starting with `<![CDATA[`. */
function scanCdata(src: string, i: number): ScannedHtml | null {
  if (!src.startsWith("<![CDATA[", i)) return null;
  const close = src.indexOf("]]>", i + 9);
  if (close === -1) return null;
  return { token: { kind: "cdata" }, end: close + 3 };
}

/**
 * Scan one inline raw HTML token at `<`.
 *
 * @param src - Source text (may contain line breaks).
 * @param i - Offset of `<`.
 * @param legacyComments - Apply the GFM 0.29 comment grammar.
 * @returns The token and end offset, or null when this is not raw HTML.
 */
export function scanInlineHtml(
  src: string,
  i: number,
  legacyComments = false,
): ScannedHtml | null {
  if (src.charCodeAt(i) !== 0x3c) return null;
  const next = src.charCodeAt(i + 1);
  if (next === 0x21) {
    if (src.startsWith("<!--", i)) return scanComment(src, i, legacyComments);
    if (src.startsWith("<![CDATA[", i)) return scanCdata(src, i);
    return scanDeclaration(src, i);
  }
  if (next === 0x3f) return scanPi(src, i);
  if (next === 0x2f) return scanCloseTag(src, i);
  if (next === 0x20 || next === 0x09 || next === 0x0a || next === 0x0d) return null;
  return scanOpenTag(src, i);
}

function startsWithIgnoreCase(src: string, at: number, lower: string): boolean {
  for (let k = 0; k < lower.length; k++) {
    let cp = src.charCodeAt(at + k);
    if (cp >= 0x41 && cp <= 0x5a) cp += 32;
    if (cp !== lower.charCodeAt(k)) return false;
  }
  return true;
}

function wordEndsAt(src: string, at: number, lower: string): boolean {
  if (!startsWithIgnoreCase(src, at, lower)) return false;
  const next = src.charCodeAt(at + lower.length);
  return isHtmlWs(next) || next === 0x3e || Number.isNaN(next);
}

/**
 * Match an HTML block start at a content offset.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content character.
 * @param paragraphOpen - Whether a paragraph is open (blocks type 7).
 * @returns The CommonMark HTML block type 1–7, or null.
 */
export function matchHtmlBlockStart(
  line: string,
  offset: number,
  paragraphOpen: boolean,
): number | null {
  if (line.charCodeAt(offset) !== 0x3c) return null;
  const rest = line.slice(offset);
  if (
    wordEndsAt(rest, 1, "script") ||
    wordEndsAt(rest, 1, "pre") ||
    wordEndsAt(rest, 1, "style") ||
    wordEndsAt(rest, 1, "textarea")
  ) {
    return 1;
  }
  if (rest.startsWith("<!--")) return 2;
  if (rest.startsWith("<?")) return 3;
  if (rest.charCodeAt(1) === 0x21 && isAsciiLetterCp(rest.charCodeAt(2))) return 4;
  if (rest.startsWith("<![CDATA[")) return 5;
  const close = rest.charCodeAt(1) === 0x2f;
  const nameStart = close ? 2 : 1;
  if (!isAsciiLetterCp(rest.charCodeAt(nameStart))) {
    return null;
  }
  let j = nameStart + 1;
  while (j < rest.length && isTagNameChar(rest.charCodeAt(j))) j++;
  const name = rest.slice(nameStart, j).toLowerCase();
  const after = rest.charCodeAt(j);
  if (
    HTML_BLOCK_TAGS.has(name) &&
    (isHtmlWs(after) || after === 0x3e || (after === 0x2f && rest.charCodeAt(j + 1) === 0x3e) || Number.isNaN(after))
  ) {
    return 6;
  }
  if (paragraphOpen) return null;
  const scanned = close ? scanCloseTag(rest, 0) : scanOpenTag(rest, 0);
  if (scanned === null) return null;
  const token = scanned.token;
  if (token.kind === "open") {
    if (
      token.tag === "script" ||
      token.tag === "pre" ||
      token.tag === "style" ||
      token.tag === "textarea"
    ) {
      return null;
    }
    // Type 7 requires nothing but spaces and tabs after the tag.
    let k = scanned.end;
    while (k < rest.length) {
      const cp = rest.charCodeAt(k);
      if (cp !== 0x20 && cp !== 0x09) return null;
      k++;
    }
    return 7;
  }
  if (token.kind === "close") {
    let k = scanned.end;
    while (k < rest.length) {
      const cp = rest.charCodeAt(k);
      if (cp !== 0x20 && cp !== 0x09) return null;
      k++;
    }
    return 7;
  }
  return null;
}

const TYPE1_CLOSE_RES = [
  /<\/script>/i,
  /<\/pre>/i,
  /<\/style>/i,
  /<\/textarea>/i,
];

/**
 * Whether a line triggers an HTML block end condition (types 1–5).
 *
 * @param type - HTML block type 1–5.
 * @param line - Source line to check.
 * @returns True when the block ends on this line.
 */
export function htmlBlockEnds(type: number, line: string): boolean {
  switch (type) {
    case 1:
      for (const pattern of TYPE1_CLOSE_RES) if (pattern.test(line)) return true;
      return false;
    case 2:
      return line.includes("-->");
    case 3:
      return line.includes("?>");
    case 4:
      return line.includes(">");
    case 5:
      return line.includes("]]>");
    default:
      return false;
  }
}

interface RawTextClose {
  contentEnd: number;
  tagStart: number;
}

/**
 * Find a raw-text closing tag from a position.
 *
 * @param src - Source text.
 * @param from - Offset where raw text starts.
 * @param tag - Lowercased raw-text tag name.
 * @returns The content end and closing tag start, or null when unclosed.
 */
export function findRawTextClose(src: string, from: number, tag: string): RawTextClose | null {
  if (tag === "plaintext") return null;
  const lower = src.toLowerCase();
  const needle = `</${tag}`;
  let at = from;
  for (;;) {
    const found = lower.indexOf(needle, at);
    if (found === -1) return null;
    const after = lower.charCodeAt(found + needle.length);
    if (isHtmlWs(after) || after === 0x3e || after === 0x2f) {
      const scanned = scanCloseTag(src, found);
      if (scanned !== null) return { contentEnd: found, tagStart: found };
    }
    at = found + 2;
  }
}

/**
 * Tokenize raw HTML block content.
 *
 * @remarks
 * Normal text entities are decoded; raw-text elements (script, style, etc.)
 * keep their content verbatim until the matching closing tag. Comments,
 * processing instructions, declarations, and CDATA become drop tokens.
 *
 * @param raw - Raw HTML block source.
 * @param legacyComments - Apply the GFM 0.29 comment grammar.
 * @returns Tokens in document order.
 */
export function tokenizeHtml(raw: string, legacyComments = false): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const len = raw.length;
  let i = 0;
  let textStart = 0;
  const flushText = (end: number): void => {
    if (end > textStart) {
      tokens.push({ kind: "text", text: decodeEntities(raw.slice(textStart, end)) });
    }
  };
  while (i < len) {
    if (raw.charCodeAt(i) !== 0x3c) {
      i++;
      continue;
    }
    const scanned = scanInlineHtml(raw, i, legacyComments);
    if (scanned === null) {
      i++;
      continue;
    }
    flushText(i);
    const token = scanned.token;
    tokens.push(token);
    i = scanned.end;
    if (token.kind === "open" && RAW_TEXT_TAGS.has(token.tag)) {
      const close = findRawTextClose(raw, i, token.tag);
      if (close === null) {
        const text = raw.slice(i);
        if (text.length > 0) {
          tokens.push({
            kind: "text",
            text: RCDATA_TAGS.has(token.tag) ? decodeEntities(text) : text,
          });
        }
        i = len;
      } else {
        const text = raw.slice(i, close.contentEnd);
        if (text.length > 0) {
          tokens.push({
            kind: "text",
            text: RCDATA_TAGS.has(token.tag) ? decodeEntities(text) : text,
          });
        }
        const closing = scanCloseTag(raw, close.tagStart);
        if (closing !== null) {
          tokens.push(closing.token);
          i = closing.end;
        } else {
          i = close.contentEnd;
        }
      }
    }
    textStart = i;
  }
  flushText(len);
  return tokens;
}
