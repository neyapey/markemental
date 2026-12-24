import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { createGFMStream } from "../src/index";
import { writeAll } from "./helpers";
import { chunkings, expectedTree, normalize, sameTree } from "./html-tree";
import specExamples from "./fixtures/gfm-spec.json";

interface SpecExample {
  n: number;
  section: string;
  input: string;
  expected: string;
}

const EXAMPLES = specExamples as SpecExample[];

/**
 * GFM spec examples pinned as known deviations. Raw HTML is escaped rather
 * than passed through (SPEC.md §7.7), so raw HTML blocks, inline HTML, the
 * disallowed-tag filter, and HTML separators keep escaping. The suite fails
 * if a pinned example starts matching, so this list shrinks as support lands.
 */
const HTML_PINS = new Set<number>();
for (let n = 118; n <= 160; n++) HTML_PINS.add(n);
for (const n of [
  170, 288, 289, 317, 327, 354, 484, 485, 486, 501, 504, 533, 545,
  636, 637, 638, 639, 640, 646, 648, 651, 652, 653, 654, 655, 657, 667, 668,
]) {
  HTML_PINS.add(n);
}

/**
 * Spec examples pinned for link destinations outside the GFM allowlist
 * (`http:`, `https:`, `mailto:`, `xmpp:`, schemeless paths): other autolink
 * schemes stay literal until the sanitizer supports them (SPEC.md §7.7).
 */
const SCHEME_PINS = new Set<number>([605, 607, 608, 610]);

/**
 * CommonMark autolink examples whose expected output predates the GFM
 * autolink extension: under GFM these bare schemes and emails do autolink
 * (SPEC §6.6, GFM examples 622–635 cover the extension itself). They stay
 * pinned so removing extension behavior fails, just like the deviation pins.
 */
const AUTOLINK_OVERRIDES = new Set<number>([615, 617, 620, 621]);

async function render(input: string, chunks: string[]): Promise<Element> {
  const { document } = parseHTML("<div></div>");
  const container = document.querySelector("div");
  if (container === null) throw new Error("test setup failed");
  await writeAll(createGFMStream({ container, document }), chunks);
  return container as unknown as Element;
}

describe("gfm spec conformance", () => {
  for (const example of EXAMPLES) {
    const pinKind = HTML_PINS.has(example.n)
      ? "HTML"
      : SCHEME_PINS.has(example.n)
        ? "scheme"
        : AUTOLINK_OVERRIDES.has(example.n)
          ? "autolink override"
          : null;
    if (pinKind !== null) {
      const list =
        pinKind === "HTML" ? "HTML_PINS" : pinKind === "scheme" ? "SCHEME_PINS" : "AUTOLINK_OVERRIDES";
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
