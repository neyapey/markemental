import { describe, expect, it } from "vitest";
import {
  CommonMarkRenderer,
  createCommonMarkStream,
  createDOMTarget,
  createGFMStream,
  type CommonMarkRendererConfig,
  type GFMRendererConfig,
  type SanitizerAllow,
} from "../src/index";
import { makeTestDom, writeAll } from "./helpers";
import { chunkings } from "./html-tree";

async function renderCommonMark(
  markdown: string,
  config?: CommonMarkRendererConfig,
  chunks?: string[],
): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(
    createCommonMarkStream({ container: target, document, config }),
    chunks ?? [markdown],
  );
  return html();
}

async function renderGfm(
  markdown: string,
  config?: GFMRendererConfig,
  chunks?: string[],
): Promise<string> {
  const { document, target, html } = makeTestDom();
  await writeAll(createGFMStream({ container: target, document, config }), chunks ?? [markdown]);
  return html();
}

describe("default sanitize mode", () => {
  it("keeps markdown-rendered tags and strips opt-in tags while keeping text", async () => {
    await expect(renderCommonMark("<p>hi</p>\n")).resolves.toBe("<p>hi</p>");
    await expect(renderCommonMark("<span>hi</span>\n")).resolves.toBe("<p>hi</p>");
    await expect(renderCommonMark("<div>hi</div>\n")).resolves.toBe("hi");
    await expect(renderCommonMark("a <b>bold</b> c\n")).resolves.toBe("<p>a bold c</p>");
  });

  it("keeps allowed attributes on markdown tags and drops the rest", async () => {
    await expect(
      renderCommonMark('<a href="https://x.y" title="t" onclick="evil()">x</a>\n'),
    ).resolves.toBe('<p><a title="t" href="https://x.y">x</a></p>');
    await expect(renderCommonMark('<img src="/a.png" alt="a" onerror="evil()">\n')).resolves.toBe(
      '<img alt="a" src="/a.png">',
    );
  });

  it("drops dangerous URL schemes including entity and control obfuscation", async () => {
    const blocked = [
      '<a href="javascript:alert(1)">x</a>\n',
      '<a href="JAVASCRIPT:alert(1)">x</a>\n',
      '<a href="javascript&colon;alert(1)">x</a>\n',
      '<a href="&#106;avascript:alert(1)">x</a>\n',
      '<a href="java\tscript:alert(1)">x</a>\n',
      '<a href=" data:text/html,x">x</a>\n',
      '<img src="javascript:alert(1)">\n',
    ];
    for (const input of blocked) {
      const out = await renderCommonMark(input);
      expect(out, input).not.toContain("javascript");
      expect(out, input).not.toContain("data:");
    }
    await expect(renderCommonMark('<a href="irc://x.y/z">x</a>\n')).resolves.toBe(
      '<p><a href="irc://x.y/z">x</a></p>',
    );
  });

  it("drops raw-text script and style content instead of showing it", async () => {
    await expect(renderCommonMark("<script>alert(1)</script>\n")).resolves.toBe("");
    await expect(renderCommonMark("<style>p{color:red}</style>\n")).resolves.toBe("");
    await expect(renderCommonMark("a <script>alert(1)</script> b\n")).resolves.toBe(
      "<p>a  b</p>",
    );
  });

  it("drops comments, processing instructions, declarations, and CDATA", async () => {
    await expect(renderCommonMark("a <!-- comment --> b\n")).resolves.toBe("<p>a  b</p>");
    await expect(renderCommonMark("a <?php echo 1; ?> b\n")).resolves.toBe("<p>a  b</p>");
    await expect(renderCommonMark("a <!DOCTYPE html> b\n")).resolves.toBe("<p>a  b</p>");
    await expect(renderCommonMark("a <![CDATA[x]]> b\n")).resolves.toBe("<p>a  b</p>");
  });

  it("decodes entities in HTML text and attributes", async () => {
    await expect(renderCommonMark('a <a href="&ouml;">&amp;</a> b\n')).resolves.toBe(
      '<p>a <a href="ö">&amp;</a> b</p>',
    );
  });

  it("does not recognize invalid tag shapes as HTML", async () => {
    await expect(renderCommonMark("<33> <__>\n")).resolves.toBe(
      "<p>&lt;33&gt; &lt;__&gt;</p>",
    );
    await expect(renderCommonMark('<a h*#ref="hi">\n')).resolves.toBe(
      '<p>&lt;a h*#ref="hi"&gt;</p>',
    );
  });

  it("normalizes tag and attribute case and keeps the first duplicate attribute", async () => {
    await expect(
      renderCommonMark(
        '<A HREF="https://x.y" HREF="https://z.w" TITLE="first" TITLE="second">x</A>\n',
      ),
    ).resolves.toBe('<p><a title="first" href="https://x.y">x</a></p>');
    await expect(renderCommonMark('<IMG SRC="/a.png" ALT="a">\n')).resolves.toBe(
      '<img alt="a" src="/a.png">',
    );
    await expect(renderCommonMark("<SCRIPT>alert(1)</SCRIPT>\n")).resolves.toBe("");
  });

  it("classifies HTML blocks correctly when a quoted attribute contains >", async () => {
    await expect(renderCommonMark('<a title="x > y">\n')).resolves.toBe(
      '<a title="x > y"></a>',
    );
    await expect(renderCommonMark('<a title="x > y">tail</a>\n')).resolves.toBe(
      '<p><a title="x > y">tail</a></p>',
    );
  });
});

describe("allow configuration", () => {
  it("opts in tags with explicit attribute whitelists", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: { allow: { div: ["class"], span: true } },
    };
    await expect(
      renderCommonMark('<div class="x" id="y"><span class="a">t</span></div>\n', config),
    ).resolves.toBe('<div class="x"><span>t</span></div>');
  });

  it("extends attributes on markdown tags without removing the defaults", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { allow: { a: ["target"] } } };
    await expect(
      renderCommonMark('<a href="https://x.y" target="_blank" rel="x">x</a>\n', config),
    ).resolves.toBe('<p><a target="_blank" href="https://x.y">x</a></p>');
  });

  it("allows wildcard attributes on every allowed tag", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: { allow: { "*": ["class", "id", "href"], div: ["data-x"] } },
    };
    await expect(
      renderCommonMark(
        '<div class="a" id="b" data-x="c" title="t" href="https://x.y">x</div>\n',
        config,
      ),
    ).resolves.toBe('<div href="https://x.y" data-x="c" id="b" class="a">x</div>');
    await expect(
      renderCommonMark('<a href="https://x.y" class="c" rel="r">x</a>\n', config),
    ).resolves.toBe('<p><a class="c" href="https://x.y">x</a></p>');
    // Wildcard attributes do not make a disallowed tag allowed.
    await expect(renderCommonMark('<span class="c">x</span>\n', config)).resolves.toBe(
      "<p>x</p>",
    );
    // URL-bearing wildcard attributes still pass scheme checks.
    await expect(
      renderCommonMark('<div href="javascript:alert(1)">x</div>\n', config),
    ).resolves.toBe("<div>x</div>");
  });

  it("never allows dangerous raw-text tags through allow", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: {
        allow: {
          script: true,
          style: true,
          iframe: ["src"],
          textarea: true,
        },
      },
    };
    await expect(renderCommonMark("<script>alert(1)</script>\n", config)).resolves.toBe("");
    await expect(renderCommonMark("<style>p{color:red}</style>\n", config)).resolves.toBe("");
    await expect(renderCommonMark('<iframe src="https://x.y">fallback</iframe>\n', config)).resolves.toBe(
      "",
    );
    await expect(renderCommonMark("<textarea>hi</textarea>\n", config)).resolves.toBe("");
  });

  it("never allows unsafe attributes through allow", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: {
        allow: {
          "*": ["onclick", "style", "srcdoc", "class"],
          a: ["onmouseover", "style", "srcdoc"],
          div: ["onclick", "style", "id"],
        },
      },
    };
    const anchor = await renderCommonMark(
      '<a href="https://x.y" onclick="x" style="color:red" srcdoc="<script>x</script>" class="c">x</a>\n',
      config,
    );
    expect(anchor).toContain('class="c"');
    expect(anchor).toContain('href="https://x.y"');
    expect(anchor).not.toContain("onclick");
    expect(anchor).not.toContain("style");
    expect(anchor).not.toContain("srcdoc");
    const div = await renderCommonMark(
      '<div id="d" class="c" onclick="x" style="color:red">x</div>\n',
      config,
    );
    expect(div).toContain('id="d"');
    expect(div).toContain('class="c"');
    expect(div).not.toContain("onclick");
    expect(div).not.toContain("style");
  });

  it("allows dangerous entries when allowUnsafeHtml is true", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: {
        allowUnsafeHtml: true,
        allow: {
          script: true,
          style: true,
          iframe: ["srcdoc"],
          "*": ["onclick"],
          div: ["style"],
        },
      },
    };
    await expect(renderCommonMark("<script>alert(1)</script>\n", config)).resolves.toBe(
      "<script>alert(1)</script>",
    );
    await expect(renderCommonMark("<style>p{color:red}</style>\n", config)).resolves.toBe(
      "<style>p{color:red}</style>",
    );
    const iframe = await renderCommonMark(
      '<iframe srcdoc="<script>alert(1)</script>"></iframe>\n',
      config,
    );
    expect(iframe).toContain("srcdoc=");
    const div = await renderCommonMark(
      '<div onclick="x" style="color:red" id="ignored">t</div>\n',
      config,
    );
    expect(div).toContain('onclick="x"');
    expect(div).toContain('style="color:red"');
    expect(div).not.toContain("id=");
    // Dangerous unlocks only explicitly listed entries, not arbitrary tags.
    await expect(renderCommonMark('<span onclick="x">t</span>\n', config)).resolves.toBe(
      "<p>t</p>",
    );
  });

  it("handles allow entries named like object prototype properties", async () => {
    const allow: SanitizerAllow = {};
    allow["constructor"] = ["class"];
    allow["toString"] = true;
    const config: CommonMarkRendererConfig = { sanitizer: { allow } };
    await expect(renderCommonMark('<constructor class="x">a</constructor>\n', config)).resolves.toBe(
      '<p><constructor class="x">a</constructor></p>',
    );
    await expect(renderCommonMark("<toString>b</toString>\n", config)).resolves.toBe(
      "<p><tostring>b</tostring></p>",
    );
  });

  it("checks additional URL attributes and list entries", async () => {
    const config: CommonMarkRendererConfig = {
      sanitizer: { allow: { object: ["data"], a: ["ping"], img: ["imagesrcset"] } },
    };
    const objectBlocked = await renderCommonMark(
      '<object data="javascript:alert(1)">x</object>\n',
      config,
    );
    expect(objectBlocked).toBe("<p><object>x</object></p>");
    const objectAllowed = await renderCommonMark(
      '<object data="https://x.y/z">x</object>\n',
      config,
    );
    expect(objectAllowed).toContain('data="https://x.y/z"');
    const ping = await renderCommonMark(
      '<a href="https://x.y" ping="https://a.b javascript:alert(1)">x</a>\n',
      config,
    );
    expect(ping).not.toContain("javascript");
    const srcset = await renderCommonMark(
      '<img src="/a.png" imagesrcset="https://x.y/a 1x, javascript:alert(1) 2x">\n',
      config,
    );
    expect(srcset).not.toContain("javascript");
  });

  it("cannot remove tags the markdown renderer itself emits", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { allow: {} } };
    await expect(renderCommonMark("# Heading\n\n- item\n\n**bold**\n", config)).resolves.toBe(
      "<h1>Heading</h1><ul><li>item</li></ul><p><strong>bold</strong></p>",
    );
  });
});

describe("HTML blocks", () => {
  it("handles the seven HTML block types", async () => {
    await expect(renderCommonMark("<pre>\n**raw**\n</pre>\n")).resolves.toBe(
      "<pre>\n**raw**\n</pre>",
    );
    await expect(renderCommonMark("<!--\ncomment\n-->\n")).resolves.toBe("");
    await expect(renderCommonMark("<?php\n?>\n")).resolves.toBe("");
    await expect(renderCommonMark("<!DOCTYPE html>\n")).resolves.toBe("");
    await expect(renderCommonMark("<![CDATA[x]]>\n")).resolves.toBe("");
    const config: CommonMarkRendererConfig = { sanitizer: { allow: { div: true } } };
    await expect(renderCommonMark("<div>\nraw\n</div>\n", config)).resolves.toBe(
      "<div>\nraw\n</div>",
    );
  });

  it("keeps opted-in block elements open across markdown blocks", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { allow: { div: true } } };
    await expect(renderCommonMark("<div>\n\n*em*\n\n</div>\n", config)).resolves.toBe(
      "<div><p><em>em</em></p></div>",
    );
  });

  it("holds an open HTML block until its end condition or flush", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const renderer = new CommonMarkRenderer(domTarget, {
      sanitizer: { allow: { div: true } },
    });
    renderer.writeLine("intro");
    renderer.writeLine("");
    expect(html()).toBe("<p>intro</p>");
    renderer.writeLine("<div>");
    expect(html()).toBe("<p>intro</p>");
    renderer.writeLine("hello");
    expect(html()).toBe("<p>intro</p>");
    renderer.writeLine("");
    expect(html()).toBe("<p>intro</p><div>\nhello</div>");
    await renderer.flush();
  });
});

describe("modes", () => {
  it("escape mode preserves the previous literal-HTML behavior", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { mode: "escape" } };
    await expect(renderCommonMark('<div onclick="x">hi</div>\n', config)).resolves.toBe(
      '<p>&lt;div onclick="x"&gt;hi&lt;/div&gt;</p>',
    );
    await expect(renderCommonMark("[x](javascript:alert(1))\n", config)).resolves.toBe(
      "<p>x</p>",
    );
    await expect(renderCommonMark('<script>alert(1)</script>\n', config)).resolves.toBe(
      "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>",
    );
  });

  it("bypass mode passes raw HTML, attributes, and URLs through", async () => {
    const config: CommonMarkRendererConfig = { sanitizer: { mode: "bypass" } };
    await expect(
      renderCommonMark(
        '<div data-x="1" onclick="alert(1)"><a href="javascript:alert(1)">x</a></div>\n',
        config,
      ),
    ).resolves.toBe(
      '<div onclick="alert(1)" data-x="1"><a href="javascript:alert(1)">x</a></div>',
    );
    await expect(renderCommonMark("[x](javascript:alert(1))\n", config)).resolves.toBe(
      '<p><a href="javascript:alert(1)">x</a></p>',
    );
    await expect(renderCommonMark("a <!-- c --> b\n", config)).resolves.toBe("<p>a  b</p>");
  });

  it("setConfig switches modes for subsequent lines only", async () => {
    const { document, target, html } = makeTestDom();
    const domTarget = createDOMTarget({ document, container: target });
    const renderer = new CommonMarkRenderer(domTarget);
    renderer.writeLine("<b>one</b>");
    renderer.writeLine("");
    renderer.setConfig({ sanitizer: { mode: "bypass" } });
    renderer.writeLine("<i>two</i>");
    renderer.writeLine("");
    await renderer.flush();
    expect(html()).toBe("<p>one</p><p><i>two</i></p>");
  });
});

describe("GFM defaults", () => {
  it("allows GFM markdown tags and attributes, CommonMark does not", async () => {
    await expect(renderGfm("<del>x</del>\n")).resolves.toBe("<p><del>x</del></p>");
    await expect(renderCommonMark("<del>x</del>\n")).resolves.toBe("<p>x</p>");
    await expect(
      renderGfm('<input type="checkbox" checked disabled onclick="x">\n'),
    ).resolves.toBe('<input disabled checked type="checkbox">');
    await expect(
      renderCommonMark('<input type="checkbox" checked disabled onclick="x">\n'),
    ).resolves.toBe("");
    await expect(renderGfm('<th align="left">h</th>\n')).resolves.toBe('<th align="left">h</th>');
  });
});

describe("chunking invariance", () => {
  it("renders identically under every chunking", async () => {
    const input =
      '<div class="box">\n\n*em* and <script>bad()</script> and <a href="javascript:x">x</a>\n\n</div>\n';
    const config: CommonMarkRendererConfig = { sanitizer: { allow: { div: ["class"] } } };
    const outputs: string[] = [];
    for (const [, chunks] of chunkings(input)) {
      outputs.push(await renderCommonMark(input, config, chunks));
    }
    for (const output of outputs.slice(1)) {
      expect(output).toBe(outputs[0]);
    }
  });
});
