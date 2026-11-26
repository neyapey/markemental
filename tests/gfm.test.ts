import { describe, expect, it } from "vitest";
import {
  createCommonMarkStream,
  createGFMStream,
  type BlockNode,
  type InlineNode,
} from "../src/index";
import { makeTestDom, writeAll } from "./helpers";

async function renderGfm(markdown: string): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(createGFMStream(target, document, {}), [markdown]);
  return html();
}

function inlineText(inlines: InlineNode[]): string {
  return inlines.map((node) => (node.kind === "text" ? node.text : "")).join("");
}

describe("gfm tables", () => {
  it("renders header, delimiter, and body rows", async () => {
    const out = await renderGfm("| a | b |\n|---|---|\n| 1 | 2 |\n");
    expect(out).toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead>" +
        "<tbody><tr><td>1</td><td>2</td></tr></tbody></table>",
    );
  });

  it("applies column alignment from the delimiter row", async () => {
    const out = await renderGfm("| l | c | r |\n|:--|:--:|--:|\n| 1 | 2 | 3 |\n");
    expect(out).toContain('<th align="left">l</th>');
    expect(out).toContain('<th align="center">c</th>');
    expect(out).toContain('<th align="right">r</th>');
    expect(out).toContain('<td align="center">2</td>');
  });

  it("pads ragged rows with empty cells", async () => {
    const out = await renderGfm("| a | b |\n|---|---|\n| 1 |\n");
    expect(out).toContain("<td>1</td><td></td>");
  });

  it("keeps extra cells on rows wider than the header", async () => {
    const out = await renderGfm("| a |\n|---|\n| 1 | 2 |\n");
    expect(out).toContain("<tr><td>1</td><td>2</td></tr>");
  });

  it("parses inlines inside cells", async () => {
    const out = await renderGfm("| **h** |\n|---|\n| `c` |\n");
    expect(out).toContain("<th><strong>h</strong></th>");
    expect(out).toContain("<td><code>c</code></td>");
  });
});

describe("gfm strikethrough", () => {
  it("renders deleted text", async () => {
    await expect(renderGfm("~~struck~~\n")).resolves.toBe("<p><del>struck</del></p>");
  });

  it("stays literal under CommonMark", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createCommonMarkStream(target, document, {}), ["~~struck~~\n"]);
    expect(html()).toBe("<p>~~struck~~</p>");
  });
});

describe("gfm graceful degradation", () => {
  it("renders table syntax as a literal paragraph under CommonMark", async () => {
    const { document, target, html } = makeTestDom();
    await writeAll(createCommonMarkStream(target, document, {}), ["| a | b |\n|---|---|\n| 1 | 2 |\n"]);
    expect(html()).toBe("<p>| a | b | |---|---| | 1 | 2 |</p>");
  });

  it("keeps CommonMark blocks working under GFM", async () => {
    await expect(renderGfm("# Hi\n\n- a\n- b\n")).resolves.toBe(
      "<h1>Hi</h1><ul><li>a</li><li>b</li></ul>",
    );
  });
});

describe("gfm sanitizer", () => {
  it("passes every committed node through the sanitizer", async () => {
    const { document, target, html } = makeTestDom();
    const seen: string[] = [];
    await writeAll(
      createGFMStream(target, document, {}, {
        sanitizer: (node) => {
          seen.push(node.kind);
          return node;
        },
      }),
      ["# a\n\nb\n"],
    );
    expect(seen).toEqual(["heading", "paragraph"]);
    expect(html()).toBe("<h1>a</h1><p>b</p>");
  });

  it("appends the node returned by the sanitizer", async () => {
    const { document, target, html } = makeTestDom();
    const redacted: BlockNode = {
      kind: "paragraph",
      inlines: [{ kind: "text", text: "[redacted]" }],
    };
    await writeAll(
      createGFMStream(target, document, {}, { sanitizer: () => redacted }),
      ["# a\n\nb\n"],
    );
    expect(html()).toBe("<p>[redacted]</p><p>[redacted]</p>");
  });

  it("sanitizes GFM tables piece by piece", async () => {
    const { document, target, html } = makeTestDom();
    const seen: string[] = [];
    await writeAll(
      createGFMStream(target, document, {}, {
        sanitizer: (node) => {
          if (node.kind === "table") {
            seen.push(`table:${node.head.map((cell) => inlineText(cell.inlines)).join(",")}`);
          } else if (node.kind === "tableRow") {
            seen.push(`row:${node.cells.map((cell) => inlineText(cell.inlines)).join(",")}`);
          } else {
            seen.push(node.kind);
          }
          return node;
        },
      }),
      ["| a |\n|---|\n| 1 |\n"],
    );
    expect(seen).toEqual(["table:a", "row:1"]);
    expect(html()).toContain("<table>");
  });
});
