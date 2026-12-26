/**
 * Sanitizer configuration shared by the built-in renderers.
 *
 * @remarks
 * The built-in renderers recognize raw HTML while parsing and apply the
 * configured policy as tokens are produced. `"sanitize"` is the default,
 * `"escape"` keeps raw HTML as escaped text, and `"bypass"` passes raw HTML
 * through without filtering.
 *
 * @public
 */
export type SanitizerMode = "sanitize" | "escape" | "bypass";

/**
 * Extra allowed raw-HTML tags and attributes.
 *
 * @remarks
 * Keys are tag names and values are either `true` to allow the tag with no
 * extra attributes or an array of attribute names to allow on that tag. The
 * special key `"*"` lists attributes allowed on every allowed tag (for
 * example `{ "*": ["class", "id"] }`). Tags and attributes the markdown
 * renderer produces itself are always allowed.
 *
 * @public
 */
export type SanitizerAllow = Record<string, readonly string[] | true>;

/**
 * Sanitizer options for the built-in renderers.
 *
 * @public
 */
export interface SanitizerConfig {
  /** Sanitization mode. Defaults to `"sanitize"`. */
  mode?: SanitizerMode;
  /** Additional raw-HTML tags and attributes to allow. */
  allow?: SanitizerAllow;
}
