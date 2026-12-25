/**
 * Dummy sanitizer for the built-in renderers.
 *
 * @remarks
 * Mirrors existing output safety: destination URLs are cleaned and checked
 * against the scheme allowlist, and raw HTML is escaped rather than passed
 * through. Plain text needs no explicit escape here because the built-ins
 * write it as target text nodes. Replace these functions when the integrated
 * sanitizer lands (SPEC.md §4.7, §7.7).
 *
 * @internal
 */

import { escapeHTML } from "../../targets/utils";
import { isAsciiAlnumCp, isAsciiLetterCp } from "./parser/text";

/**
 * Escape raw HTML instead of passing it through.
 *
 * @remarks
 * Dummy implementation of the current policy: no raw HTML is allowed, so
 * markup is escaped for literal display. Replace with tag and attribute
 * filtering when the integrated sanitizer lands (SPEC.md §4.7, §7.7).
 *
 * @param raw - Raw HTML text.
 * @returns The escaped text.
 */
export function escapeRawHtml(raw: string): string {
  return escapeHTML(raw);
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

/**
 * Clean a destination and check it against the scheme allowlist.
 *
 * @param url - Decoded destination text.
 * @param gfm - Whether GFM-only schemes are enabled.
 * @returns The cleaned destination when allowed, or `null` when it must stay
 * literal.
 */
export function sanitizeUrl(url: string, gfm = false): string | null {
  const cleaned = cleanUrl(url);
  return isAllowedUrl(cleaned, gfm) ? cleaned : null;
}
