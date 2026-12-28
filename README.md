# markemental

[![npm version](https://img.shields.io/npm/v/markemental.svg)](https://www.npmjs.com/package/markemental)
[![CI](https://github.com/neyapey/markemental/actions/workflows/ci.yml/badge.svg)](https://github.com/neyapey/markemental/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/neyapey/markemental/blob/main/LICENSE)

> [!WARNING]
> This project is still under active development. APIs may change between releases.

Incremental markdown renderer for streamed content. Write markdown chunks as they arrive and watch complete blocks render progressively — in the browser or on the server.

## Features

- Streaming input: `write()` chunks as they arrive, `close()` the rest — or `pipeTo` a markdown text stream straight in.
- Incremental rendering: tables commit row-by-row from the delimiter row on, and lists item-by-item, instead of waiting for the whole block.
- Full CommonMark blocks and inlines, including integrated raw-HTML sanitization, plus GFM tables, task lists, strikethrough, and extended autolinks via flavor factories.
- Frame-batched DOM writes when given a scheduler.
- Custom renderers and targets through two small interfaces.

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

Or pipe a markdown text stream straight in. The stream consumes markdown strings — not bytes, and not protocol framing — so decode and unwrap the response first. SSE envelopes, JSON bodies, and markers like `[DONE]` would otherwise render as literal text:

```ts
const markdown = responseBody
  .pipeThrough(new TextDecoderStream()) // bytes → text, split code points intact
  .pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        // Your protocol parsing here: extract content deltas, drop [DONE].
        controller.enqueue(extractMarkdown(chunk));
      },
    }),
  );

await markdown.pipeTo(createGFMStream({ container: target, document }));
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

The trailing partial block is held back until more input completes it or the stream closes. Writes after close reject with the platform's native error.

## Custom renderers and targets

Renderers turn lines into output through a write-only `HTMLTarget`, using opaque numeric node ids instead of DOM objects. Custom targets mint their own unique numeric ids.

```ts
const paragraph = target.appendEmpty(null, "p");
target.appendText(paragraph, "hello");
// …or the twin, when the text is known up front:
target.append(null, "p", "hello");
```

Implement `MarkdownRenderer` to bring your own flavor or wrap a third-party parser, and compose it with any target through `MarkdownStream`:

```ts
import { MarkdownStream, createDOMTarget } from "markemental";

const target = createDOMTarget({ document, container: document.getElementById("out")! });
const stream = new MarkdownStream(new MyRenderer(target));
```

Attributes are fixed at creation — replace the node to change them. Wrap each block's calls in `target.batch`, and use the exported `appendMany` and `escapeHTML` helpers where they fit. Sanitization is the renderer's job: targets create exactly what they are told to. See the TSDoc on `MarkdownStream`, `MarkdownRenderer`, and `HTMLTarget` for the full contracts.

## Architecture

Three contracts:

- `HTMLTarget` — write-only destination. Every call takes a parent and commits immediately.
- `MarkdownStream` — a `WritableStream<string>` splitting chunks into lines for the renderer it owns.
- `MarkdownRenderer` — one implementation per flavor, holding its target and parse state.

One stream renders one document: after `close`, render the next document with fresh instances all the way down.

## Sanitization

Raw HTML is parsed and sanitized while parsing; there is no separate sanitizer pass. The default mode is `sanitize`: tags the markdown renderer itself produces are always allowed, other tags and attributes are stripped unless opted in, and dangerous URL schemes stay rejected. Configure it through the renderer or stream options:

```ts
const stream = createGFMStream({
  container,
  document,
  config: {
    sanitizer: {
      mode: "sanitize", // "sanitize" (default) | "escape" | "bypass"
      allow: {
        "*": ["class"], // attributes allowed on every allowed tag
        div: ["class"],
        span: true,
      },
    },
  },
});
```

- `"sanitize"` — tokenize and filter raw HTML; allowlisted safe URL schemes only. Dangerous raw-text tags (`script`, `style`, `iframe`, `textarea`, `title`, `xmp`, `noembed`, `noframes`, `plaintext`) and unsafe attributes (`on*` event handlers, `style`, `srcdoc`) are never enabled through `allow` unless `allowUnsafeHtml: true`; otherwise entries for them are ignored. URL-bearing attributes are scheme-checked, including every `srcset`/`imagesrcset` candidate and every `ping`/`archive` entry.
- `"escape"` — the previous behavior: raw HTML stays literal text, legacy URL allowlist.
- `"bypass"` — pass raw HTML through unfiltered and skip URL scheme filtering. Not for untrusted input.

`allowUnsafeHtml: true` (default `false`) lets `allow` opt into the otherwise ignored dangerous raw-text tags and unsafe attributes, for callers that trust their input.

`allow` is trusted configuration, not a general HTML sanitizer: the policy is tag/attribute-name- and scheme-based. Opting into `id` or `name` enables DOM clobbering; other opted-in tags or attributes can still enable UI redress, navigation, or network requests, and `http:`/`https:` destinations are allowed by design. If you render through a custom string-serializing target, escape all text and attribute values (for example with `escapeHTML`); the built-in DOM targets assign them through DOM APIs directly.

## MVP limitations

Under the default `sanitize` mode, unlisted raw-HTML tags are stripped (keeping their text unless they are raw-text tags such as `script` or `style`, whose content is dropped), comments and processing instructions are dropped, and link/image destinations allow `http:`, `https:`, `mailto:`, `tel:`, `sms:`, `ftp:`, `ftps:`, `irc:`, `ircs:`, `xmpp:`, `matrix:`, `magnet:`, `webcal:`, plus paths, queries, and fragments; other schemes stay literal. Footnotes are not implemented.

## Roadmap

- [x] Github repo and npm package
- [x] project architecture
- [x] MVP
- [x] Full CommonMark implementation
- [x] Full GFM implementation
- [ ] Integrated sanitizer (in progress)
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

Contributing? Read [SPEC.md](SPEC.md) first: it is the normative specification — contracts, parsing rules, and the conformance expectations all changes must satisfy.

User-visible changes are recorded in [CHANGELOG.md](CHANGELOG.md).

## License

MIT. See [LICENSE](LICENSE).
