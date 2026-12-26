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
 * GFM 0.29 spec examples pinned as known deviations from expected output
 * under the default sanitizer: unallowed raw HTML tags or attributes are
 * stripped, disallowed tag content is dropped, comments and processing
 * instructions are unrepresentable in the element target, or GFM's
 * disallowed-tag filter differs. The suite fails if a pinned example starts
 * matching, so this list shrinks as support lands.
 */
const HTML_PINS = new Set<number>([
  118, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 131, 133, 134, 135, 139, 140, 141, 142,
  143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 157, 158, 170, 288, 289, 317,
  327, 501, 504, 533, 545, 636, 637, 638, 639, 640, 648, 653, 657,
]);

/**
 * Spec examples pinned for schemes outside the sanitizer allowlist: other
 * autolink schemes stay literal under the default sanitizer (SPEC.md §7.7).
 */
const SCHEME_PINS = new Set<number>([607, 608, 610]);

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
