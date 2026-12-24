import { NAMED_ENTITIES } from "./entities";
import { UNICODE_PUNCT_RANGES, UNICODE_SPACE_SEPARATORS } from "./unicode-tables";

/**
 * Read the code point ending at `index`, combining surrogate pairs.
 *
 * @param text - Text to read from.
 * @param index - UTF-16 offset just past the character.
 * @returns The code point, or null when `index` is at the start.
 */
export function prevCodePoint(text: string, index: number): number | null {
  if (index <= 0) return null;
  const second = text.charCodeAt(index - 1);
  if (second >= 0xdc00 && second <= 0xdfff && index >= 2) {
    const first = text.charCodeAt(index - 2);
    if (first >= 0xd800 && first <= 0xdbff) {
      return (first - 0xd800) * 0x400 + (second - 0xdc00) + 0x10000;
    }
  }
  return second;
}

/**
 * Whether a code point is a space or tab.
 *
 * @param cp - Code point to test.
 * @returns True for U+0020 and U+0009.
 */
export function isSpaceOrTabCp(cp: number): boolean {
  return cp === 0x20 || cp === 0x09;
}

/**
 * Whether a code point is ASCII punctuation (`!` to `~` in the four
 * punctuation ranges).
 *
 * @param cp - Code point to test.
 * @returns True for U+0021–U+002F, U+003A–U+0040, U+005B–U+0060, U+007B–U+007E.
 */
export function isAsciiPunctCp(cp: number): boolean {
  return (
    (cp >= 0x21 && cp <= 0x2f) ||
    (cp >= 0x3a && cp <= 0x40) ||
    (cp >= 0x5b && cp <= 0x60) ||
    (cp >= 0x7b && cp <= 0x7e)
  );
}

/**
 * Whether a code point is an ASCII digit.
 *
 * @param cp - Code point to test.
 * @returns True for U+0030–U+0039.
 */
export function isDigitCp(cp: number): boolean {
  return cp >= 0x30 && cp <= 0x39;
}

/**
 * Whether a code point is an ASCII letter.
 *
 * @param cp - Code point to test.
 * @returns True for A–Z and a–z.
 */
export function isAsciiLetterCp(cp: number): boolean {
  return (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a);
}

/**
 * Whether a code point is ASCII alphanumeric.
 *
 * @param cp - Code point to test.
 * @returns True for A–Z, a–z, and 0–9.
 */
export function isAsciiAlnumCp(cp: number): boolean {
  return isAsciiLetterCp(cp) || isDigitCp(cp);
}

/**
 * Whether a code point is Unicode whitespace: Zs, tab, LF, FF, or CR.
 * Note VT (U+000B) is excluded by the spec.
 *
 * @param cp - Code point to test.
 * @returns True for whitespace characters.
 */
export function isUnicodeWhitespaceCp(cp: number): boolean {
  if (cp <= 0x20) {
    return cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0c || cp === 0x0d;
  }
  if (cp < 0x80) return false;
  let lo = 0;
  let hi = UNICODE_SPACE_SEPARATORS.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const value = UNICODE_SPACE_SEPARATORS[mid] as number;
    if (cp < value) hi = mid;
    else if (cp > value) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Whether a code point is Unicode punctuation: general categories P or S.
 *
 * @param cp - Code point to test.
 * @returns True for punctuation and symbol characters.
 */
export function isUnicodePunctCp(cp: number): boolean {
  if (cp < 0x80) return isAsciiPunctCp(cp);
  let lo = 0;
  let hi = UNICODE_PUNCT_RANGES.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const range = UNICODE_PUNCT_RANGES[mid] as readonly [number, number];
    if (cp < range[0]) hi = mid;
    else if (cp > range[1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * An entity or numeric character reference found in text.
 */
export interface EntityMatch {
  /** Decoded replacement text. */
  text: string;
  /** Offset just past the trailing semicolon. */
  end: number;
}

function parseNumericEntity(text: string, i: number): EntityMatch | null {
  let value = 0;
  let digits = 0;
  if (text[i] === "x" || text[i] === "X") {
    i++;
    while (i < text.length) {
      const c = text.charCodeAt(i);
      let d = -1;
      if (c >= 0x30 && c <= 0x39) d = c - 0x30;
      else if (c >= 0x41 && c <= 0x46) d = c - 0x41 + 10;
      else if (c >= 0x61 && c <= 0x66) d = c - 0x61 + 10;
      else break;
      value = value * 16 + d;
      digits++;
      i++;
    }
    if (digits === 0 || digits > 6 || text[i] !== ";") return null;
  } else {
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c < 0x30 || c > 0x39) break;
      value = value * 10 + (c - 0x30);
      digits++;
      i++;
    }
    if (digits === 0 || digits > 7 || text[i] !== ";") return null;
  }
  if (value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) {
    value = 0xfffd;
  }
  return { text: String.fromCodePoint(value), end: i + 1 };
}

/**
 * Match an entity or numeric character reference at `&`.
 *
 * @remarks
 * Named references require the trailing semicolon; without it they stay
 * literal. Unknown names stay literal too.
 *
 * @param text - Text to scan.
 * @param amp - Offset of `&`.
 * @returns The decoded text and end offset, or null for literal `&`.
 */
export function matchEntity(text: string, amp: number): EntityMatch | null {
  const after = amp + 1;
  if (text[after] === "#") return parseNumericEntity(text, after + 1);
  let end = after;
  while (end < text.length && isAsciiAlnumCp(text.charCodeAt(end))) end++;
  if (end === after || text[end] !== ";") return null;
  const replacement = NAMED_ENTITIES[text.slice(after, end)];
  if (replacement === undefined) return null;
  return { text: replacement, end: end + 1 };
}

const URL_SAFE_TABLE = new Uint8Array(128);
for (const ch of "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!$&'()*+,-./:;=?@_~#$%") {
  URL_SAFE_TABLE[ch.charCodeAt(0)] = 1;
}
const HEX_DIGITS = "0123456789ABCDEF";

function pushPercentEncoded(out: string[], byte: number): void {
  out.push("%", HEX_DIGITS[(byte >> 4) & 0xf] as string, HEX_DIGITS[byte & 0xf] as string);
}

function appendPercentEncoded(out: string[], cp: number): void {
  if (cp < 0x80) {
    pushPercentEncoded(out, cp);
  } else if (cp < 0x800) {
    pushPercentEncoded(out, 0xc0 | (cp >> 6));
    pushPercentEncoded(out, 0x80 | (cp & 0x3f));
  } else if (cp < 0x10000) {
    pushPercentEncoded(out, 0xe0 | (cp >> 12));
    pushPercentEncoded(out, 0x80 | ((cp >> 6) & 0x3f));
    pushPercentEncoded(out, 0x80 | (cp & 0x3f));
  } else {
    pushPercentEncoded(out, 0xf0 | (cp >> 18));
    pushPercentEncoded(out, 0x80 | ((cp >> 12) & 0x3f));
    pushPercentEncoded(out, 0x80 | ((cp >> 6) & 0x3f));
    pushPercentEncoded(out, 0x80 | (cp & 0x3f));
  }
}

/**
 * Decode entity and numeric character references in text. Unknown names
 * and malformed references stay literal.
 *
 * @param text - Raw text.
 * @returns The decoded text.
 */
export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "&") {
      const entity = matchEntity(text, i);
      if (entity !== null) {
        out += entity.text;
        i = entity.end;
        continue;
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

/**
 * Clean a link destination the way the reference renderer does: keep
 * alphanumerics and URL-safe punctuation as is, percent-encode everything
 * else by UTF-8 byte with uppercase hex.
 *
 * @remarks
 * `&` and `'` stay raw: they only need entity escaping in serialized HTML
 * source, and this renderer sets DOM attribute values directly.
 *
 * @param url - Decoded destination text.
 * @returns The cleaned destination.
 */
export function cleanUrl(url: string): string {
  let out: string[] | null = null;
  for (let i = 0; i < url.length; i++) {
    const unit = url.charCodeAt(i);
    if (unit < 0x80 && URL_SAFE_TABLE[unit] === 1) {
      if (out !== null) out.push(url[i] as string);
      continue;
    }
    out ??= [url.slice(0, i)];
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < url.length) {
      const low = url.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        appendPercentEncoded(out, (unit - 0xd800) * 0x400 + (low - 0xdc00) + 0x10000);
        i++;
        continue;
      }
    }
    appendPercentEncoded(out, unit >= 0xd800 && unit <= 0xdfff ? 0xfffd : unit);
  }
  return out === null ? url : out.join("");
}

/**
 * Whether a cleaned destination may link: `http:`, `https:`, and `mailto:`,
 * plus `xmpp:` when GFM is enabled, or schemeless paths, queries, and
 * fragments. Anything else stays literal text until the sanitizer supports it
 * (SPEC.md §7.7).
 *
 * @remarks
 * Runs on the `cleanUrl` output — the exact `href`/`src` value — so
 * encoded controls and whitespace cannot smuggle a scheme past the
 * scan the way browsers would parse them.
 *
 * @param url - Cleaned destination text.
 * @param gfm - Whether GFM-only schemes are enabled.
 * @returns True when the destination may link.
 */
export function isAllowedUrl(url: string, gfm = false): boolean {
  if (!isAsciiLetterCp(url.charCodeAt(0))) return true;
  let i = 1;
  const len = url.length;
  while (i < len) {
    const cp = url.charCodeAt(i);
    if (cp === 0x3a) {
      if (i === 4) {
        const c0 = url.charCodeAt(0) | 32;
        const c1 = url.charCodeAt(1) | 32;
        const c2 = url.charCodeAt(2) | 32;
        const c3 = url.charCodeAt(3) | 32;
        return (
          (c0 === 0x68 && c1 === 0x74 && c2 === 0x74 && c3 === 0x70) ||
          (gfm && c0 === 0x78 && c1 === 0x6d && c2 === 0x70 && c3 === 0x70)
        );
      }
      if (i === 5) {
        return (
          (url.charCodeAt(0) | 32) === 0x68 &&
          (url.charCodeAt(1) | 32) === 0x74 &&
          (url.charCodeAt(2) | 32) === 0x74 &&
          (url.charCodeAt(3) | 32) === 0x70 &&
          (url.charCodeAt(4) | 32) === 0x73
        );
      }
      if (i === 6) {
        return (
          (url.charCodeAt(0) | 32) === 0x6d &&
          (url.charCodeAt(1) | 32) === 0x61 &&
          (url.charCodeAt(2) | 32) === 0x69 &&
          (url.charCodeAt(3) | 32) === 0x6c &&
          (url.charCodeAt(4) | 32) === 0x74 &&
          (url.charCodeAt(5) | 32) === 0x6f
        );
      }
      return false;
    }
    if (!isAsciiAlnumCp(cp) && cp !== 0x2b && cp !== 0x2e && cp !== 0x2d) return true;
    i++;
  }
  return true;
}

// Full case foldings from CaseFolding.txt whose result differs from lowercase:
// ß and ẞ fold to "ss", long s to "s", and compatibility ligatures unfold.
const FOLD_EXCEPTIONS: Record<string, string> = {
  ß: "ss",
  ſ: "s",
  և: "եւ",
  ẞ: "ss",
  ﬀ: "ff",
  ﬁ: "fi",
  ﬂ: "fl",
  ﬃ: "ffi",
  ﬄ: "ffl",
  ﬅ: "st",
  ﬆ: "st",
  ﬓ: "մն",
  ﬔ: "մե",
  ﬕ: "մի",
  ﬖ: "վն",
  ﬗ: "մխ",
};

/**
 * Normalize a link label for reference matching: Unicode case fold, strip
 * surrounding whitespace, collapse internal whitespace runs to one space.
 *
 * @param label - Raw label without its brackets.
 * @returns The normalized form used as the reference key.
 */
export function normalizeLabel(label: string): string {
  let ascii = true;
  let hasUpper = false;
  let hasWhitespace = false;
  for (let i = 0; i < label.length; i++) {
    const cp = label.charCodeAt(i);
    if (cp >= 0x80) {
      ascii = false;
      break;
    }
    if (cp >= 0x41 && cp <= 0x5a) hasUpper = true;
    else if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) hasWhitespace = true;
  }
  let folded: string;
  if (ascii) {
    if (!hasWhitespace) return hasUpper ? label.toLowerCase() : label;
    folded = hasUpper ? label.toLowerCase() : label;
  } else {
    let expanded = "";
    for (const ch of label) expanded += FOLD_EXCEPTIONS[ch] ?? ch;
    folded = expanded.toLowerCase();
  }
  const len = folded.length;
  let start = 0;
  while (start < len) {
    const cp = folded.charCodeAt(start);
    if (cp !== 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d) break;
    start++;
  }
  let end = len;
  while (end > start) {
    const cp = folded.charCodeAt(end - 1);
    if (cp !== 0x20 && cp !== 0x09 && cp !== 0x0a && cp !== 0x0d) break;
    end--;
  }
  if (start === end) return "";
  let out = "";
  let runStart = start;
  for (let i = start; i < end; i++) {
    const cp = folded.charCodeAt(i);
    if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      if (runStart < i) out += folded.slice(runStart, i);
      out += " ";
      i++;
      while (i < end) {
        const next = folded.charCodeAt(i);
        if (next !== 0x20 && next !== 0x09 && next !== 0x0a && next !== 0x0d) break;
        i++;
      }
      runStart = i;
      i--;
    }
  }
  if (runStart < end) out += folded.slice(runStart, end);
  return out;
}
