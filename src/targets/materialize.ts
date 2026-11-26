import { DOMDocumentLike, DOMNodeLike } from "../core/contracts/dom-like";
import { BlockNode, ChildNode, InlineNode, TableCell } from "../core/models/nodes";

/**
 * Build a DOM node for a top-level block. Containers come back empty:
 * children attach afterwards through the target.
 *
 * @param doc - Document used to create nodes.
 * @param block - Block to materialize.
 * @returns The new node, detached.
 *
 * @internal
 */
export function materializeBlock(doc: DOMDocumentLike, block: BlockNode): DOMNodeLike {
  switch (block.kind) {
    case "paragraph": {
      const paragraph = doc.createElement("p");
      materializeInlines(doc, paragraph, block.inlines);
      return paragraph;
    }
    case "heading": {
      const heading = doc.createElement(`h${block.level}`);
      materializeInlines(doc, heading, block.inlines);
      return heading;
    }
    case "codeBlock": {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      if (block.language !== undefined) code.setAttribute?.("class", `language-${block.language}`);
      code.appendChild(doc.createTextNode(block.text));
      pre.appendChild(code);
      return pre;
    }
    case "quote": {
      const quote = doc.createElement("blockquote");
      const body = doc.createElement("p");
      materializeInlines(doc, body, block.inlines);
      quote.appendChild(body);
      return quote;
    }
    case "thematicBreak":
      return doc.createElement("hr");
    case "list":
      return doc.createElement(block.ordered ? "ol" : "ul");
    case "table": {
      const table = doc.createElement("table");
      const head = doc.createElement("thead");
      const headRow = doc.createElement("tr");
      for (const cell of block.head) headRow.appendChild(materializeCell(doc, cell, "th"));
      head.appendChild(headRow);
      table.appendChild(head);
      table.appendChild(doc.createElement("tbody"));
      return table;
    }
  }
}

/**
 * Build a DOM node for a child of a container block.
 *
 * @param doc - Document used to create nodes.
 * @param child - Child to materialize.
 * @returns The new node, detached.
 *
 * @internal
 */
export function materializeChild(doc: DOMDocumentLike, child: ChildNode): DOMNodeLike {
  switch (child.kind) {
    case "listItem": {
      const item = doc.createElement("li");
      materializeInlines(doc, item, child.inlines);
      return item;
    }
    case "list":
      return doc.createElement(child.ordered ? "ol" : "ul");
    case "tableRow": {
      const row = doc.createElement("tr");
      for (const cell of child.cells) row.appendChild(materializeCell(doc, cell, "td"));
      return row;
    }
  }
}

/**
 * Append inline nodes to a parent element.
 *
 * @param doc - Document used to create nodes.
 * @param parent - Element receiving the inlines.
 * @param inlines - Inline nodes in document order.
 *
 * @internal
 */
export function materializeInlines(
  doc: DOMDocumentLike,
  parent: DOMNodeLike,
  inlines: InlineNode[],
): void {
  for (const inline of inlines) {
    switch (inline.kind) {
      case "text":
        parent.appendChild(doc.createTextNode(inline.text));
        break;
      case "strong":
      case "em":
      case "strikethrough": {
        const el = doc.createElement(
          inline.kind === "strong" ? "strong" : inline.kind === "em" ? "em" : "del",
        );
        materializeInlines(doc, el, inline.children);
        parent.appendChild(el);
        break;
      }
      case "code": {
        const code = doc.createElement("code");
        code.appendChild(doc.createTextNode(inline.text));
        parent.appendChild(code);
        break;
      }
      case "link": {
        const anchor = doc.createElement("a");
        anchor.setAttribute?.("href", inline.href);
        materializeInlines(doc, anchor, inline.children);
        parent.appendChild(anchor);
        break;
      }
      case "image": {
        const img = doc.createElement("img");
        img.setAttribute?.("src", inline.src);
        img.setAttribute?.("alt", inline.alt);
        parent.appendChild(img);
        break;
      }
      case "break":
        parent.appendChild(doc.createElement("br"));
        break;
    }
  }
}

/**
 * The element children attach to inside a committed block: table rows
 * stream into the tbody (the table's second child, after the thead), while
 * every other container receives children directly.
 *
 * @param node - Committed container node.
 * @param block - Block it was materialized from.
 * @returns The element receiving children.
 *
 * @internal
 */
export function childAttachPoint(node: DOMNodeLike, block: BlockNode): DOMNodeLike {
  if (block.kind !== "table") return node;
  return node.childNodes[1] as DOMNodeLike;
}

function materializeCell(doc: DOMDocumentLike, cell: TableCell, tag: "th" | "td"): DOMNodeLike {
  const el = doc.createElement(tag);
  if (cell.align !== null) el.setAttribute?.("align", cell.align);
  materializeInlines(doc, el, cell.inlines);
  return el;
}
