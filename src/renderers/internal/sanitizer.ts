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
 * Group lowercased tag names by length and first two characters.
 *
 * @param names - Tag names to group.
 * @returns Buckets keyed by the tag name shape.
 * @internal
 */
export function buildTagGroups(
  names: Iterable<string>,
): ReadonlyMap<number, string | readonly string[]> {
  const groups = new Map<number, string | string[]>();
  for (const name of names) {
    const len = name.length;
    if (len === 0 || len > 0xffff) continue;
    const c0 = name.charCodeAt(0) | 0x20;
    const c1 = len > 1 ? name.charCodeAt(1) | 0x20 : 0;
    if (c0 > 0x7f || c1 > 0x7f) continue;
    const key = (len << 16) | (c0 << 8) | c1;
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, name);
    else if (typeof existing === "string") groups.set(key, [existing, name]);
    else existing.push(name);
  }
  return groups;
}

/**
 * Match a source tag name against grouped canonical names.
 *
 * @param groups - Groups from {@link buildTagGroups}.
 * @param src - Source text.
 * @param start - Tag name start offset.
 * @param end - Tag name end offset.
 * @returns The canonical allowed name, or null.
 * @internal
 */
export function matchTagInSource(
  groups: ReadonlyMap<number, string | readonly string[]>,
  src: string,
  start: number,
  end: number,
): string | null {
  const len = end - start;
  if (len === 0 || len > 0xffff) return null;
  const c0 = src.charCodeAt(start) | 0x20;
  const c1 = len > 1 ? (src.charCodeAt(start + 1) | 0x20) : 0;
  const found = groups.get((len << 16) | (c0 << 8) | c1);
  if (found === undefined) return null;
  if (typeof found === "string") {
    for (let k = 2; k < len; k++) {
      if ((src.charCodeAt(start + k) | 0x20) !== found.charCodeAt(k)) return null;
    }
    return found;
  }
  for (let n = 0; n < found.length; n++) {
    const name = found[n] as string;
    let ok = true;
    for (let k = 2; k < len; k++) {
      if ((src.charCodeAt(start + k) | 0x20) !== name.charCodeAt(k)) {
        ok = false;
        break;
      }
    }
    if (ok) return name;
  }
  return null;
}

/**
 * Allowed attribute names for one raw HTML tag.
 *
 * @internal
 */
export interface SanitizerAttrSet {
  /** Lowercased allowed names in insertion order. */
  readonly names: readonly string[];
  /** Membership set for large allowlists. */
  readonly set: ReadonlySet<string>;
}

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
  /** Grouped allowed raw HTML tags, or null when all tags pass through. */
  readonly allowedTagGroups: ReadonlyMap<number, string | readonly string[]> | null;
  /** Allowed attributes per tag, or null when all attributes pass through. */
  readonly allowedAttrs: ReadonlyMap<string, SanitizerAttrSet> | null;
  /** Attribute names whose values carry URLs. */
  readonly urlAttrs: ReadonlySet<string>;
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

const DANGEROUS_TAGS = new Set([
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

function isForbiddenAttr(name: string): boolean {
  return name === "style" || name === "srcdoc" || name.startsWith("on");
}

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
  "imagesrcset",
  "ping",
  "archive",
  "data",
  "longdesc",
  "manifest",
  "usemap",
  "profile",
  "icon",
  "codebase",
  "classid",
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
  const bypass = mode === "bypass";
  const allowUnsafeHtml = source.allowUnsafeHtml === true;
  const allowedTags = new Set(mode === "sanitize" || mode === "escape" ? (gfm ? MARKDOWN_TAGS_GFM : MARKDOWN_TAGS_COMMONMARK) : []);
  const extraAttrs = new Map<string, Set<string>>();
  let wildcardAttrs: Set<string> | null = null;
  const rawAllow = source.allow;
  if (rawAllow !== undefined && rawAllow !== null && typeof rawAllow === "object") {
    for (const key of Object.keys(rawAllow)) {
      const value = rawAllow[key];
      const tag = key.toLowerCase();
      const wildcard = tag === "*";
      if (!wildcard && (allowUnsafeHtml || !DANGEROUS_TAGS.has(tag))) allowedTags.add(tag);
      if (value === true) {
        if (wildcard) wildcardAttrs ??= new Set();
      } else if (Array.isArray(value)) {
        const attrs = new Set<string>();
        for (const attr of value) {
          const name = String(attr).toLowerCase();
          if (allowUnsafeHtml || !isForbiddenAttr(name)) attrs.add(name);
        }
        if (wildcard) {
          wildcardAttrs ??= new Set();
          for (const attr of attrs) wildcardAttrs.add(attr);
        } else if (allowUnsafeHtml || !DANGEROUS_TAGS.has(tag)) {
          extraAttrs.set(tag, attrs);
        }
      }
    }
  }
  const allowedAttrs = new Map<string, SanitizerAttrSet>();
  if (!bypass) {
    for (const tag of allowedTags) {
      const defaults = Object.hasOwn(DEFAULT_ATTRS, tag) ? DEFAULT_ATTRS[tag] : undefined;
      const extra = extraAttrs.get(tag);
      if ((defaults === undefined || defaults.length === 0) && extra === undefined && wildcardAttrs === null) {
        continue;
      }
      const attrs = new Set<string>();
      if (defaults !== undefined) for (const attr of defaults) attrs.add(attr);
      if (extra !== undefined) for (const attr of extra) attrs.add(attr);
      if (wildcardAttrs !== null) for (const attr of wildcardAttrs) attrs.add(attr);
      if (attrs.size > 0) allowedAttrs.set(tag, { names: [...attrs], set: attrs });
    }
  }

  let isUrlValueAllowed: (attr: string, value: string) => boolean;
  let allowsDestination: (dest: string) => boolean;
  let sanitizeLinkDest: (raw: string) => string | null;
  if (bypass) {
    isUrlValueAllowed = () => true;
    allowsDestination = () => true;
    sanitizeLinkDest = (raw: string): string => cleanUrl(raw);
  } else {
    const checkUrl: (url: string) => boolean =
      mode === "escape" ? (url) => isAllowedUrl(url, gfm) : isAllowedSafeUrl;
    isUrlValueAllowed = (attr: string, value: string): boolean => {
      if (attr === "srcset" || attr === "imagesrcset") {
        return srcsetAllows(value, checkUrl);
      }
      if (attr === "ping" || attr === "archive") return urlListAllows(value, checkUrl);
      return checkUrl(value);
    };
    allowsDestination = checkUrl;
    sanitizeLinkDest = (raw: string): string | null => {
      const cleaned = cleanUrl(raw);
      return checkUrl(cleaned) ? cleaned : null;
    };
  }

  return {
    mode,
    gfm,
    allowedTagGroups: bypass ? null : buildTagGroups(allowedTags),
    allowedAttrs: bypass ? null : allowedAttrs,
    urlAttrs: URL_ATTRS,
    isUrlValueAllowed,
    allowsDestination,
    sanitizeLinkDest,
  };
}

function srcsetAllows(
  value: string,
  checkUrl: (url: string) => boolean,
): boolean {
  for (const candidate of value.split(",")) {
    const url = candidate.trim().split(/\s+/, 1)[0] ?? "";
    if (!checkUrl(url)) return false;
  }
  return true;
}

function urlListAllows(
  value: string,
  checkUrl: (url: string) => boolean,
): boolean {
  for (const part of value.split(/\s+/)) {
    if (part !== "" && !checkUrl(part)) return false;
  }
  return true;
}

function schemeEquals(value: string, start: number, end: number, lower: string): boolean {
  if (end - start !== lower.length) return false;
  for (let k = 0; k < lower.length; k++) {
    if ((value.charCodeAt(start + k) | 0x20) !== lower.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * Whether a scheme range is one of the safe sanitize-mode schemes.
 *
 * @param value - URL or attribute value.
 * @param start - Offset of the scheme's first letter.
 * @param end - Offset of the colon ending the scheme.
 * @returns True when the scheme is in the safe allowlist.
 */
function isSafeScheme(value: string, start: number, end: number): boolean {
  const length = end - start;
  switch (value.charCodeAt(start) | 0x20) {
    case 0x68: // h: http / https
      if (length === 4) return schemeEquals(value, start, end, "http");
      return length === 5 && schemeEquals(value, start, end, "https");
    case 0x6d: // m: mailto / matrix / magnet
      if (length !== 6) return false;
      return (
        schemeEquals(value, start, end, "mailto") ||
        schemeEquals(value, start, end, "matrix") ||
        schemeEquals(value, start, end, "magnet")
      );
    case 0x74: // t: tel
      return length === 3 && schemeEquals(value, start, end, "tel");
    case 0x73: // s: sms
      return length === 3 && schemeEquals(value, start, end, "sms");
    case 0x66: // f: ftp / ftps
      if (length === 3) return schemeEquals(value, start, end, "ftp");
      return length === 4 && schemeEquals(value, start, end, "ftps");
    case 0x69: // i: irc / ircs
      if (length === 3) return schemeEquals(value, start, end, "irc");
      return length === 4 && schemeEquals(value, start, end, "ircs");
    case 0x78: // x: xmpp
      return length === 4 && schemeEquals(value, start, end, "xmpp");
    case 0x77: // w: webcal
      return length === 6 && schemeEquals(value, start, end, "webcal");
    default:
      return false;
  }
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
        return isSafeScheme(value, start, i);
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
const URL_UNSAFE_RE = /[^0-9A-Za-z!$&'()*+,\-./:;=?@_~#$%]/;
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
  if (!URL_UNSAFE_RE.test(url)) return url;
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
