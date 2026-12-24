import {
  isAsciiAlnumCp,
  isUnicodePunctCp,
  isUnicodeWhitespaceCp,
  prevCodePoint,
} from "./text";

/**
 * A matched extended autolink.
 *
 * @internal
 */
export interface ExtendedAutolink {
  /** Offset just past the link in the source. */
  end: number;
  /** Link destination. */
  dest: string;
  /** Visible link text. */
  label: string;
}

/** Piece of text after splitting out extended email autolinks. */
export type EmailSegment =
  | { kind: "text"; text: string }
  | { kind: "link"; dest: string; label: string };

const CANDIDATE_RE = /www\.|https?:\/\//gi;

function isBoundaryChar(src: string, index: number): boolean {
  if (index === 0) return true;
  const cp = prevCodePoint(src, index);
  if (cp === null || isUnicodeWhitespaceCp(cp)) return true;
  return cp === 0x2a || cp === 0x5f || cp === 0x7e || cp === 0x28;
}

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d;
}

/**
 * Find the start of the next extended `www.` or `http(s)://` autolink
 * candidate at or after `from`.
 *
 * @param src - Inline source text.
 * @param from - Offset to search from.
 * @returns Candidate start offset, or -1.
 */
export function findExtendedUrlStart(src: string, from: number): number {
  if (from >= src.length) return -1;
  CANDIDATE_RE.lastIndex = from;
  for (;;) {
    const match = CANDIDATE_RE.exec(src);
    if (match === null) return -1;
    const index = match.index;
    const text = src.slice(index);
    const isWww = text.startsWith("www.");
    const isUrl = /^https?:\/\//i.test(text);
    if ((isWww || isUrl) && isBoundaryChar(src, index)) return index;
    CANDIDATE_RE.lastIndex = index + 1;
  }
}

/**
 * Whether a GFM source could contain an extended autolink hint.
 *
 * @param src - Source text.
 * @returns True when scanning for extended autolinks is needed.
 */
export function hasExtendedAutolinkHint(src: string): boolean {
  return src.includes("www.") || src.includes("://") || src.includes("@");
}

function isDomainChar(cp: number): boolean {
  return cp === 0x5f || cp === 0x2d || cp === 0x2e || (!isUnicodePunctCp(cp) && !isUnicodeWhitespaceCp(cp));
}

/**
 * Scan a candidate domain starting at `start`, returning the offset where
 * the domain ends, or -1 when it is not a valid domain.
 */
function scanDomain(src: string, start: number, requirePeriod: boolean): number {
  const len = src.length;
  if (start >= len) return -1;
  const first = src.codePointAt(start) as number;
  if (isUnicodeWhitespaceCp(first) || isUnicodePunctCp(first)) return -1;
  let i = start;
  while (i < len) {
    const cp = src.codePointAt(i) as number;
    if (cp === 0x5c && i + 1 < len) {
      i += 2;
      continue;
    }
    if (!isDomainChar(cp)) break;
    i += cp > 0xffff ? 2 : 1;
  }
  const raw = src.slice(start, i);
  const trimmed = raw.replace(/\.+$/, "");
  if (trimmed === "") return -1;
  const segments = trimmed.split(".");
  for (const segment of segments) {
    if (segment === "") return -1;
  }
  if (requirePeriod && segments.length < 2) return -1;
  const lastTwo = segments.slice(-2);
  if (lastTwo.some((segment) => segment.includes("_"))) {
    if (segments.length <= 11) return -1;
  }
  return i;
}

/**
 * Apply extended autolink path validation, trimming trailing punctuation
 * and unmatched closing parentheses.
 */
function autolinkDelim(src: string, start: number, end: number): number {
  let linkEnd = end;
  let opening = 0;
  let closing = 0;
  for (let i = start; i < linkEnd; i++) {
    const code = src.charCodeAt(i);
    if (code === 60) {
      linkEnd = i;
      break;
    }
    if (code === 40) opening++;
    else if (code === 41) closing++;
  }
  while (linkEnd > start) {
    const code = src.charCodeAt(linkEnd - 1);
    if (code === 41) {
      if (closing <= opening) break;
      closing--;
      linkEnd--;
    } else if (
      code === 63 ||
      code === 33 ||
      code === 46 ||
      code === 44 ||
      code === 58 ||
      code === 42 ||
      code === 95 ||
      code === 126 ||
      code === 39 ||
      code === 34
    ) {
      linkEnd--;
    } else if (code === 59) {
      let newEnd = linkEnd - 2;
      while (newEnd >= start && isAsciiAlnumCp(src.charCodeAt(newEnd))) newEnd--;
      if (newEnd < linkEnd - 2 && newEnd >= start && src.charCodeAt(newEnd) === 38) {
        linkEnd = newEnd;
      } else {
        linkEnd--;
      }
    } else {
      break;
    }
  }
  return linkEnd;
}

/**
 * Match an extended `www.` or `http(s)://` autolink at a source offset.
 *
 * @param src - Inline source text.
 * @param index - Offset to match at.
 * @returns The match, or null.
 */
export function matchExtendedUrlAutolink(src: string, index: number): ExtendedAutolink | null {
  if (!isBoundaryChar(src, index)) return null;
  const rest = src.slice(index);
  let domainStart: number;
  let www = false;
  let destPrefix = "";
  if (rest.startsWith("www.")) {
    domainStart = index;
    www = true;
    destPrefix = "http://";
  } else {
    const match = /^https?:\/\//i.exec(rest);
    if (match === null) return null;
    domainStart = index + match[0].length;
  }
  const domainEnd = scanDomain(src, domainStart, www);
  if (domainEnd === -1) return null;
  let end = domainEnd;
  while (end < src.length) {
    const code = src.charCodeAt(end);
    if (isAsciiWhitespace(code) || code === 60) break;
    end++;
  }
  end = autolinkDelim(src, index, end);
  if (end <= index) return null;
  const label = src.slice(index, end);
  return { end, dest: destPrefix + label, label };
}

function isLocalChar(cp: number): boolean {
  return isAsciiAlnumCp(cp) || cp === 0x2e || cp === 0x2d || cp === 0x5f || cp === 0x2b;
}

function isAsciiAlnum(code: number): boolean {
  return isAsciiAlnumCp(code);
}

function protocolBefore(text: string, localStart: number, protocol: string): boolean {
  const start = localStart - protocol.length;
  if (start < 0) return false;
  if (text.slice(start, localStart) !== protocol) return false;
  if (start > 0 && isAsciiAlnum(text.charCodeAt(start - 1))) return false;
  return true;
}

/**
 * Split a text node's content into text and extended email/protocol links.
 *
 * @param text - Text node content.
 * @returns Segments when at least one link is found, else null.
 */
export function splitEmailAutolinks(text: string): EmailSegment[] | null {
  const segments: EmailSegment[] = [];
  let last = 0;
  let offset = 0;
  let found = false;
  while (offset < text.length) {
    const at = text.indexOf("@", offset);
    if (at === -1) break;
    let start = at;
    while (start > 0 && isLocalChar(text.charCodeAt(start - 1))) start--;
    if (start === at) {
      offset = at + 1;
      continue;
    }
    let autoMailto = true;
    let isXmpp = false;
    if (start > 0 && text.charCodeAt(start - 1) === 58) {
      if (protocolBefore(text, start, "mailto:")) {
        start -= 7;
        autoMailto = false;
      } else if (protocolBefore(text, start, "xmpp:")) {
        start -= 5;
        autoMailto = false;
        isXmpp = true;
      }
    }
    const domainStart = at + 1;
    if (domainStart >= text.length || text.charCodeAt(domainStart) === 46) {
      offset = at + 1;
      continue;
    }
    let i = domainStart;
    let periods = 0;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code === 46) {
        if (i + 1 >= text.length || !isAsciiAlnum(text.charCodeAt(i + 1))) break;
        periods++;
        i++;
        continue;
      }
      if (isAsciiAlnum(code) || code === 45 || code === 95) {
        i++;
        continue;
      }
      break;
    }
    if (periods === 0) {
      offset = at + 1;
      continue;
    }
    const lastChar = text.charCodeAt(i - 1);
    if (lastChar === 45 || lastChar === 95) {
      offset = at + 1;
      continue;
    }
    if (isXmpp && i < text.length && text.charCodeAt(i) === 47) {
      i++;
      while (i < text.length) {
        const code = text.charCodeAt(i);
        if (isAsciiAlnum(code) || code === 64 || code === 46) i++;
        else break;
      }
    }
    let end = autolinkDelim(text, start, i);
    if (end <= at) {
      offset = at + 1;
      continue;
    }
    const label = text.slice(start, end);
    const dest = autoMailto ? `mailto:${label}` : label;
    if (start > last) segments.push({ kind: "text", text: text.slice(last, start) });
    segments.push({ kind: "link", dest, label });
    found = true;
    last = end;
    offset = end;
  }
  if (!found) return null;
  if (last < text.length) segments.push({ kind: "text", text: text.slice(last) });
  return segments;
}
