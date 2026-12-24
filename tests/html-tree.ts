import { parseHTML } from "linkedom";

/** Split a spec input into the chunkings every conformance case must match. */
export function chunkings(input: string): Array<[string, string[]]> {
  const parts = input.split("\n");
  const lines = parts
    .map((line, i) => (i < parts.length - 1 ? `${line}\n` : line))
    .filter((chunk) => chunk !== "");
  const mid = Math.floor(input.length / 2);
  return [
    ["whole input", [input]],
    ["line writes", lines],
    ["split write", [input.slice(0, mid), input.slice(mid)]],
  ];
}

function isWsOnlyText(node: Node): boolean {
  return node.nodeType === 3 && (node.textContent ?? "").trim() === "";
}

function hasElementSibling(node: Node): boolean {
  let sibling = node.previousSibling;
  while (sibling !== null && isWsOnlyText(sibling)) sibling = sibling.previousSibling;
  if (sibling !== null && sibling.nodeType === 1) return true;
  sibling = node.nextSibling;
  while (sibling !== null && isWsOnlyText(sibling)) sibling = sibling.nextSibling;
  return sibling !== null && sibling.nodeType === 1;
}

/** Drop pretty-printing whitespace between block elements. */
function stripFormatting(node: Node): void {
  for (const kid of [...node.childNodes]) {
    if (kid.nodeType === 1) stripFormatting(kid);
    else if (isWsOnlyText(kid) && hasElementSibling(kid)) node.removeChild(kid);
  }
}

const BLOCK_TAGS = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "blockquote",
  "pre",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "div",
]);

function isBlockElement(node: Node | null): boolean {
  return node !== null && node.nodeType === 1 && BLOCK_TAGS.has((node as Element).tagName.toLowerCase());
}

/**
 * Strip one edge newline where a block element borders text: the reference
 * output pretty-prints newlines between text runs and adjacent block
 * elements (`<li>bar\n<ul>`) that carry no meaning.
 */
function stripEdgeNewlines(node: Node): void {
  for (const kid of [...node.childNodes]) {
    if (kid.nodeType === 1) {
      stripEdgeNewlines(kid);
      continue;
    }
    if (kid.nodeType !== 3) continue;
    let text = kid.textContent ?? "";
    if (text.endsWith("\n") && isBlockElement(kid.nextSibling)) text = text.slice(0, -1);
    if (text.startsWith("\n") && isBlockElement(kid.previousSibling)) text = text.slice(1);
    if (text !== (kid.textContent ?? "")) {
      if (text === "") node.removeChild(kid);
      else kid.textContent = text;
    }
  }
}

/** Merge adjacent text nodes: split runs serialize identically. */
function mergeText(node: Node): void {
  let prev: Node | null = null;
  for (const kid of [...node.childNodes]) {
    if (kid.nodeType === 1) {
      mergeText(kid);
      prev = null;
    } else if (kid.nodeType === 3) {
      if (prev !== null) {
        prev.textContent = `${prev.textContent ?? ""}${kid.textContent ?? ""}`;
        node.removeChild(kid);
      } else {
        prev = kid;
      }
    } else {
      prev = null;
    }
  }
}

function attrsMap(el: Element): Map<string, string> {
  const map = new Map<string, string>();
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes.item(i);
    if (attr !== null) map.set(attr.name.toLowerCase(), attr.value);
  }
  return map;
}

/** Structural equality: tag names, attributes unordered, children in order. */
export function sameTree(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType === 3) return (a.textContent ?? "") === (b.textContent ?? "");
  if (a.nodeType !== 1) return true;
  const elA = a as Element;
  const elB = b as Element;
  if (elA.tagName.toLowerCase() !== elB.tagName.toLowerCase()) return false;
  const attrsA = attrsMap(elA);
  const attrsB = attrsMap(elB);
  if (attrsA.size !== attrsB.size) return false;
  for (const [name, value] of attrsA) {
    if (attrsB.get(name) !== value) return false;
  }
  if (a.childNodes.length !== b.childNodes.length) return false;
  for (let i = 0; i < a.childNodes.length; i++) {
    if (!sameTree(a.childNodes[i] as Node, b.childNodes[i] as Node)) return false;
  }
  return true;
}

export function normalize(root: Node): void {
  stripFormatting(root);
  mergeText(root);
  stripEdgeNewlines(root);
}

export function expectedTree(expectedHtml: string): Element {
  const expDoc = parseHTML("<div></div>");
  const exp = expDoc.document.querySelector("div");
  if (exp === null) throw new Error("test setup failed");
  exp.innerHTML = expectedHtml;
  return exp as unknown as Element;
}
