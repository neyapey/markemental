import { HTMLTarget, NodeId } from "../api/target";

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
