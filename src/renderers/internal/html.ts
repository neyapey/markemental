/**
 * Raw HTML scanning and tokenization for the integrated sanitizer.
 *
 * @remarks
 * Implements the CommonMark raw HTML grammar for inline tags and HTML block
 * starts/ends, plus a small tokenizer that turns raw HTML block content into
 * text/element tokens while decoding entities the way an HTML parser does.
 */

import { decodeEntities, isAsciiLetterCp } from "./parser/text";
import {
  matchTagInSource,
  type SanitizerAttrSet,
  type SanitizerPolicy,
} from "./sanitizer";

/**
 * A token produced from raw HTML source.
 *
 * @internal
 */
export type HtmlToken =
  | { kind: "text"; text: string }
  | {
      kind: "open";
      tag: string;
      attrs: Record<string, string> | null;
      selfClosing: boolean;
      allowed: boolean;
      rawText: boolean;
      voidTag: boolean;
    }
  | { kind: "close"; tag: string; allowed: boolean }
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

const HTML_WS_TABLE = new Uint8Array(128);
for (const cp of [0x20, 0x09, 0x0a, 0x0d, 0x0c]) HTML_WS_TABLE[cp] = 1;
const TAG_NAME_TABLE = new Uint8Array(128);
for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-") {
  const cp = ch.charCodeAt(0);
  TAG_NAME_TABLE[cp] = cp >= 0x41 && cp <= 0x5a ? 3 : 1;
}
const ATTR_NAME_START_TABLE = new Uint8Array(128);
for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_:") {
  ATTR_NAME_START_TABLE[ch.charCodeAt(0)] = 1;
}
const ATTR_NAME_TABLE = new Uint8Array(128);
for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-") {
  const cp = ch.charCodeAt(0);
  ATTR_NAME_TABLE[cp] = cp >= 0x41 && cp <= 0x5a ? 3 : 1;
}
const ATTR_CHAR = 1;
const ATTR_UPPER = 2;
const CANONICAL_ATTR_LIMIT = 12;

function isHtmlWs(cp: number): boolean {
  return HTML_WS_TABLE[cp] === 1;
}

function isAttrNameStart(cp: number): boolean {
  return ATTR_NAME_START_TABLE[cp] === 1;
}

function sourceEqualsLower(src: string, start: number, lower: string): boolean {
  for (let k = 0; k < lower.length; k++) {
    if ((src.charCodeAt(start + k) | 0x20) !== lower.charCodeAt(k)) return false;
  }
  return true;
}

function matchRawTextTag(src: string, start: number, end: number): string | null {
  switch (end - start) {
    case 3:
      return sourceEqualsLower(src, start, "xmp") ? "xmp" : null;
    case 5:
      if (sourceEqualsLower(src, start, "style")) return "style";
      return sourceEqualsLower(src, start, "title") ? "title" : null;
    case 6:
      if (sourceEqualsLower(src, start, "script")) return "script";
      return sourceEqualsLower(src, start, "iframe") ? "iframe" : null;
    case 7:
      return sourceEqualsLower(src, start, "noembed") ? "noembed" : null;
    case 8:
      if (sourceEqualsLower(src, start, "textarea")) return "textarea";
      return sourceEqualsLower(src, start, "noframes") ? "noframes" : null;
    case 9:
      return sourceEqualsLower(src, start, "plaintext") ? "plaintext" : null;
    default:
      return null;
  }
}

function matchVoidTag(src: string, start: number, end: number): boolean {
  switch (end - start) {
    case 2:
      if (sourceEqualsLower(src, start, "br")) return true;
      return sourceEqualsLower(src, start, "hr");
    case 3:
      if (sourceEqualsLower(src, start, "img")) return true;
      if (sourceEqualsLower(src, start, "col")) return true;
      return sourceEqualsLower(src, start, "wbr");
    case 4:
      return (
        sourceEqualsLower(src, start, "area") ||
        sourceEqualsLower(src, start, "base") ||
        sourceEqualsLower(src, start, "link") ||
        sourceEqualsLower(src, start, "meta")
      );
    case 5:
      return (
        sourceEqualsLower(src, start, "embed") ||
        sourceEqualsLower(src, start, "input") ||
        sourceEqualsLower(src, start, "param") ||
        sourceEqualsLower(src, start, "track")
      );
    case 6:
      return sourceEqualsLower(src, start, "source");
    default:
      return false;
  }
}

/** Scan a closing tag at `</`. */
function scanCloseTag(
  src: string,
  i: number,
  policy: SanitizerPolicy | null = null,
): ScannedHtml | null {
  const len = src.length;
  if (src.charCodeAt(i) !== 0x3c || src.charCodeAt(i + 1) !== 0x2f) return null;
  let j = i + 2;
  if (j >= len || !isAsciiLetterCp(src.charCodeAt(j))) return null;
  const start = j;
  let upper = false;
  j++;
  for (;;) {
    const info = TAG_NAME_TABLE[src.charCodeAt(j)];
    if ((info & 1) === 0) break;
    if ((info & 2) !== 0) upper = true;
    j++;
  }
  const groups = policy === null ? null : policy.allowedTagGroups;
  let tag: string;
  let allowed: boolean;
  if (groups === null) {
    tag = upper ? src.slice(start, j).toLowerCase() : src.slice(start, j);
    allowed = true;
  } else {
    const matched = matchTagInSource(groups, src, start, j);
    if (matched !== null) {
      tag = matched;
      allowed = true;
    } else {
      tag = matchRawTextTag(src, start, j) ?? "";
      allowed = false;
    }
  }
  while (HTML_WS_TABLE[src.charCodeAt(j)] === 1) j++;
  if (src.charCodeAt(j) !== 0x3e) return null;
  return { token: { kind: "close", tag, allowed }, end: j + 1 };
}

/**
 * Scan an opening tag at `<`, optionally filtering attributes through a policy.
 *
 * @param src - Source text.
 * @param i - Offset of `<`.
 * @param policy - When present, attributes are filtered and decoded as scanned.
 * @param collectAttrs - Whether to collect attributes at all; a syntax-only
 * probe for block-start classification skips them.
 */
function scanOpenTag(
  src: string,
  i: number,
  policy: SanitizerPolicy | null = null,
  collectAttrs = true,
): ScannedHtml | null {
  const len = src.length;
  if (src.charCodeAt(i) !== 0x3c) return null;
  let j = i + 1;
  if (j >= len || !isAsciiLetterCp(src.charCodeAt(j))) return null;
  const nameStart = j;
  let tagUpper = false;
  j++;
  for (;;) {
    const info = TAG_NAME_TABLE[src.charCodeAt(j)];
    if ((info & 1) === 0) break;
    if ((info & 2) !== 0) tagUpper = true;
    j++;
  }
  const groups = policy === null ? null : policy.allowedTagGroups;
  let tag: string;
  let allowed: boolean;
  let rawText: boolean;
  let voidTag: boolean;
  if (groups === null) {
    const raw = matchRawTextTag(src, nameStart, j);
    rawText = raw !== null;
    tag = raw ?? (tagUpper ? src.slice(nameStart, j).toLowerCase() : src.slice(nameStart, j));
    allowed = true;
    voidTag = matchVoidTag(src, nameStart, j);
  } else {
    const matched = matchTagInSource(groups, src, nameStart, j);
    if (matched !== null) {
      tag = matched;
      allowed = true;
      rawText = matchRawTextTag(src, nameStart, j) !== null;
      voidTag = matchVoidTag(src, nameStart, j);
    } else {
      const raw = matchRawTextTag(src, nameStart, j);
      tag = raw ?? "";
      allowed = false;
      rawText = raw !== null;
      voidTag = false;
    }
  }
  const filter = policy !== null && policy.mode !== "bypass" && allowed ? policy : null;
  const gatherAttrs = collectAttrs && allowed;
  const attrMap = filter === null ? null : filter.allowedAttrs;
  let attrs: Record<string, string> | null = null;
  let seen: string[] | null = null;
  let seenMask = 0;
  let attrAllow: SanitizerAttrSet | null | undefined = undefined;
  let attrAllowLoaded = false;
  for (;;) {
    const wsStart = j;
    while (HTML_WS_TABLE[src.charCodeAt(j)] === 1) j++;
    const hadWs = j > wsStart;
    if (j >= len) return null;
    const cp = src.charCodeAt(j);
    if (cp === 0x3e) {
      return {
        token: { kind: "open", tag, attrs, selfClosing: false, allowed, rawText, voidTag },
        end: j + 1,
      };
    }
    if (cp === 0x2f) {
      if (src.charCodeAt(j + 1) === 0x3e) {
        return {
          token: { kind: "open", tag, attrs, selfClosing: true, allowed, rawText, voidTag },
          end: j + 2,
        };
      }
      return null;
    }
    if (!hadWs || !isAttrNameStart(cp)) return null;
    const attrStart = j;
    let attrUpper = false;
    j++;
    for (;;) {
      const info = ATTR_NAME_TABLE[src.charCodeAt(j)];
      if ((info & ATTR_CHAR) === 0) break;
      if ((info & ATTR_UPPER) !== 0) attrUpper = true;
      j++;
    }
    let name = "";
    let keep = gatherAttrs;
    let duplicate = false;
    if (gatherAttrs) {
      if (filter === null) {
        name = attrUpper ? src.slice(attrStart, j).toLowerCase() : src.slice(attrStart, j);
        if (seen !== null) {
          for (let k = 0; k < seen.length; k++) {
            if (seen[k] === name) {
              duplicate = true;
              break;
            }
          }
        }
        if (!duplicate) (seen ??= []).push(name);
      } else {
        if (!attrAllowLoaded) {
          attrAllow = attrMap === null ? undefined : (attrMap.get(tag) ?? null);
          attrAllowLoaded = true;
        }
        const allow = attrAllow;
        if (allow === null || allow === undefined) {
          keep = false;
        } else if (allow.names.length <= CANONICAL_ATTR_LIMIT) {
          let matched = -1;
          const names = allow.names;
          const nameLength = j - attrStart;
          for (let idx = 0; idx < names.length; idx++) {
            const allowed = names[idx] as string;
            if (allowed.length !== nameLength) continue;
            let ok = true;
            for (let k = 0; k < nameLength; k++) {
              let scp = src.charCodeAt(attrStart + k);
              if (scp >= 0x41 && scp <= 0x5a) scp += 32;
              if (scp !== allowed.charCodeAt(k)) {
                ok = false;
                break;
              }
            }
            if (ok) {
              matched = idx;
              break;
            }
          }
          if (matched === -1) {
            keep = false;
          } else {
            name = names[matched] as string;
            const bit = 1 << matched;
            if ((seenMask & bit) !== 0) duplicate = true;
            else seenMask |= bit;
          }
        } else {
          name = attrUpper ? src.slice(attrStart, j).toLowerCase() : src.slice(attrStart, j);
          if (seen !== null) {
            for (let k = 0; k < seen.length; k++) {
              if (seen[k] === name) {
                duplicate = true;
                break;
              }
            }
          }
          if (!duplicate) (seen ??= []).push(name);
          if (!duplicate && !allow.set.has(name)) keep = false;
        }
      }
    }
    const afterName = j;
    while (HTML_WS_TABLE[src.charCodeAt(j)] === 1) j++;
    let valueStart = -1;
    let valueEnd = -1;
    if (src.charCodeAt(j) === 0x3d) {
      j++;
      while (HTML_WS_TABLE[src.charCodeAt(j)] === 1) j++;
      if (j >= len) return null;
      const quote = src.charCodeAt(j);
      if (quote === 0x22 || quote === 0x27) {
        const close = src.indexOf(quote === 0x22 ? '"' : "'", j + 1);
        if (close === -1) return null;
        valueStart = j + 1;
        valueEnd = close;
        j = close + 1;
      } else {
        valueStart = j;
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
        valueEnd = j;
      }
    } else {
      j = afterName;
    }
    if (!keep || duplicate) continue;
    const value = valueStart === -1 ? "" : decodeEntities(src.slice(valueStart, valueEnd));
    if (filter !== null && filter.urlAttrs.has(name) && !filter.isUrlValueAllowed(name, value)) continue;
    (attrs ??= {})[name] = value;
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
 * @param policy - Active sanitizer policy; when present, attributes are
 * filtered as the tag is scanned.
 * @returns The token and end offset, or null when this is not raw HTML.
 */
export function scanInlineHtml(
  src: string,
  i: number,
  legacyComments = false,
  policy: SanitizerPolicy | null = null,
): ScannedHtml | null {
  if (src.charCodeAt(i) !== 0x3c) return null;
  const next = src.charCodeAt(i + 1);
  if (next === 0x21) {
    if (src.startsWith("<!--", i)) return scanComment(src, i, legacyComments);
    if (src.startsWith("<![CDATA[", i)) return scanCdata(src, i);
    return scanDeclaration(src, i);
  }
  if (next === 0x3f) return scanPi(src, i);
  if (next === 0x2f) return scanCloseTag(src, i, policy);
  if (next === 0x20 || next === 0x09 || next === 0x0a || next === 0x0d) return null;
  return scanOpenTag(src, i, policy);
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

function hasTrailingAfterOpenTag(line: string, offset: number): boolean {
  const len = line.length;
  let k = offset + 1;
  for (;;) {
    const gt = line.indexOf(">", k);
    if (gt === -1) return false;
    const dq = line.indexOf('"', k);
    const sq = line.indexOf("'", k);
    let qEnd = -1;
    if (dq !== -1 && dq < gt && (sq === -1 || dq < sq)) {
      qEnd = line.indexOf('"', dq + 1);
    } else if (sq !== -1 && sq < gt) {
      qEnd = line.indexOf("'", sq + 1);
    }
    if (qEnd === -1) {
      if (dq !== -1 && dq < gt) return false;
      if (sq !== -1 && sq < gt) return false;
      let t = gt + 1;
      while (t < len) {
        const c = line.charCodeAt(t);
        if (c !== 0x20 && c !== 0x09) return true;
        t++;
      }
      return false;
    }
    k = qEnd + 1;
  }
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
  if (
    wordEndsAt(line, offset + 1, "script") ||
    wordEndsAt(line, offset + 1, "pre") ||
    wordEndsAt(line, offset + 1, "style") ||
    wordEndsAt(line, offset + 1, "textarea")
  ) {
    return 1;
  }
  if (line.startsWith("<!--", offset)) return 2;
  if (line.startsWith("<?", offset)) return 3;
  if (line.charCodeAt(offset + 1) === 0x21 && isAsciiLetterCp(line.charCodeAt(offset + 2))) return 4;
  if (line.startsWith("<![CDATA[", offset)) return 5;
  const close = line.charCodeAt(offset + 1) === 0x2f;
  const nameStart = offset + (close ? 2 : 1);
  if (!isAsciiLetterCp(line.charCodeAt(nameStart))) {
    return null;
  }
  let j = nameStart + 1;
  let upper = false;
  while (j < line.length) {
    const info = TAG_NAME_TABLE[line.charCodeAt(j)];
    if ((info & 1) === 0) break;
    if ((info & 2) !== 0) upper = true;
    j++;
  }
  const name = upper ? line.slice(nameStart, j).toLowerCase() : line.slice(nameStart, j);
  const after = line.charCodeAt(j);
  if (
    HTML_BLOCK_TAGS.has(name) &&
    (isHtmlWs(after) || after === 0x3e || (after === 0x2f && line.charCodeAt(j + 1) === 0x3e) || Number.isNaN(after))
  ) {
    return 6;
  }
  if (paragraphOpen) return null;
  if (!close && hasTrailingAfterOpenTag(line, offset)) return null;
  const scanned = close ? scanCloseTag(line, offset) : scanOpenTag(line, offset, null, false);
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
    while (k < line.length) {
      const cp = line.charCodeAt(k);
      if (cp !== 0x20 && cp !== 0x09) return null;
      k++;
    }
    return 7;
  }
  if (token.kind === "close") {
    let k = scanned.end;
    while (k < line.length) {
      const cp = line.charCodeAt(k);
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
  closing: ScannedHtml;
}

/**
 * Find a raw-text closing tag from a position.
 *
 * @param src - Source text.
 * @param from - Offset where raw text starts.
 * @param tag - Lowercased raw-text tag name.
 * @param policy - Active sanitizer policy, when known.
 * @returns The content end and closing token, or null when unclosed.
 */
export function findRawTextClose(
  src: string,
  from: number,
  tag: string,
  policy: SanitizerPolicy | null = null,
): RawTextClose | null {
  if (tag === "plaintext") return null;
  const tagLength = tag.length;
  let at = from;
  for (;;) {
    const found = src.indexOf("</", at);
    if (found === -1) return null;
    let sameTag = found + 2 + tagLength <= src.length;
    if (sameTag) {
      for (let k = 0; k < tagLength; k++) {
        let cp = src.charCodeAt(found + 2 + k);
        if (cp >= 0x41 && cp <= 0x5a) cp += 32;
        if (cp !== tag.charCodeAt(k)) {
          sameTag = false;
          break;
        }
      }
    }
    if (sameTag) {
      const after = src.charCodeAt(found + 2 + tagLength);
      if (isHtmlWs(after) || after === 0x3e || after === 0x2f) {
        const closing = scanCloseTag(src, found, policy);
        if (closing !== null) return { contentEnd: found, closing };
      }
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
 * @param policy - Active sanitizer policy, including its comment grammar and
 * attribute filtering.
 * @returns Tokens in document order.
 */
export function tokenizeHtml(raw: string, policy: SanitizerPolicy): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  const len = raw.length;
  const legacyComments = policy.gfm;
  let i = 0;
  let textStart = 0;
  const flushText = (end: number): void => {
    if (end > textStart) {
      tokens.push({ kind: "text", text: decodeEntities(raw.slice(textStart, end)) });
    }
  };
  for (;;) {
    const lt = raw.indexOf("<", i);
    if (lt === -1) break;
    i = lt;
    const scanned = scanInlineHtml(raw, i, legacyComments, policy);
    if (scanned === null) {
      i++;
      continue;
    }
    flushText(i);
    const token = scanned.token;
    tokens.push(token);
    i = scanned.end;
    if (token.kind === "open" && token.rawText) {
      const close = findRawTextClose(raw, i, token.tag, policy);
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
        const closing = close.closing;
        tokens.push(closing.token);
        i = closing.end;
      }
    }
    textStart = i;
  }
  flushText(len);
  return tokens;
}
