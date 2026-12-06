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
- Reusable wiring: retarget a live stream or swap renderer config mid-stream.
- Runtime-aware utilities: native built-ins are preferred when available (for example `Bun.escapeHTML`), with identical-output fallbacks elsewhere.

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

const stream = createGFMStream({
  container: document.getElementById("out")!,
  document,
  raf: requestAnimationFrame,
});

const writer = stream.getWriter();
for await (const chunk of streamResponse()) {
  await writer.write(chunk);
}
await writer.close();
writer.releaseLock();
```

Or pipe a byte stream straight in (decode it to text first — the stream consumes unicode strings):

```ts
await textStream.pipeTo(createGFMStream({ container: target, document }));
```

Render on the server with linkedom:

```ts
import { parseHTML } from "linkedom";
import { createGFMStream } from "markemental";

const { document } = parseHTML("<div></div>");
const target = document.querySelector("div")!;
const stream = createGFMStream({ container: target, document });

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

## Architecture

Three main contracts:

- `HTMLTarget` — high-level write-only destination. Methods deal in opaque node ids, never actual objects: each call takes a parent and commits immediately — append, prepend, replace, remove — with batching and flush around them.
- `MarkdownStream` — a `WritableStream<string>` that splits chunks into lines and feeds them to the renderer it owns. One stream renders one document.
- `MarkdownRenderer` — one implementation per flavor. Owns its target (swappable, so one renderer renders into many targets) and its parse state.

Construction is split by role: `new` for stateful identity objects (`MarkdownStream`, `GFMRenderer`, `CommonMarkRenderer`), factory functions for implementation selection and one-call wiring (`createDOMTarget` picks the sync or frame-batched target; `createGFMStream` / `createCommonMarkStream` wire target + renderer + stream). There is no general stream factory — compose it yourself:

```ts
import { GFMRenderer, MarkdownStream, createDOMTarget } from "markemental";

const target = createDOMTarget({ document, container: document.getElementById("out")! });
const stream = new MarkdownStream(new GFMRenderer(target));
```

Everything is single-document: a closed stream is terminal by platform design, and mutating one throws. Render the next document with new instances all the way down — benchmarking showed reuse buys nothing over fresh construction, so keep it simple:

```ts
const target = createDOMTarget({ document, container });
const stream = new MarkdownStream(new GFMRenderer(target));
```

Retargeting mid-stream moves only newly opened blocks: already open lists and tables drain into the previous target, the only split that keeps document structure intact.

Sanitization belongs to the renderer: targets create exactly what they are told to and never filter.

## Custom renderers and targets

Renderers consume lines and build output through a write-only `HTMLTarget`; they never touch the DOM. Every call takes a parent and commits immediately, returning an opaque node id, and a `null` parent addresses the top level:

```ts
const paragraph = target.appendEmpty(null, "p");
target.appendText(paragraph, "hello");
// …or the twin, when the text is known up front:
target.append(null, "p", "hello");
```

Wrap each block's calls in `target.batch` so coalescing targets emit them as one unit, and use the exported `appendMany` helper for runs of same-tag siblings.

Implement `MarkdownRenderer<YourConfig>` to bring your own flavor or wrap a third-party parser, and compose it with any target through `MarkdownStream`:

```ts
import { MarkdownStream, createDOMTarget } from "markemental";

const target = createDOMTarget({ document, container: document.getElementById("out")! });
const stream = new MarkdownStream(new MyRenderer(target));
```

A custom renderer owns its constructor and parse state, and implements `target` / `config` getters plus `writeLine`, `flush`, `setTarget`, and `setConfig`. Attributes are fixed when an element is created — pass them to the creation call and replace the node to change them. A custom target implements the same `HTMLTarget` interface as the DOM targets: `append`, `appendEmpty`, `appendText`, `prepend`, `prependEmpty`, `replace`, `replaceWithEmpty`, `remove`, `batch`, and `flush`. Targets report misuse through dedicated errors (`UnknownNodeError`, `UnsupportedAttributesError`) so renderers can handle them. Sanitization is up to the renderer: the target creates exactly what it is told to. Targets that serialize to strings can use the exported `escapeHTML` helper, which prefers `Bun.escapeHTML` when available. See the TSDoc on `MarkdownStream`, `MarkdownRenderer`, and `HTMLTarget` for details.

## MVP limitations

Single-line list items with basic indented nesting, single-paragraph quotes, and same-line code spans. No task lists, lazy list continuation, bare-URL autolinking, footnotes, or raw HTML passthrough yet.

## Roadmap

- [x] Github repo and npm package
- [x] project architecture
- [ ] (in progress) MVP
- [ ] Full CommonMark implementation
- [ ] Full GFM implementation
- [ ] Integrated sanitizer
- [ ] Server-side rendering support
- [ ] Client side rendering support
- [ ] HTMX support
- [ ] Extensions feature
- [ ] Parallel pipeline (separate pipeline with different contracts for efficient parallel rendering)
- [ ] Documentation webpage (GitHub Pages)

## Development

Development needs Node 22 or newer for the toolchain; the published package itself runs on Node 18 and up.

```sh
npm install
npm run check   # typecheck + build + test
npm test        # vitest run
```

## License

MIT. See [LICENSE](LICENSE).
