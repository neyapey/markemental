import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { createCommonMarkStream } from "../src/index";
import { writeAll } from "./helpers";
import specExamples from "./fixtures/commonmark-spec.json";

interface SpecExample {
  n: number;
  section: string;
  input: string;
  expected: string;
}

const EXAMPLES = specExamples as SpecExample[];

/**
 * Spec examples pinned as known deviations. Every one involves raw HTML,
 * which the CommonMark renderer escapes instead of passing through
 * (SPEC.md §7.7). The suite fails if a pinned example starts matching, so
 * this list shrinks as raw HTML support lands instead of going stale.
 */
const PINS = new Set<number>();
for (let n = 148; n <= 191; n++) PINS.add(n);
for (const n of [
  21, 31, 201, 308, 309, 344, 475, 476, 477, 491, 494, 524, 536, 613, 614, 615, 616, 617, 623,
  625, 626, 627, 628, 629, 630, 631, 642, 643,
]) {
  PINS.add(n);
}

/**
 * Spec examples pinned for link destinations outside the allowlist
 * (`http:`, `https:`, schemeless paths): exotic autolink schemes and
 * `mailto:` email autolinks stay literal until the sanitizer supports
 * them (SPEC.md §7.7, TODO(sanitizer)). Shrinks the same way as PINS.
 */
const SCHEME_PINS = new Set<number>([596, 597, 598, 599, 601, 604, 605]);

function chunkings(input: string): Array<[string, string[]]> {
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

async function render(input: string, chunks: string[]): Promise<Element> {
  const { document } = parseHTML("<div></div>");
  const container = document.querySelector("div");
  if (container === null) throw new Error("test setup failed");
  await writeAll(createCommonMarkStream({ container, document }), chunks);
  return container as unknown as Element;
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
function sameTree(a: Node, b: Node): boolean {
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

function normalize(root: Node): void {
  stripFormatting(root);
  mergeText(root);
  stripEdgeNewlines(root);
}

function expectedTree(expectedHtml: string): Element {
  const expDoc = parseHTML("<div></div>");
  const exp = expDoc.document.querySelector("div");
  if (exp === null) throw new Error("test setup failed");
  exp.innerHTML = expectedHtml;
  return exp as unknown as Element;
}

describe("commonmark spec conformance", () => {
  for (const example of EXAMPLES) {
    const pinKind = PINS.has(example.n) ? "HTML" : SCHEME_PINS.has(example.n) ? "scheme" : null;
    if (pinKind !== null) {
      const list = pinKind === "HTML" ? "PINS" : "SCHEME_PINS";
      it(`pins the ${pinKind} deviation in example ${example.n} [${example.section}]`, async () => {
        const trees: Node[] = [];
        for (const [, chunks] of chunkings(example.input)) {
          trees.push(await render(example.input, chunks));
        }
        for (const tree of trees) normalize(tree);
        // Chunking-invariance holds even for deviations.
        for (const tree of trees.slice(1)) {
          expect(sameTree(trees[0] as Node, tree)).toBe(true);
        }
        const want = expectedTree(example.expected);
        normalize(want);
        expect(
          sameTree(trees[0] as Node, want),
          `example ${example.n} now matches: remove it from ${list}`,
        ).toBe(false);
      });
    } else {
      it(`matches example ${example.n} [${example.section}]`, async () => {
        const want = expectedTree(example.expected);
        normalize(want);
        for (const [name, chunks] of chunkings(example.input)) {
          const got = await render(example.input, chunks);
          normalize(got);
          expect(sameTree(got, want), `example ${example.n} diverges on ${name}`).toBe(true);
        }
      });
    }
  }
});
