# markemental behavior specification

Normative home for cross-cutting behavior, state rules, edge-case
guarantees, and architectural contracts. Function-level documentation —
parameters, return types, examples, usage notes — stays in TSDoc, which
remains tooltip-complete; symbols whose remarks moved here carry a
reference instead (`SPEC.md § Section` in internal TSDoc, a pointer to
the full documentation in public TSDoc, which must never name this
file). Short remarks stay inline where a tooltip needs them, and this
spec restates them so each section reads complete.

## Construction

- `new` builds stateful identity objects: `MarkdownStream`,
  `GFMRenderer`, `CommonMarkRenderer`.
- Factory functions select implementations or compose objects in one
  call: `createDOMTarget` picks the sync or frame-batched target, and
  `createGFMStream` / `createCommonMarkStream` wire a DOM target, a
  renderer, and a stream. There is no general stream factory; compose
  `new MarkdownStream(renderer)` directly.
- Factories take a single options object. Renderer configs are optional
  and default to empty.
- Everything is single-document: a closed stream is terminal by platform
  design, and renderers hold per-document parse state. Render the next
  document with new instances all the way down — a new target,
  renderer, and stream.
- There is no shared renderer config base: `Config` is each renderer's
  own type.

## Targets

`HTMLTarget` is a high-level write-only destination. Renderers commit
nodes through its methods without ever touching a DOM, and custom
targets (collectors, serializers, remote renderers) implement the same
interface.

- Every call commits immediately: nodes are created already attached
  under a parent, and a `null` parent addresses the top level. There are
  no detached nodes and no moves: the renderer owns ordering and
  buffering, and builds subtrees parent-first.
- Creation comes in three positions (append, prepend, replace) times two
  shapes: with initial text (`append`, `prepend`, `replace`) or bare
  (`appendEmpty`, `prependEmpty`, `replaceWithEmpty`). A twin is
  observably identical to its bare-plus-text expansion; an empty text
  creates no child node, and twin text ids stay internal.
- Prepend needs a real parent: top-level order is append-only, so a
  `null` parent is a `TypeError`.
- `remove` detaches a node and retires its id and its subtree, letting a
  renderer retract a speculatively committed block. The replace methods
  put a fresh node at the old position and retire the old subtree; the
  renderer re-appends children from its own state.
- The target returns opaque ids and owns the id-to-node mapping however
  it likes. It cannot be queried.
- Id lifecycle: ids are minted by creation calls; removing or replacing
  a node retires its id and the ids of its subtree, and reusing a retired
  id throws. Never construct an id by hand.
- Attributes are fixed at creation: pass them to the creation call and
  replace the node to change them. A DOM that does not implement
  `setAttribute` rejects attributed elements, eagerly — even for batched
  targets.
- The target never sanitizes: it creates exactly the tags and
  attributes it is told to. Sanitization is the renderer's job.
- `batch` is a grouping hint: the target runs the function as one unit
  and may coalesce emission, but promises nothing about landing. Nested
  batches merge into the outermost, an empty batch is a no-op, exceptions
  propagate after auto-close, and asynchronous functions are not awaited.
- `flush` is the landing guarantee: nothing for synchronous targets,
  otherwise a promise resolving once every update has landed. A batch
  returning says nothing about landing; a flush resolving says
  everything.

Error contract. Misuse reports through dedicated errors carrying the
offending context:

| Operation | Error |
|---|---|
| Any call with an id the target never minted or already retired | `UnknownNodeError` |
| Attributed creation on a DOM without `setAttribute` | `UnsupportedAttributesError` |
| `prepend`/`prependEmpty` with a `null` parent | `TypeError` |
| `setConfig` on a closed or aborted stream | `ClosedStreamError` |

## Renderers

`MarkdownRenderer` consumes lines and updates a target.

- A renderer owns its target and its parse state, and writes finished
  output to the target as input completes. The target is fixed for the
  renderer's lifetime: one renderer renders into one target.
- `writeLine` takes one complete source line without its line break;
  the renderer buffers what it needs. `flush` writes the buffered
  remainder and settles the target.
- `writeLines` is an optional batch delivery: several lines in one call,
  observably equal to sequential `writeLine` calls except batching may
  be coarser. It is never a parsing contract — chunking is transport
  luck, so correctness must not depend on which lines arrive together.
- Renderers bracket each delivery — and the `flush` remainder — in one
  `target.batch`, committing parent-first so targets see complete units.
  Skipping the bracket stays legal: every call then stands alone.
- Config changes apply to subsequent commits; committed output is left
  alone.
- Sanitization is the renderer's job: anything untrusted passed through
  (raw HTML, link targets) must be filtered before calling the target.
- A renderer never touches the DOM, so the same renderer drives live
  pages, simulated DOMs, and fully custom targets.

## Flavors

- CommonMark and GFM are standalone implementations: neither renderer
  extends the other, and neither parser state extends the other. They
  share internal helpers through composition only.
- GFM is CommonMark blocks and inlines plus tables and strikethrough.
  Under CommonMark, table syntax stays plain paragraph text and `~~`
  stays literal.
- Tables commit at the delimiter row and stream one row at a time.
  Column widths come from the header row: short rows are padded with
  empty cells, and extra cells on wide rows are kept as unaligned
  cells. Delimiter cells set column alignment.

## Streams

`MarkdownStream` is a `WritableStream` of markdown text holding the line
buffer; the renderer holds its target and parse state.

- Written chunks must be unicode strings in any sizes; the stream
  splits them into lines and feeds them to the renderer without line
  breaks — one `writeLines` call when a chunk holds several complete
  lines and the renderer offers it, otherwise line by line. Complete
  blocks render as they arrive.
- Closing the stream renders the trailing remainder.
- Writes after close reject with the platform's native closed-stream
  error. Non-string chunks reject with a `TypeError`. Aborting discards
  the buffered remainder without rendering it.
- A renderer that throws wedges the stream: the failed chunk is
  retained, so further writes keep rejecting. Abort and start a new
  stream; partial output after a throw is unspecified.
- Calling `setConfig` on a closed or aborted stream throws instead of
  silently touching the old renderer.

## Incremental parsing

The built-in renderers parse line-driven through an internal base
state; the public renderer interface consumes lines, and third-party
renderers are free to parse however they want.

- The parser consumes lines one at a time. Leaf blocks buffer until a new block
  starts or the stream flushes, preserving a trailing holdback so a
  partial trailing block is never committed early. Flushing closes
  every open context and emits the remainder.
- Completed leaf blocks (headings, paragraphs, fences, quotes, rules)
  emit as single `block` fragments. Lists and tables stream instead: an
  opening fragment commits the container, one fragment per item or row
  follows, and a closing fragment ends it.
- Only the GFM state emits table fragments; the CommonMark state never
  does. A table commits at the delimiter row: the preceding pipe line
  is held as a header candidate, and falls back to paragraph text when
  the next line is not a delimiter.
- Lists commit one fragment per item with an indent stack for nesting.
- The block splitter only sees headings, paragraphs, fences, quotes,
  and rules; the render state diverts tables and lists into streaming
  fragments first.
- Parsed blocks carry marker-stripped content lines (`#` prefixes for
  headings, `>` prefixes for quotes, fence lines removed; paragraph
  lines raw) plus the source line count the holdback is sliced by.

## DOM targets

`createDOMTarget` renders into an externally provided container node.
Without a frame scheduler, updates apply synchronously through
`DOMTarget`; with one, they batch on animation frames through
`AnimatedDOMTarget`, landing once per frame instead of once per write.

- The DOM-shim interfaces belong to the built-in DOM targets, not to
  the main contracts: they describe caller-provided DOMs (a real
  browser document or a simulated one such as linkedom). Custom
  `HTMLTarget` implementations never touch these types.
- Synchronous targets hold every update immediately and `flush` is a
  no-op.
- Batched targets mint ids synchronously and validate synchronously,
  so unknown ids — and unsupported attributes — throw at call time;
  updates apply in call order when the frame runs. `batch` runs its
  function directly: frames already coalesce everything queued between
  them, and a synchronous function cannot straddle a frame. `flush`
  resolves after the next frame carrying updates, or immediately when
  idle.

## Utilities

- Runtime detection checks `Bun` first, then `Deno`, then Node's
  `process.versions`, then browser globals, returning `"unknown"` when
  none match. Order matters because Bun and Deno expose
  Node-compatible globals: the native brand always wins over the
  compatibility layer.
- `escapeHTML` delegates to `Bun.escapeHTML` when available, else a
  bundled fallback with identical output: exactly `&`, `<`, `>`, `"`,
  and `'` escape (to `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#x27;`), so
  serialized output never depends on the producing runtime.

## Public surface

- `src/index.ts` is the entire public API.
- Layout convention: `api/<name>.ts` holds one main contract while the
  plural directories hold what implements or composes it. Public
  modules sit at the top of each directory; private ones live in
  `internal/` and are never exported from the barrel.
