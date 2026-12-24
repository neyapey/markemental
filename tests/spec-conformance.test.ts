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
 * (`http:`, `https:`, `mailto:`, `xmpp:`, schemeless paths): exotic autolink
 * schemes stay literal until the sanitizer supports them (SPEC.md §7.7).
 * Shrinks the same way as PINS.
 */
const SCHEME_PINS = new Set<number>([596, 598, 599, 601]);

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
