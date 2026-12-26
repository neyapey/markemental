/**
 * Built-in sanitization policy shared by the parser and renderers.
 *
 * @remarks
 * Destination cleaning and scheme checks live here, along with the tag and
 * attribute policy used while raw HTML is tokenized. The policy is applied as
 * tokens are parsed; there is no separate sanitizer pass over rendered output.
 */

import type { SanitizerConfig, SanitizerMode } from "../sanitizer";
import { isAsciiAlnumCp, isAsciiLetterCp } from "./parser/text";

/**
 * A normalized sanitizer policy for one renderer configuration and flavor.
 *
 * @internal
 */
export interface SanitizerPolicy {
  /** Active sanitization mode. */
  readonly mode: SanitizerMode;
  /** Whether the GFM flavor is active. */
  readonly gfm: boolean;
  /** Whether a raw HTML tag may be emitted. */
  allowsTag(tag: string): boolean;
  /** Whether an attribute may be emitted on a raw HTML tag. */
  allowsAttr(tag: string, attr: string): boolean;
  /** Whether an attribute carries a URL that needs scheme checking. */
  isUrlAttr(attr: string): boolean;
  /** Whether a decoded URL attribute value is allowed under the current mode. */
  isUrlValueAllowed(attr: string, value: string): boolean;
  /** Whether a complete link destination is allowed under the current mode. */
  allowsDestination(dest: string): boolean;
  /** Clean and validate a markdown link or image destination. */
  sanitizeLinkDest(raw: string): string | null;
}

const MARKDOWN_TAGS_COMMONMARK = new Set([
  "a",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "li",
  "pre",
  "code",
  "em",
  "strong",
  "img",
  "br",
  "hr",
]);

const MARKDOWN_TAGS_GFM = new Set([
  ...MARKDOWN_TAGS_COMMONMARK,
  "del",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "input",
]);

const DEFAULT_ATTRS: Record<string, readonly string[]> = {
  a: ["href", "title"],
  img: ["src", "alt", "title"],
  code: ["class"],
  ol: ["start"],
  th: ["align"],
  td: ["align"],
  input: ["type", "checked", "disabled"],
};

const URL_ATTRS = new Set([
  "href",
  "src",
  "action",
  "formaction",
  "poster",
  "background",
  "cite",
  "xlink:href",
  "srcset",
]);

const SAFE_URL_SCHEMES = [
  "http",
  "https",
  "mailto",
  "tel",
  "sms",
  "ftp",
  "ftps",
  "irc",
  "ircs",
  "xmpp",
  "matrix",
  "magnet",
  "webcal",
];

/**
 * Create the normalized policy for a renderer config.
 *
 * @param config - Renderer sanitizer config.
 * @param gfm - Whether the GFM flavor defaults apply.
 * @returns The normalized policy.
 */
export function createSanitizerPolicy(
  config: SanitizerConfig | undefined,
  gfm: boolean,
): SanitizerPolicy {
  const source: SanitizerConfig = config ?? {};
  const mode: SanitizerMode =
    source.mode === "escape" || source.mode === "bypass" ? source.mode : "sanitize";
  const markdownTags = gfm ? MARKDOWN_TAGS_GFM : MARKDOWN_TAGS_COMMONMARK;
  const extraTags = new Map<string, true | Set<string>>();
  const rawAllow = source.allow;
  if (rawAllow !== undefined && rawAllow !== null && typeof rawAllow === "object") {
    for (const key of Object.keys(rawAllow)) {
      const value = rawAllow[key];
      const tag = key.toLowerCase();
      if (value === true) {
        extraTags.set(tag, true);
      } else if (Array.isArray(value)) {
        const attrs = new Set<string>();
        for (const attr of value) attrs.add(String(attr).toLowerCase());
        extraTags.set(tag, attrs);
      }
    }
  }

  const allowsTag = (tag: string): boolean => {
    if (mode === "bypass") return true;
    if (markdownTags.has(tag)) return true;
    return extraTags.has(tag);
  };
  const allowsAttr = (tag: string, attr: string): boolean => {
    if (mode === "bypass") return true;
    const defaults = DEFAULT_ATTRS[tag];
    if (defaults !== undefined && defaults.includes(attr)) return true;
    const extra = extraTags.get(tag);
    if (extra instanceof Set && extra.has(attr)) return true;
    const wildcard = extraTags.get("*");
    return wildcard instanceof Set && wildcard.has(attr);
  };
  const isUrlAttr = (attr: string): boolean => URL_ATTRS.has(attr);
  const isUrlValueAllowed = (attr: string, value: string): boolean => {
    if (mode === "bypass") return true;
    if (attr === "srcset") {
      for (const candidate of value.split(",")) {
        const url = candidate.trim().split(/\s+/, 1)[0] ?? "";
        if (!urlAllowsMode(url, gfm, mode)) return false;
      }
      return true;
    }
    return urlAllowsMode(value, gfm, mode);
  };
  const allowsDestination = (dest: string): boolean => urlAllowsMode(dest, gfm, mode);
  const sanitizeLinkDest = (raw: string): string | null => {
    const cleaned = cleanUrl(raw);
    return urlAllowsMode(cleaned, gfm, mode) ? cleaned : null;
  };

  return {
    mode,
    gfm,
    allowsTag,
    allowsAttr,
    isUrlAttr,
    isUrlValueAllowed,
    allowsDestination,
    sanitizeLinkDest,
  };
}

function urlAllowsMode(value: string, gfm: boolean, mode: SanitizerMode): boolean {
  if (mode === "bypass") return true;
  if (mode === "escape") return isAllowedUrl(value, gfm);
  return isAllowedSafeUrl(value);
}

function schemeEquals(value: string, start: number, end: number, lower: string): boolean {
  if (end - start !== lower.length) return false;
  for (let k = 0; k < lower.length; k++) {
    if ((value.charCodeAt(start + k) | 0x20) !== lower.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * Whether a value is schemeless or uses one of the safe sanitize-mode schemes.
 *
 * @remarks
 * Follows browser URL parsing closely enough for safety checks: leading C0
 * controls and spaces are skipped and ASCII tabs and line breaks are removed
 * before the scheme is compared. The common no-control path compares scheme
 * characters directly without allocating a lowercase string.
 */
function isAllowedSafeUrl(value: string): boolean {
  const len = value.length;
  let i = 0;
  while (i < len) {
    const cp = value.charCodeAt(i);
    if (cp <= 0x20 || cp === 0x7f) {
      i++;
      continue;
    }
    break;
  }
  if (i >= len || !isAsciiLetterCp(value.charCodeAt(i))) return true;
  const start = i;
  i++;
  let normalized: string | null = null;
  while (i < len) {
    const cp = value.charCodeAt(i);
    if (cp === 0x3a) {
      if (normalized === null) {
        for (const scheme of SAFE_URL_SCHEMES) {
          if (schemeEquals(value, start, i, scheme)) return true;
        }
        return false;
      }
      return SAFE_URL_SCHEMES.includes(normalized);
    }
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      if (normalized === null) normalized = value.slice(start, i).toLowerCase();
      i++;
      continue;
    }
    if (
      (cp >= 0x41 && cp <= 0x5a) ||
      (cp >= 0x61 && cp <= 0x7a) ||
      (cp >= 0x30 && cp <= 0x39) ||
      cp === 0x2b ||
      cp === 0x2e ||
      cp === 0x2d
    ) {
      if (normalized !== null) {
        normalized += String.fromCharCode(cp >= 0x41 && cp <= 0x5a ? cp + 32 : cp);
      }
      i++;
      continue;
    }
    return true;
  }
  return true;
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
 * Whether a cleaned destination may link under the legacy allowlist:
 * `http:`, `https:`, and `mailto:`, plus `xmpp:` when GFM is enabled, or
 * schemeless paths, queries, and fragments.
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
