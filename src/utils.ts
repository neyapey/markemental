/**
 * Runtime-aware utilities. Each prefers a native built-in when one is
 * available and falls back to a bundled implementation with identical
 * output otherwise.
 *
 * @remarks
 * Kept in one file while small; split when a utility outgrows it.
 */

/**
 * JavaScript runtime hosting this module.
 *
 * @public
 */
export type RuntimeKind = "bun" | "deno" | "node" | "browser" | "unknown";

interface GlobalHost {
  Bun?: unknown;
  Deno?: unknown;
  process?: { versions?: { node?: unknown } };
  window?: unknown;
  document?: unknown;
}

/**
 * Detect the JavaScript runtime hosting this module.
 *
 * @remarks
 * Checks `Bun` first, then `Deno`, then Node's `process.versions`, then
 * browser globals. Bun and Deno both expose Node-compatible globals, so
 * order matters: the native brand always wins over the compatibility
 * layer. Used by the smart utilities to prefer runtime built-ins (for
 * example `Bun.escapeHTML`) over bundled fallbacks.
 *
 * @returns The detected runtime, or `"unknown"` when none matches.
 *
 * @public
 */
export function getRuntime(): RuntimeKind {
  const host = globalThis as unknown as GlobalHost;
  if (host.Bun !== undefined) return "bun";
  if (host.Deno !== undefined) return "deno";
  if (typeof host.process?.versions?.node === "string") return "node";
  if (host.window !== undefined || host.document !== undefined) return "browser";
  return "unknown";
}

/**
 * Escape text for insertion into HTML.
 *
 * @remarks
 * Delegates to `Bun.escapeHTML` when it is available, and otherwise uses
 * a bundled fallback with identical output: exactly `&`, `<`, `>`, `"`,
 * and `'` are escaped (to `&amp;`, `&lt;`, `&gt;`, `&quot;`, and `&#x27;`),
 * so serialized output never depends on which runtime produced it.
 * Handy for custom `HTMLTarget` implementations that serialize collected
 * nodes to strings.
 *
 * @param text - Raw text to escape.
 * @returns The escaped text.
 *
 * @example
 * ```ts
 * escapeHTML(`<a href="x&y">`) // "&lt;a href=&quot;x&amp;y&quot;&gt;"
 * ```
 *
 * @public
 */
export function escapeHTML(text: string): string {
  const bun = (globalThis as unknown as { Bun?: { escapeHTML?: unknown } }).Bun;
  if (typeof bun?.escapeHTML === "function") {
    return (bun.escapeHTML as (value: string) => string)(text);
  }
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}
