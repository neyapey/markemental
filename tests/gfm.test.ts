import { describe, expect, it } from "vitest";
import { createCommonMarkStream, createGFMStream } from "../src/index";
import { makeTestDom, writeAll } from "./helpers";

async function renderGfm(markdown: string): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(createGFMStream({ container: target, document }), [markdown]);
  return html();
}

async function renderCommonMark(markdown: string): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(createCommonMarkStream({ container: target, document }), [markdown]);
  return html();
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

  it("ignores extra cells on rows wider than the header", async () => {
    const out = await renderGfm("| a |\n|---|\n| 1 | 2 |\n");
    expect(out).toBe(
      "<table><thead><tr><th>a</th></tr></thead>" +
        "<tbody><tr><td>1</td></tr></tbody></table>",
    );
  });

  it("omits tbody when a table has no body rows", async () => {
    await expect(renderGfm("| a | b |\n|---|---|\n")).resolves.toBe(
      "<table><thead><tr><th>a</th><th>b</th></tr></thead></table>",
    );
  });

  it("rejects mismatched header and delimiter widths", async () => {
    await expect(renderGfm("| a | b |\n|---|\n| 1 |\n")).resolves.toBe(
      "<p>| a | b |\n|---|\n| 1 |</p>",
    );
  });

  it("keeps escaped pipes inside cells, including code and strong spans", async () => {
    const out = await renderGfm("| f\\|oo |\n| --- |\n| b `\\|` az |\n| b **\\|** im |\n");
    expect(out).toBe(
      "<table><thead><tr><th>f|oo</th></tr></thead><tbody>" +
        "<tr><td>b <code>|</code> az</td></tr>" +
        "<tr><td>b <strong>|</strong> im</td></tr></tbody></table>",
    );
  });

  it("renders tables inside block quotes", async () => {
    const out = await renderGfm("> | a |\n> |---|\n> | 1 |\n");
    expect(out).toBe(
      "<blockquote>\n<table><thead><tr><th>a</th></tr></thead>" +
        "<tbody><tr><td>1</td></tr></tbody></table></blockquote>",
    );
  });

  it("renders tables inside list items", async () => {
    const out = await renderGfm("- | a |\n  |---|\n  | 1 |\n");
    expect(out).toBe(
      "<ul><li><table><thead><tr><th>a</th></tr></thead>" +
        "<tbody><tr><td>1</td></tr></tbody></table></li></ul>",
    );
  });

  it("streams plain continuation lines as rows and closes at a blank line", async () => {
    const out = await renderGfm("| a |\n|---|\n| 1 |\nbar\n\nbaz\n");
    expect(out).toBe(
      "<table><thead><tr><th>a</th></tr></thead><tbody>" +
        "<tr><td>1</td></tr><tr><td>bar</td></tr></tbody></table><p>baz</p>",
    );
  });

  it("joins a delimiter-less pipe line into an open paragraph", async () => {
    await expect(renderGfm("foo\n| a |\nbar\n")).resolves.toBe("<p>foo\n| a |\nbar</p>");
  });

  it("splits an open paragraph before a table header when a delimiter follows", async () => {
    const out = await renderGfm("foo\n| a |\n|---|\n| 1 |\n");
    expect(out).toBe(
      "<p>foo</p><table><thead><tr><th>a</th></tr></thead>" +
        "<tbody><tr><td>1</td></tr></tbody></table>",
    );
  });

  it("renders table syntax as a literal paragraph under CommonMark", async () => {
    await expect(renderCommonMark("| a | b |\n|---|---|\n| 1 | 2 |\n")).resolves.toBe(
      "<p>| a | b |\n|---|---|\n| 1 | 2 |</p>",
    );
  });
});

describe("gfm task list items", () => {
  it("replaces task markers with disabled checkboxes", async () => {
    await expect(renderGfm("- [ ] foo\n- [x] bar\n")).resolves.toBe(
      "<ul><li><input type=\"checkbox\" disabled> foo</li>" +
        "<li><input type=\"checkbox\" disabled checked> bar</li></ul>",
    );
  });

  it("supports nested task lists and uppercase X", async () => {
    await expect(renderGfm("- [X] foo\n  - [ ] bar\n  - [x] baz\n- [ ] bim\n")).resolves.toBe(
      "<ul><li><input type=\"checkbox\" disabled checked> foo<ul>" +
        "<li><input type=\"checkbox\" disabled> bar</li>" +
        "<li><input type=\"checkbox\" disabled checked> baz</li></ul></li>" +
        "<li><input type=\"checkbox\" disabled> bim</li></ul>",
    );
  });

  it("keeps the checkbox inside the paragraph of a loose item", async () => {
    await expect(renderGfm("- [ ] a\n\n- b\n")).resolves.toBe(
      "<ul><li><p><input type=\"checkbox\" disabled> a</p></li><li><p>b</p></li></ul>",
    );
  });

  it("requires whitespace after the marker and only recognizes the first block", async () => {
    await expect(renderGfm("- [x]not a task\n")).resolves.toBe("<ul><li>[x]not a task</li></ul>");
    await expect(renderGfm("- a\n\n  [ ] b\n")).resolves.toBe(
      "<ul><li><p>a</p><p>[ ] b</p></li></ul>",
    );
    await expect(renderGfm("a [ ] b\n")).resolves.toBe("<p>a [ ] b</p>");
    await expect(renderGfm("- [ ] foo\n  ---\n")).resolves.toBe(
      "<ul><li><h2>[ ] foo</h2></li></ul>",
    );
  });

  it("re-resolves forward references while keeping the checkbox", async () => {
    await expect(renderGfm("- [ ] [foo]\n\n[foo]: /url\n")).resolves.toBe(
      "<ul><li><input type=\"checkbox\" disabled> <a href=\"/url\">foo</a></li></ul>",
    );
  });

  it("stays literal under CommonMark", async () => {
    await expect(renderCommonMark("- [x] a\n")).resolves.toBe("<ul><li>[x] a</li></ul>");
  });
});

describe("gfm strikethrough", () => {
  it("renders double tilde deleted text", async () => {
    await expect(renderGfm("~~struck~~\n")).resolves.toBe("<p><del>struck</del></p>");
  });

  it("renders single tilde deleted text", async () => {
    await expect(renderGfm("This ~~~not~~~ and ~there~.\n")).resolves.toBe(
      "<p>This ~~~not~~~ and <del>there</del>.</p>",
    );
  });

  it("matches the extension example", async () => {
    await expect(renderGfm("~~Hi~~ Hello, ~there~ world!\n")).resolves.toBe(
      "<p><del>Hi</del> Hello, <del>there</del> world!</p>",
    );
  });

  it("stays literal under CommonMark", async () => {
    await expect(renderCommonMark("~~struck~~ and ~there~\n")).resolves.toBe(
      "<p>~~struck~~ and ~there~</p>",
    );
  });
});

describe("gfm extended autolinks", () => {
  it("autolinks www domains without angle brackets", async () => {
    await expect(renderGfm("Visit www.commonmark.org/help for more.\n")).resolves.toBe(
      "<p>Visit <a href=\"http://www.commonmark.org/help\">www.commonmark.org/help</a> for more.</p>",
    );
  });

  it("autolinks http and https URLs", async () => {
    await expect(renderGfm("http://commonmark.org\n\nhttps://example.com/a\n")).resolves.toBe(
      "<p><a href=\"http://commonmark.org\">http://commonmark.org</a></p>" +
        "<p><a href=\"https://example.com/a\">https://example.com/a</a></p>",
    );
  });

  it("trims trailing punctuation, unbalanced parens, and entity-like suffixes", async () => {
    await expect(renderGfm("Visit www.commonmark.org.\n")).resolves.toBe(
      "<p>Visit <a href=\"http://www.commonmark.org\">www.commonmark.org</a>.</p>",
    );
    await expect(
      renderGfm("(www.google.com/search?q=Markup+(business)))\n"),
    ).resolves.toBe(
      "<p>(<a href=\"http://www.google.com/search?q=Markup+(business)\">" +
        "www.google.com/search?q=Markup+(business)</a>))</p>",
    );
    await expect(renderGfm("www.google.com/search?q=commonmark&hl;\n")).resolves.toBe(
      "<p><a href=\"http://www.google.com/search?q=commonmark\">" +
        "www.google.com/search?q=commonmark</a>&amp;hl;</p>",
    );
  });

  it("autolinks bare email addresses", async () => {
    await expect(renderGfm("foo@bar.baz\n")).resolves.toBe(
      "<p><a href=\"mailto:foo@bar.baz\">foo@bar.baz</a></p>",
    );
    await expect(
      renderGfm("hello@mail+xyz.example isn't valid, but hello+xyz@mail.example is.\n"),
    ).resolves.toBe(
      "<p>hello@mail+xyz.example isn't valid, but " +
        "<a href=\"mailto:hello+xyz@mail.example\">hello+xyz@mail.example</a> is.</p>",
    );
  });

  it("autolinks mailto: and xmpp: protocols with their path rules", async () => {
    await expect(renderGfm("mailto:a.b-c_d@a.b/\n")).resolves.toBe(
      "<p><a href=\"mailto:a.b-c_d@a.b\">mailto:a.b-c_d@a.b</a>/</p>",
    );
    await expect(renderGfm("xmpp:foo@bar.baz/txt@bin/bin\n")).resolves.toBe(
      "<p><a href=\"xmpp:foo@bar.baz/txt@bin\">xmpp:foo@bar.baz/txt@bin</a>/bin</p>",
    );
  });

  it("requires a boundary and respects code spans and CommonMark", async () => {
    await expect(renderGfm("awww.commonmark.org\n")).resolves.toBe(
      "<p>awww.commonmark.org</p>",
    );
    await expect(renderGfm("`www.commonmark.org`\n")).resolves.toBe(
      "<p><code>www.commonmark.org</code></p>",
    );
    await expect(renderCommonMark("www.commonmark.org http://x.y a@b.co\n")).resolves.toBe(
      "<p>www.commonmark.org http://x.y a@b.co</p>",
    );
  });

  it("keeps emphasis and existing links working around autolinks", async () => {
    await expect(renderGfm("*www.example.com*\n")).resolves.toBe(
      "<p><em><a href=\"http://www.example.com\">www.example.com</a></em></p>",
    );
    await expect(renderGfm("[www.example.com](https://x.y)\n")).resolves.toBe(
      "<p><a href=\"https://x.y\">www.example.com</a></p>",
    );
  });

  it("allows mailto: and xmpp: destinations and angle autolinks", async () => {
    await expect(renderGfm("[m](mailto:a@b.co) [x](xmpp:a@b.co)\n")).resolves.toBe(
      "<p><a href=\"mailto:a@b.co\">m</a> <a href=\"xmpp:a@b.co\">x</a></p>",
    );
    await expect(renderGfm("<MAILTO:FOO@BAR.BAZ>\n")).resolves.toBe(
      "<p><a href=\"MAILTO:FOO@BAR.BAZ\">MAILTO:FOO@BAR.BAZ</a></p>",
    );
    await expect(renderGfm("<irc://foo.bar:2233/baz>\n")).resolves.toBe(
      "<p><a href=\"irc://foo.bar:2233/baz\">irc://foo.bar:2233/baz</a></p>",
    );
    await expect(renderGfm("[x](irc://foo.bar)\n")).resolves.toBe(
      "<p><a href=\"irc://foo.bar\">x</a></p>",
    );
  });
});

describe("gfm graceful degradation", () => {
  it("keeps CommonMark blocks working under GFM", async () => {
    await expect(renderGfm("# Hi\n\n- a\n- b\n")).resolves.toBe(
      "<h1>Hi</h1><ul><li>a</li><li>b</li></ul>",
    );
  });
});
