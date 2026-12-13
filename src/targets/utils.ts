/**
 * Utilities for third-party target implementers.
 *
 * @remarks
 * Helpers shared by custom `HTMLTarget` implementations, kept next to
 * the contract they serve. Renderer-side helpers will live in
 * `renderers/utils` once the first one exists.
 */

import { HTMLTarget, NodeId } from "../api/target";

/**
 * Escape text for insertion into HTML.
 *
 * @remarks
 * Handy for custom `HTMLTarget` implementations that serialize collected
 * nodes to strings. Consult the full documentation for more details.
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
  let out = "";
  let run = 0;
  const flush = (to: number): void => {
    if (run < to) out += text.slice(run, to);
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    const entity =
      ch === "&"
        ? "&amp;"
        : ch === "<"
          ? "&lt;"
          : ch === ">"
            ? "&gt;"
            : ch === '"'
              ? "&quot;"
              : ch === "'"
                ? "&#x27;"
                : null;
    if (entity === null) continue;
    flush(i);
    out += entity;
    run = i + 1;
  }
  if (run === 0) return text;
  flush(text.length);
  return out;
}

/**
 * Append several bare elements of one tag under a parent.
 *
 * @remarks
 * A pure loop over {@link HTMLTarget.appendEmpty}: handy for runs of
 * same-tag siblings whose children differ per node, such as the cells of a
 * table row. A per-target fast path can be added compatibly later; every
 * target works through the loop today.
 *
 * @param target - Destination receiving the elements.
 * @param parent - Receiving node, or `null` for the top level.
 * @param tag - Lowercase tag name for every element.
 * @param count - How many elements to append. Zero or negative appends none.
 * @param attrs - Attributes to set on every element.
 * @returns Ids addressing the new elements, in order.
 *
 * @public
 */
export function appendMany(
  target: HTMLTarget,
  parent: NodeId | null,
  tag: string,
  count: number,
  attrs: Record<string, string> = {},
): NodeId[] {
  const ids: NodeId[] = [];
  for (let i = 0; i < count; i++) ids.push(target.appendEmpty(parent, tag, attrs));
  return ids;
}
