import { describe, expect, it } from "vitest";
import { parseHTML } from "linkedom";
import { createCommonMarkStream } from "../src/index";
import { writeAll } from "./helpers";
import { chunkings, expectedTree, normalize, sameTree } from "./html-tree";
import specExamples from "./fixtures/commonmark-spec.json";

interface SpecExample {
  n: number;
  section: string;
  input: string;
  expected: string;
}

const EXAMPLES = specExamples as SpecExample[];

/**
 * Spec examples pinned as known deviations from the CommonMark 0.31.2
 * expected output under the default sanitizer: unallowed raw HTML tags or
 * attributes are stripped, disallowed tag content is dropped, comments and
 * processing instructions are unrepresentable in the element target, or the
 * control tag is not a markdown tag. The suite fails if a pinned example
 * starts matching, so this list shrinks as support lands.
 */
const PINS = new Set<number>([
  21, 31, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 163, 164, 165,
  166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184,
  185, 186, 188, 189, 190, 191, 201, 308, 309, 491, 494, 524, 536, 613, 614, 615, 616, 617, 625,
  626, 629,
]);

/**
 * Spec examples pinned for schemes outside the sanitizer allowlist
 * (`http:`, `https:`, `mailto:`, `tel`, `sms`, `ftp:`, `ftps:`, `irc:`,
 * `ircs:`, `xmpp:`, `matrix:`, `magnet:`, `webcal:`, schemeless paths):
 * other schemes stay literal under the default sanitizer (SPEC.md §7.7).
 * Shrinks the same way as PINS.
 */
const SCHEME_PINS = new Set<number>([598, 599, 601]);

async function render(input: string, chunks: string[]): Promise<Element> {
  const { document } = parseHTML("<div></div>");
  const container = document.querySelector("div");
  if (container === null) throw new Error("test setup failed");
  await writeAll(createCommonMarkStream({ container, document }), chunks);
  return container as unknown as Element;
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
