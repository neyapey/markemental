# markemental

[![npm version](https://img.shields.io/npm/v/markemental.svg)](https://www.npmjs.com/package/markemental)
[![CI](https://github.com/neyapey/markemental/actions/workflows/ci.yml/badge.svg)](https://github.com/neyapey/markemental/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/neyapey/markemental/blob/main/LICENSE)

> [!WARNING]
> This project is still under active development. APIs may change between releases.

Incremental markdown renderer for streamed content. Write markdown chunks as they arrive and watch complete blocks render progressively — in the browser or on the server.

Two stream factories cover the GFM and CommonMark flavors.

## Features

- Streaming input: `write()` chunks as they arrive, `close()` the remainder — or `pipeTo` a response body straight in.
- Incremental commit: tables render row-by-row from the delimiter row on, and lists item-by-item, instead of waiting for the whole block.
- Blocks: headings, paragraphs, fenced code, bullet and ordered lists, blockquotes, thematic breaks.
- Inlines: emphasis, strong, inline code, links, images, autolinks, escapes, hard breaks.
- GFM extras: tables (with column alignment) and strikethrough; CommonMark has no tables, so table syntax renders as plain paragraph text.
- Targets batch DOM writes on `requestAnimationFrame` when given a scheduler.
- Reusable streams: retarget a live stream or swap renderer config mid-stream.

## Install

```sh
npm install markemental
```

Server-side rendering also needs a DOM implementation:

```sh
npm install linkedom
```

## Usage

Render a streamed response into a live page:

```ts
import { createGFMStream } from "markemental";

const stream = createGFMStream(
  document.getElementById("out")!,
  document,
  {},
  { raf: requestAnimationFrame },
);

const writer = stream.getWriter();
for await (const chunk of streamResponse()) {
  await writer.write(chunk);
}
await writer.close();
writer.releaseLock();
```

Or pipe a byte stream straight in (decode it to text first — the stream consumes unicode strings):

```ts
await textStream.pipeTo(createGFMStream(target, document, {}));
```

Render on the server with linkedom:

```ts
import { parseHTML } from "linkedom";
import { createGFMStream } from "markemental";

const { document } = parseHTML("<div></div>");
const target = document.querySelector("div")!;
const stream = createGFMStream(target, document, {});

const writer = stream.getWriter();
await writer.write("# Hello\n\nWorld\n");
await writer.close();
writer.releaseLock();
console.log(target.innerHTML);
```

Pick a stream by flavor:

| Factory | Flavor |
|---|---|
| `createGFMStream` | GFM |
| `createCommonMarkStream` | CommonMark |

The trailing partial block is held back until more input completes it or the stream closes. Tables commit once the delimiter row arrives and lists commit per item, so large blocks render progressively. Writes after close reject with the platform's native error. See the TSDoc on each factory for details.

## Custom renderers and targets

Renderers consume lines and build output through a write-only `HTMLTarget`; they never touch the DOM. Every creation call returns an opaque node id, and a `null` parent addresses the top level:

```ts
const paragraph = target.createElement("p");
target.appendChild(paragraph, target.createTextNode("hello"));
target.appendChild(null, paragraph);
```

Implement `MarkdownRenderer<YourConfig>` to bring your own flavor or wrap a third-party parser, and compose it with any target through `createMarkdownStream`:

```ts
import { createDOMTarget, createMarkdownStream } from "markemental";

const target = createDOMTarget(document, document.getElementById("out")!);
const stream = createMarkdownStream(new MyRenderer(target, {}), target);
```

A custom renderer owns its constructor and parse state, and implements `writeLine`, `flush`, `setTarget`, and `setConfig`. Attributes are fixed when an element is created — pass them to `createElement` and replace the node to change them. A custom target implements the same `HTMLTarget` interface as the DOM targets: `createElement`, `createTextNode`, `appendChild`, `replaceNode`, `remove`, `setTextContent`, and `flush`. Targets report misuse through dedicated errors (`UnknownNodeError`, `DetachedNodeError`, `HierarchyError`) so renderers can handle them. Sanitization is up to the renderer: the target creates exactly what it is told to. See the TSDoc on `createMarkdownStream`, `MarkdownRenderer`, and `HTMLTarget` for details.

## MVP limitations

Single-line list items with basic indented nesting, single-paragraph quotes, and same-line code spans. No task lists, lazy list continuation, bare-URL autolinking, footnotes, or raw HTML passthrough yet.

## Roadmap

- [x] Github repo and npm package
- [ ] (in progress) project architecture and MVP
- [ ] Full CommonMark implementation
- [ ] Full GFM implementation
- [ ] Integrated sanitizer
- [ ] Server-side rendering support
- [ ] Client side rendering support
- [ ] HTMX support
- [ ] Extensions feature

## Development

Development needs Node 22 or newer for the toolchain; the published package itself runs on Node 18 and up.

```sh
npm install
npm run check   # typecheck + build + test
npm test        # vitest run
```

## License

MIT. See [LICENSE](LICENSE).
