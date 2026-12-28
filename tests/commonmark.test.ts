import { describe, expect, it } from "vitest";
import { createCommonMarkStream, type CommonMarkRendererConfig } from "../src/index";
import { makeTestDom, writeAll } from "./helpers";

async function renderWith(
  markdown: string,
  config: CommonMarkRendererConfig | undefined,
): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(createCommonMarkStream({ container: target, document, config }), [markdown]);
  return html();
}

async function render(markdown: string): Promise<string> {
  return renderWith(markdown, undefined);
}

describe("commonmark blocks", () => {
  it("renders headings with levels", async () => {
    await expect(render("# One\n")).resolves.toBe("<h1>One</h1>");
    await expect(render("### Three\n")).resolves.toBe("<h3>Three</h3>");
    await expect(render("###### Six\n")).resolves.toBe("<h6>Six</h6>");
  });

  it("joins paragraph lines with soft breaks", async () => {
    await expect(render("hello\nworld\n")).resolves.toBe("<p>hello\nworld</p>");
  });

  it("turns two trailing spaces into hard breaks", async () => {
    const out = await render("hello  \nworld\n");
    expect(out).toContain("<br");
    expect(out.startsWith("<p>hello")).toBe(true);
  });

  it("renders fenced code with an optional language class", async () => {
    await expect(render("```js\nconst x = 1;\n```\n")).resolves.toBe(
      '<pre><code class="language-js">const x = 1;\n</code></pre>',
    );
    await expect(render("```\nplain\n```\n")).resolves.toBe("<pre><code>plain\n</code></pre>");
  });

  it("renders an unclosed fence at flush", async () => {
    await expect(render("```\nbody\n")).resolves.toBe("<pre><code>body\n</code></pre>");
  });

  it("renders bullet and ordered lists", async () => {
    await expect(render("- a\n- b\n")).resolves.toBe("<ul><li>a</li><li>b</li></ul>");
    await expect(render("1. one\n2. two\n")).resolves.toBe("<ol><li>one</li><li>two</li></ol>");
    await expect(render("1) one\n2) two\n")).resolves.toBe("<ol><li>one</li><li>two</li></ol>");
  });

  it("renders multi-line quotes", async () => {
    await expect(render("> quote\n> more\n")).resolves.toBe("<blockquote>\n<p>quote\nmore</p></blockquote>");
  });

  it("renders thematic breaks", async () => {
    for (const rule of ["---\n", "***\n", "___\n"]) {
      expect(await render(rule)).toContain("<hr");
    }
  });

  it("renders nothing for empty input", async () => {
    await expect(render("")).resolves.toBe("");
    await expect(render("\n\n")).resolves.toBe("");
  });
});

describe("commonmark inlines", () => {
  it("renders emphasis and strong emphasis", async () => {
    await expect(render("**bold** and *italic*\n")).resolves.toBe(
      "<p><strong>bold</strong> and <em>italic</em></p>",
    );
    await expect(render("__bold__ and _italic_\n")).resolves.toBe(
      "<p><strong>bold</strong> and <em>italic</em></p>",
    );
  });

  it("leaves underscores inside words alone", async () => {
    await expect(render("snake_case stays\n")).resolves.toBe("<p>snake_case stays</p>");
  });

  it("renders links, titled links, and images", async () => {
    await expect(render('[text](https://x.y)\n')).resolves.toBe('<p><a href="https://x.y">text</a></p>');
    const titled = await render('[text](https://x.y "title")\n');
    expect(titled).toContain('href="https://x.y"');
    const img = await render("![alt](pic.png)\n");
    expect(img).toContain("<img");
    expect(img).toContain('src="pic.png"');
    expect(img).toContain('alt="alt"');
  });

  it("renders code spans and autolinks", async () => {
    await expect(render("use `x()` here\n")).resolves.toBe("<p>use <code>x()</code> here</p>");
    await expect(render("<https://x.y>\n")).resolves.toBe('<p><a href="https://x.y">https://x.y</a></p>');
  });

  it("leaves unmatched syntax literal", async () => {
    await expect(render("a ` b ** c\n")).resolves.toBe("<p>a ` b ** c</p>");
    await expect(render("[nope](\n")).resolves.toBe("<p>[nope](</p>");
  });

  it("honors backslash escapes", async () => {
    await expect(render("\\*literal\\*\n")).resolves.toBe("<p>*literal*</p>");
  });

  it("keeps entity names matching object prototype properties literal", async () => {
    await expect(render("&constructor;\nfoo\n")).resolves.toBe("<p>&amp;constructor;\nfoo</p>");
    await expect(render("&toString;\n")).resolves.toBe("<p>&amp;toString;</p>");
  });

  it("sanitizes raw HTML by default", async () => {
    await expect(render("<script>alert(1)</script>\n")).resolves.toBe("");
    await expect(render("<span>&amp;</span>\n")).resolves.toBe("<p>&amp;</p>");
  });

  it("escapes raw HTML in escape mode while decoding entities in text", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { mode: "escape" } };
    await expect(renderWith("<script>alert(1)</script>\n", config)).resolves.toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
    );
    await expect(renderWith("<span>&amp;</span>\n", config)).resolves.toBe(
      "<p>&lt;span&gt;&amp;&lt;/span&gt;</p>",
    );
  });
});

describe("link destination allowlist", () => {
  it("links http, https, paths, queries, and fragments", async () => {
    await expect(render("[a](http://x.y)\n")).resolves.toBe('<p><a href="http://x.y">a</a></p>');
    await expect(render("[a](https://x.y)\n")).resolves.toBe('<p><a href="https://x.y">a</a></p>');
    await expect(render("[a](HTTPS://x.y)\n")).resolves.toBe('<p><a href="HTTPS://x.y">a</a></p>');
    await expect(render("[a](/abs/path)\n")).resolves.toBe('<p><a href="/abs/path">a</a></p>');
    await expect(render("[a](rel/path)\n")).resolves.toBe('<p><a href="rel/path">a</a></p>');
    await expect(render("[a](#frag)\n")).resolves.toBe('<p><a href="#frag">a</a></p>');
    await expect(render("[a](?q=1)\n")).resolves.toBe('<p><a href="?q=1">a</a></p>');
    await expect(render("![a](/pic.png)\n")).resolves.toContain('src="/pic.png"');
  });

  it("allows mailto and safe schemes, keeping escape mode GFM-only xmpp", async () => {
    await expect(render("[a](mailto:x@y.z)\n")).resolves.toBe(
      '<p><a href="mailto:x@y.z">a</a></p>',
    );
    await expect(render("<x@y.z>\n")).resolves.toBe(
      '<p><a href="mailto:x@y.z">x@y.z</a></p>',
    );
    await expect(render("[a](xmpp:x@y.z)\n")).resolves.toBe(
      '<p><a href="xmpp:x@y.z">a</a></p>',
    );
    await expect(render("<xmpp:x@y.z>\n")).resolves.toBe(
      '<p><a href="xmpp:x@y.z">xmpp:x@y.z</a></p>',
    );
    const escape: CommonMarkRendererConfig = { sanitizer: { mode: "escape" } };
    await expect(renderWith("[a](xmpp:x@y.z)\n", escape)).resolves.toBe("<p>a</p>");
    await expect(renderWith("<xmpp:x@y.z>\n", escape)).resolves.toBe(
      "<p>&lt;xmpp:x@y.z&gt;</p>",
    );
  });

  it("keeps disallowed destinations literal", async () => {
    await expect(render("[a](javascript:alert(1))\n")).resolves.toBe("<p>a</p>");
    await expect(render("[a](JAVASCRIPT:alert(1))\n")).resolves.toBe("<p>a</p>");
    await expect(render("[a](data:text/html,x)\n")).resolves.toBe("<p>a</p>");
    await expect(render("[a](foo:bar)\n")).resolves.toBe("<p>a</p>");
    await expect(render("![a](javascript:alert(1))\n")).resolves.toBe("<p>a</p>");
    await expect(render("<irc://x.y/z>\n")).resolves.toBe(
      '<p><a href="irc://x.y/z">irc://x.y/z</a></p>',
    );
    const escape: CommonMarkRendererConfig = { sanitizer: { mode: "escape" } };
    await expect(renderWith("<irc://x.y/z>\n", escape)).resolves.toBe(
      "<p>&lt;irc://x.y/z&gt;</p>",
    );
  });

  it("catches encoded schemes", async () => {
    await expect(render("[a](javascript&colon;alert(1))\n")).resolves.toBe("<p>a</p>");
    await expect(render("[a](&#106;avascript:alert(1))\n")).resolves.toBe("<p>a</p>");
    // A tab inside the scheme encodes instead of parsing as one: the
    // browser reads a relative path, never script.
    await expect(render("[a](<java\tscript:alert(1)>)\n")).resolves.toBe(
      '<p><a href="java%09script:alert(1)">a</a></p>',
    );
  });
});

describe("input tolerance", () => {
  it("handles CRLF line endings", async () => {
    await expect(render("# Hi\r\n\r\nx\r\n")).resolves.toBe("<h1>Hi</h1><p>x</p>");
  });
});


