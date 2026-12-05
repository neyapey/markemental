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
