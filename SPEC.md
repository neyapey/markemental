# markemental contributor specification

## 0. About this document

This spec is normative for contributors and maintainers. It defines
contracts, state rules, edge-case guarantees, internal architecture,
and what is deliberately absent. It is not user documentation:
user-facing usage lives in README.md, and function-level
documentation — parameters, return types, examples — lives in TSDoc.

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT",
"SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in
this document are to be interpreted as described in RFC 2119
(https://www.rfc-editor.org/rfc/rfc2119).

Documentation division:

- Public TSDoc MUST stay tooltip-complete and MUST NOT name this
  file; it points at "the full documentation" instead.
- Internal TSDoc MAY cite sections as `SPEC.md §<n>` (for example
  `SPEC.md §7`).
- Sections define terms once and cite by section number; they MUST
  NOT duplicate normative text. README describes behavior for
  users; where README and this spec disagree, this spec wins and
  README MUST be fixed.

## 1. Architecture

Three contracts move markdown from input to output:

- `HTMLTarget` (§3) — a write-only committed-node store. Renderers
  build output through its methods; it owns opaque node ids.
- `MarkdownRenderer` (§4) — consumes source lines and commits to
  exactly one target.
- `MarkdownStream` (§5) — a `WritableStream<string>` splitting
  chunks into lines for exactly one renderer.

Data flow: chunks → stream (chunking) → renderer (parsing, one
target batch per delivery) → target (commit per call) → DOM,
string, or remote destination.

State ownership is strict: the stream holds the line buffer, the
renderer holds parse state, and the target holds committed nodes
only. A target MUST NOT hold uncommitted, speculative, or parsing
state of its own; renderer speculation (§4.6) commits and retracts
through the same calls as normal output.

Everything is single-document (§2): one target, one renderer, and
one stream per document. Nothing is reused across documents.

## 2. Construction and lifetime

- `new` builds stateful identity objects: `MarkdownStream`,
  `GFMRenderer`, `CommonMarkRenderer`.
- Factory functions select implementations or compose objects in
  one call: `createDOMTarget` picks the sync or frame-batched
  target on `raf` presence, and `createGFMStream` /
  `createCommonMarkStream` wire a DOM target, a renderer, and a
  stream. There is no general stream factory; custom wiring
  composes `new MarkdownStream(renderer)` directly.
- Factories take a single options object. Renderer configs are
  optional and default to empty.
- There is no shared renderer config base: `Config` is each
  renderer's own type.
- Single-document rule: a closed stream is terminal by platform
  design, renderers hold per-document parse state, and targets
  hold per-document nodes. The next document MUST use new
  instances all the way down — a new target, renderer, and
  stream. Reuse was benchmarked against fresh construction and
  buys nothing, so the design keeps the simple rule instead of a
  reset protocol.

## 3. HTMLTarget contract

### 3.1 Commit model

- Every creation call MUST create its node already attached under
  the given parent. There are no detached nodes.
- A `null` parent addresses the top level (the container or root
  list).
- Targets MUST apply calls in call order. Sync targets reflect
  each call before returning; deferred targets MUST reflect calls
  in the same order once effects land, never out of order.
- No method re-parents an existing node: there are no moves. The
  renderer owns ordering and buffering, and builds subtrees
  parent-first (§4.5).

### 3.2 Creation

- Creation comes in three positions times two shapes: append
  (`append`, `appendEmpty`), prepend (`prepend`, `prependEmpty`),
  and replace (`replace`, `replaceWithEmpty`); with initial text
  or bare. `appendText` appends one text run as the last child.
- Append positions a node last among its siblings; prepend
  positions it first; replace takes the old node's exact position
  among its siblings.
- Twin equivalence: `append(p, tag, text, attrs)` MUST be
  observably identical to `appendEmpty` plus `appendText` of the
  same text, and likewise for the prepend and replace twins —
  except the text node's id is never exposed. Twin equivalence
  MUST be asserted per target implementation (§12).
- An empty text creates no child node, not even an empty one.
- Twin text ids stay internal: implementations MAY track them or
  elide them, but MUST NOT return or address them.
- Attributes are fixed at creation: callers pass them to the
  creation call and replace the node to change them. A target
  that defers application MUST snapshot the attrs object at call
  time; the caller MAY mutate it afterwards.
- Tags pass through verbatim: targets MUST NOT validate,
  normalize, or filter tag names. Errors from the underlying DOM
  (for example invalid tag names) propagate unwrapped (§10).
- Id attributes: targets MAY auto-assign `id` attributes for
  remote addressing; renderers MUST NOT pass `id`.

### 3.3 Prepend restriction

Top-level order is append-only. `prepend` and `prependEmpty`
REQUIRE a non-null parent; a `null` parent throws a native
`TypeError` (§10).

### 3.4 Removal and replacement

- `remove` detaches a node and retires its id and its whole
  subtree (§3.5). It exists so a renderer can retract a
  speculatively committed block (§4.6).
- The replace methods put a fresh node — a new id — at the old
  node's position and retire the old id and its subtree. Any
  node type is replaceable, element or text.
- Replacement children are dropped, never preserved: the
  renderer re-appends children from its own state. A preserving
  variant would strand the different-children case, since no
  child-removal operation exists to fall back on.

### 3.5 Id lifecycle

- Ids are minted by creation calls only (`append`-family,
  `appendText`); `remove`, `batch`, and `flush` mint none, and
  each replace call mints exactly one.
- Ids MUST be unique strings within one target instance.
  Cross-target uniqueness is NOT required.
- Removing or replacing a node retires its id and the ids of
  its subtree. Any later use of a retired id — as a parent, a
  replacement target, or a removal target — throws
  `UnknownNodeError` carrying the id.
- Ids MUST NOT be hand-constructed by callers.
- Twin text ids are exempt: never returned, never addressable
  (§3.2).

### 3.6 batch

`batch(fn)` is a grouping hint, not a landing guarantee:

- The target MUST run `fn` synchronously, exactly once, and
  return its value (`batch<T>(fn: () => T): T`).
- Exceptions MUST propagate after auto-close: the target MUST
  unwind batch depth even when `fn` throws, so a renderer bug
  can never wedge batching for later calls.
- Nested batches merge into the outermost: coalescing targets
  MUST treat nested batches as one unit.
- An empty batch is a no-op and MUST be tolerated.
- `fn` MUST be synchronous. Asynchronous functions are not
  awaited: their synchronous prefix runs inside the batch and
  their continuations run outside it.
- `batch` returning promises nothing about landing; see `flush`
  (§3.7) for the landing guarantee.
- Targets that do not coalesce implement `return fn()`. Both
  built-in targets do (§8.3, §8.4).

### 3.7 flush

- `flush` is the landing guarantee: it MUST resolve only once
  every update committed before the `flush` call has landed.
  Waiting for later-committed updates too is allowed.
- Synchronous targets hold every update immediately; their
  `flush` is a no-op returning `undefined` (not a promise).
- Deferred targets return a promise resolving per the rule
  above, or immediately when idle (§8.4).
- The batch/flush line is absolute: a `batch` returning says
  nothing about landing; a `flush` resolving says everything.

### 3.8 Sanitization

The target MUST create exactly the tags, attributes, and text
it is told to. It MUST NOT filter, validate, or normalize them
beyond what the underlying DOM does natively. Sanitization is
the renderer's duty (§4.7).

### 3.9 Error contract

Target misuse reports as `UnknownNodeError` (unknown or
retired ids), `UnsupportedAttributesError` (attributed
creation on a DOM without `setAttribute`), or a native
`TypeError` (null prepend parent); the full catalog with
timing and fields lives in §10. Notes: every parent
parameter, every replace/remove id is id-taking. The
attributes error throws eagerly at call time — including
for frame-batched targets, which probe support at
construction (§8.4). No hierarchy, detached-node, or move
errors exist: without detached nodes or re-parenting,
those misuses are inexpressible.

## 4. MarkdownRenderer contract

### 4.1 Ownership

- A renderer owns its target and its parse state, and writes
  finished output to the target as input completes.
- The target is fixed for the renderer's lifetime: one
  renderer renders into one target. Retargeting was removed
  (§13); render the next document with new instances (§2).
- A renderer MUST NOT touch the DOM: it builds everything
  through its target's methods, so the same renderer drives
  live pages, simulated DOMs, and fully custom targets.

### 4.2 writeLine and writeLines

- `writeLine` takes one complete source line without its line
  break. Lines fed by `MarkdownStream` also have one trailing
  `\r` stripped (§5.1); direct callers MUST provide the same
  shape. The renderer buffers what it needs.
- `writeLines` is OPTIONAL batch delivery. The stream calls it
  only when a chunk holds more than one complete line and the
  renderer offers it (§5.2); otherwise it loops `writeLine`.
- Equivalence rule: `writeLines(lines)` MUST be observably
  equal to sequential `writeLine` calls, except batching MAY
  be coarser (one target batch around the whole delivery).
- Never a parsing contract: chunking is transport luck. A
  renderer MUST NOT depend for correctness on which lines
  arrive together; multi-line lookahead through `writeLines`
  is opportunistic at best, and holdback (§7) stays mandatory.

### 4.3 flush

`flush` writes the buffered remainder and settles the
target via `target.flush`. Calling `flush` more than once
MUST NOT duplicate output.

### 4.4 setConfig

Config replacement is total, not a merge: the given object
becomes the config. It applies to subsequent commits;
committed output is left alone. There is no shared config
base type (§2).

### 4.5 Batching discipline

Renderers SHOULD bracket each delivery — and the `flush`
remainder — in one `target.batch`, committing parent-first
so targets see complete units. The built-ins always do.
Skipping the bracket stays legal: every call then stands
alone as its own unit.

### 4.6 Speculation

A renderer MAY commit a block eagerly and retract it later:
`remove` deletes a disproved speculation, `replace` corrects
one in place (children re-appended from renderer state,
§3.4). Corrections span deliveries, so retract churn is
visible to coalescing targets — speculation buys earlier
first paint on synchronous targets at the cost of the
retracted calls when wrong, and buys nothing under
batched targets, where corrections coalesce invisibly.
The built-in renderers hold back instead of speculating;
speculation is an opt-in strategy for custom renderers,
not the default.

### 4.7 Sanitization duty

Sanitization is the renderer's job: anything untrusted
passed through — raw HTML, link and image targets — MUST
be filtered before calling the target, which never filters
(§3.8). Current status, stated honestly: the built-in
renderers do NOT yet filter. Link and image targets pass
through raw (`javascript:` URLs reach the target today),
and raw HTML stays literal (§7.4) rather than passing
through at all. Wiring real filtering is the
integrated-sanitizer roadmap item; until then, no built-in
output path may be described as safe.

### 4.8 Third-party renderer checklist

A custom renderer MUST implement `target` / `config`
getters plus `writeLine`, `flush`, and `setConfig`, and
MAY add `writeLines`. It SHOULD batch each delivery
(§4.5), MUST NOT touch the DOM (§4.1), and SHOULD reuse
the public helpers (`escapeHTML`, `appendMany`) instead
of reimplementing them. When stream-fed, its suite SHOULD
assert chunking-invariance: identical output however
chunks split lines (§12).

## 5. MarkdownStream contract

`MarkdownStream` extends `WritableStream<string>`. It holds
the line buffer; the renderer holds its target and parse
state. Composition (wrapping the stream and exposing it
via a getter) was prototyped against real integrations
and rejected: it moves the same state without removing
any, while taxing `pipeTo` and `getWriter` — the hottest
operations — with indirection (§13).

### 5.1 Chunking

- Written chunks MUST be unicode strings in any sizes.
  Non-string chunks throw a native `TypeError` inside
  `write`, which the platform surfaces as a write
  rejection.
- The stream splits on `\n` and strips one trailing `\r`
  per line. Lines are delivered without line breaks.
- Complete lines are extracted eagerly per chunk; the
  trailing partial line stays buffered.

### 5.2 Delivery

- One `writeLines` call goes out when a chunk holds more
  than one complete line and the renderer offers it;
  otherwise lines go out one `writeLine` at a time.
- The buffer commits only after successful delivery. A
  chunk with no complete line delivers nothing.
- `close` feeds the trailing remainder (at most one line —
  the buffer never holds `\n`) through `writeLine`, then
  awaits `renderer.flush()`.
- `abort` discards the buffered remainder without
  rendering it. The renderer is NOT notified and keeps
  its partial state; the stream is unusable afterwards
  by platform design.

### 5.3 Terminality

A closed or aborted stream is terminal: further writes
reject with the platform's native closed-stream error.
There is no reset; render the next document with new
instances (§2).

### 5.4 Failure semantics

A renderer that throws wedges the stream: the failed
chunk is retained in the buffer, so further writes keep
rejecting. Partial output after a throw is unspecified.
Contributors MUST treat renderer throws (always a bug or
a misconfiguration, never input-driven — the built-ins
throw only on target misuse) as fatal: abort the stream
and start a new one. No test may depend on post-throw
output shape, only on the wedge.

### 5.5 setConfig

`setConfig` forwards to the renderer. On a closed or
aborted stream there are no subsequent commits, so the
call lands on the dead renderer and changes nothing
observable; it is accepted, not an error. Its contract
("applies to subsequent commits") is vacuously
satisfied, which is why no closed-stream error exists:
there is no invariant to uphold and no danger to
prevent.

## 6. Built-in flavors

### 6.1 Standalone rule

CommonMark and GFM are standalone implementations: neither
renderer extends the other, and neither parser state extends
the other (`CommonMarkState` extends only the shared
`BlockParserState` base; `GFMState` likewise). Flavors share
internal helpers through composition only (`ListStack`,
`renderLeafBlock`, inline and block matchers). A new flavor
MUST follow the same shape: its own renderer plus its own
state, reusing helpers without inheriting flavor code.

### 6.2 Flavor delta

GFM is CommonMark blocks and inlines plus tables (§6.3)
and strikethrough (`~~del~~`). Under CommonMark, table
syntax stays plain paragraph text and `~~` stays literal.

### 6.3 Tables

- A table commits at the delimiter row: the preceding pipe
  line was held as a header candidate (§7.3), and falls
  back to paragraph text when the next line is not a
  delimiter.
- After the commit, the header renders immediately and
  body rows stream one at a time; `tbody` is always
  emitted, even empty.
- Column widths come from the header row: short rows are
  padded with empty cells, and extra cells on wide rows
  are kept as bare unaligned cells.
- Delimiter cells set column alignment (`:` edges → left,
  right, center); columns without alignment carry no
  attribute. Header cells render as `th`, body cells as `td`.

## 7. Incremental parsing internals

The built-in renderers parse line-driven: the public
interface consumes lines (§4.2), and an internal state
machine turns them into fragments (§7.2) applied to the
target. Third-party renderers are free to parse however
they want; this section binds the built-ins and anyone
extending them.

### 7.1 States and line precedence

- `BlockParserState` is the shared base. `CommonMarkState`
  inherits it unchanged; `GFMState` adds tables and
  nothing else.
- Base precedence per line: open fence first, then open
  lists, then the open quote, then classification of lines
  that continue no open context.
- GFM precedence per line: open fence, open table, open
  lists, open quote, pending header candidate, then
  classification.
- Classification order for a fresh line: blank, fence
  opener, heading or rule, quote opener, list item, pipe
  line (GFM only — CommonMark treats it as paragraph
  text), otherwise paragraph text. Order matters: `- - -`
  at top level is a rule, not a list, because rules are
  tested first.
- Inside open lists, item-shaped lines are items even
  when rule-shaped (`- - -` becomes an item), because
  list consumption runs before classification.

### 7.2 Fragments

The parser emits structural pieces in document order:

- Whole leaf blocks (headings, paragraphs, fences,
  quotes, rules) arrive as single `block` fragments once
  complete.
- Lists stream: `listStart`, one `listItem` per item,
  `listEnd`. Tables stream the same way (`tableHead`,
  `tableRow`, `tableEnd`), but only the GFM state emits
  those; the CommonMark state never does.
- Fragments carry parsed content, not source: list items
  carry marker-stripped text, table fragments carry raw
  row lines, leaf blocks carry `Block` values (§7.3).

### 7.3 Buffering and holdback

- The state buffers lines in `_pending` plus at most one
  open fence, one open quote, one header candidate (GFM),
  and the list stack.
- Holdback property: the trailing block is NEVER committed
  before more input arrives or the stream flushes — for
  every block kind, including already-closed fences. On
  each line, complete leading blocks emit and exactly the
  trailing block's lines stay buffered (sliced by its
  `sourceLineCount`); separator blanks are trimmed first,
  and anything ending inside an unclosed fence stays
  buffered whole.
- Context switches flush pending blocks WITHOUT holdback
  (`_takeAll`): a fence opener, a heading or rule line, a
  quote opener, a list item, or (GFM) a pipe line commits
  everything buffered so far.
- Table candidacy (GFM): a pipe line becomes the header
  candidate after flushing pending blocks. A delimiter
  next line opens the table; any other next line returns
  the candidate to the buffer (where it may merge into a
  paragraph) and classifies the current line normally.
- An open table consumes pipe lines as rows; a blank line
  or a line without a pipe closes it and reprocesses the
  line. A blank line likewise closes the whole list stack.
- `flush` closes every open context in order — pending
  candidate back to the buffer, open table, open lists,
  open quote back to the buffer, open fence back to the
  buffer — then emits all remaining blocks.
  An unclosed fence at flush renders as a fence with the
  content seen so far. A lone trailing pipe line renders
  as paragraph text.

### 7.4 Leaf block rules

`splitBlocks` sees only headings, paragraphs, fences,
quotes, and rules: tables and lists divert into streaming
fragments upstream and never reach it. Paragraphs absorb
lines until a blank line, fence, heading, rule, or quote.
Parsed blocks carry marker-stripped content lines plus
the source line count the holdback is sliced by.

- Headings: 1–6 `#` followed by whitespace (or end of
  line); a closing hash run is stripped. Seven or more
  hashes, or `#` without a following space, is paragraph
  text.
- Rules: three or more of one of `*`, `-`, `_`, with
  optional spaces, on a trimmed line.
- Fences: an opener is a run of 3+ backticks or tildes
  plus an info string; an info string containing a
  backtick matches neither marker (stricter than
  CommonMark for tilde fences). A line closes the fence
  when it is a same-character run at least as long;
  trailing info on the closing line is ignored. A
  different marker or a shorter run is fence content,
  not a close.
- Quotes: `>` plus one optional space; consecutive quote
  lines merge into one block. A non-quote line closes the
  quote: there is no lazy continuation.
- Paragraph lines are raw (no marker stripping).

Output mapping: heading → `h1`–`h6`, paragraph → `p`,
fence → `pre` > `code` (plus `language-<info>` class when
present), quote → `blockquote` > single `p`, rule → `hr`.

### 7.5 List rules

- Markers: bullets `-`, `*`, `+`, or ordered `<digits>.`
  / `<digits>)`, each requiring whitespace after the
  marker. Indent is the leading-whitespace count (tabs
  count as one character each).
- Nesting follows an indent stack: a shallower indent
  pops to its level, the same indent with the same
  ordered-ness appends a sibling item, the same indent
  with different ordered-ness closes and reopens the
  list, and anything deeper — including an indent
  between two open levels — nests under the latest item.
- Items are single-line: any non-item line closes the
  whole stack, and a blank line ends the list (a later
  item starts a new list). Multi-paragraph items do not
  exist yet.
- Ordered lists render as `ol` from 1 regardless of the
  written marker or number; bullets render as `ul`.

### 7.6 Inline rules

Inline parsing runs per content line; no construct spans
lines. Per position, in order: escapes first, then code
spans, images, links, autolinks, and emphasis, with
unmatched syntax staying literal.

- Escapes: backslash plus ASCII punctuation yields the
  punctuation; a backslash before anything else stays
  literal.
- Code spans: equal-length backtick runs delimit raw
  content (no escapes or emphasis inside). Unmatched runs
  stay literal.
- Links: `[label](href)`, `[label](<href>)`, and
  `[label](href "title")`; the title is parsed and then
  dropped. Labels containing `[` or a line break do not
  match; matching labels parse inline otherwise
  (emphasis and code spans, never nested links). Empty
  targets stay literal.
- Images: `![label](href)` with a non-empty href; `alt`
  is the raw label. Empty hrefs stay literal.
- Autolinks: `<scheme:rest>` where the scheme is a letter
  followed by letters, digits, `+`, `.`, or `-`, and the
  rest has no `<>` or whitespace. Anything else in angle
  brackets stays literal: raw HTML is not recognized.
- Emphasis: `**` / `__` strong, `*` / `_` emphasis, and
  (GFM only) `~~` strikethrough. Single `_` honors word
  boundaries on both edges: an opener after, or a closer
  before, an alphanumeric stays literal. `__` skips only
  closers before an alphanumeric; its opener is
  unguarded. `*`, `**`, and `~~` have no word rules at
  all, which diverges from CommonMark flanking (`a*b*c`
  and `a__b__` emphasize here). Empty content and
  unmatched markers stay literal.
- Hard breaks: two trailing spaces emit `br`, in
  paragraph lines only. Headings, quotes, and list items
  join or keep lines without break processing.

### 7.7 Known gaps

The following are specified current behavior, not bugs
to fix ad hoc. Each is future work with the exact rule
to replace:

- Setext headings are not recognized: `para` + `---`
  yields a paragraph plus a rule, and `===` joins or
  forms paragraph text.
- Under GFM, a pipe line after paragraph text commits
  the paragraph first, so a delimiter-less pipe line
  splits rather than joins the paragraph (CommonMark
  joins them correctly).
- `*`/`**` (and the `__` opener) ignore word
  boundaries (§7.6); full flanking rules are future
  work.
- No lazy continuation for quotes or lists; no
  multi-paragraph quotes or items.
- No task lists, bare-URL autolinking, footnotes, or
  raw HTML passthrough (see also the README MVP
  limitations, which track user-visible scope).
- Link and image targets are unsanitized (§4.7).

## 8. DOM targets

### 8.1 Selection

`createDOMTarget({ document, container, raf })` renders
into an externally provided container node. Without
`raf`, updates apply synchronously through `DOMTarget`;
with one, they batch on animation frames through
`AnimatedDOMTarget`, landing once per frame instead of
once per write.

### 8.2 DOM shim

The `DOMNodeLike` / `DOMDocumentLike` / `RAF` interfaces
belong to the built-in DOM targets, not to the main
contracts: they describe caller-provided DOMs (a real
browser document or a simulated one such as linkedom).
Custom `HTMLTarget` implementations MUST NOT use these
types.

### 8.3 Synchronous target

- Every call applies to the DOM before returning, in
  call order.
- `batch` runs its function directly.
- `flush` is a no-op returning `undefined`.

### 8.4 Frame-batched target

- Ids mint synchronously and validate synchronously:
  unknown ids throw at call time, before anything is
  queued.
- Attribute support is probed once at construction (via
  `createElement("div").setAttribute`), so attributed
  creation on a DOM without `setAttribute` throws
  eagerly at call time instead of when the frame runs.
- Deferred application MUST snapshot per-call inputs
  (attrs objects) at call time.
- Updates apply in call order when the frame runs, and
  a single scheduled frame carries everything queued
  between frames. The load-bearing invariant is sync
  validation plus in-order application: any id an
  applied op resolves was valid when its call ran, so
  resolution at apply time cannot fail on well-formed
  queues. Contributors MUST preserve it.
- Retirement takes effect in the sync graph at call
  time (later calls with retired ids throw
  immediately); node-map cleanup rides along when the
  frame applies.
- `batch` runs its function directly: frames already
  coalesce everything queued between them, and a
  synchronous function cannot straddle a frame.
- `flush` resolves after the next frame carrying
  updates, or immediately — without scheduling a frame
  — when idle.

## 9. Utilities

- `getRuntime` checks `Bun` first, then `Deno`, then
  Node's `process.versions`, then browser globals,
  returning `"unknown"` when none match. Order matters
  because Bun and Deno expose Node-compatible globals:
  the native brand MUST always win over the
  compatibility layer.
- `escapeHTML` delegates to `Bun.escapeHTML` when it is
  a function, else a bundled fallback with byte-identical
  output. Exactly `&`, `<`, `>`, `"`, and `'` escape
  (to `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#x27;`), so
  serialized output never depends on the producing
  runtime. It also covers double-quoted attribute
  values; no separate escaper exists.
- `appendMany` is a pure loop over `appendEmpty`: one
  element per count with shared attributes, ids in
  order, nothing for zero or negative counts. A
  per-target fast path MAY be added compatibly later;
  no renderer may depend on one existing.
- Smart-utility rule: every utility MUST audit for a
  faster platform built-in, use it when present, and
  fall back to a bundled implementation with identical
  output — following the `getRuntime` order. Where no
  builtin exists, a single implementation stands, and a
  builtin with different semantics (for example
  `crypto.randomUUID` where sequential ids are
  required) MUST NOT be substituted.

## 10. Error catalog

| Error | Thrown by | Condition | Timing | Carries |
|---|---|---|---|---|
| `UnknownNodeError` | targets | id never minted or already retired (§3.5) | synchronous, always | `nodeId` |
| `UnsupportedAttributesError` | DOM targets | non-empty attrs where `setAttribute` is missing | synchronous, always | `tag`, `attributes[]` |
| `TypeError` (native) | targets | `prepend*` with a `null` parent | synchronous | message only |
| `TypeError` (native) | stream | non-string chunk | surfaces as a write rejection | message only |

Further rules:

- Platform errors pass through: post-close writes reject
  with the native closed-stream error (§5.3), and
  underlying-DOM errors (for example invalid tag names)
  propagate unwrapped (§3.2).
- No other errors exist in these contracts: no
  hierarchy, detached-node, move, capabilities, or
  closed-stream errors. Do not add one without a
  prototype against real integrations showing a misuse
  it — and only it — can report.
- Error messages are asserted by tests and SHOULD NOT
  change gratuitously; treat them as stable.

## 11. Public surface and layout

- `src/index.ts` is the entire public API and the only
  entry point (the package map and the build config
  point at it alone). Nothing else is importable.
- Layout: `api/<name>.ts` holds one main contract
  (`target`, `renderer`, `stream`); the plural
  directories hold what implements or composes it
  (`targets/`, `renderers/`, `streams/`); top-level
  `utils.ts` holds shared runtime infrastructure.
- Utilities are organized by consumer, for third-party
  implementers rather than end users: target helpers
  live in `targets/utils.ts`; renderer helpers will
  live in `renderers/utils.ts` once the first one
  exists (no renderer utility has been needed yet, so
  the module does not exist).
- Public modules sit at the top of each directory;
  private ones live in `internal/` and MUST NOT be
  exported from the barrel. Internal modules MAY import
  siblings within their area; cross-area internal
  imports SHOULD go through the public contracts.
- Naming: factories are `createX` taking one options
  object (`XOptions`); errors are `XError` carrying
  their context as fields; renderer configs are `<Name>
  RendererConfig` and OPTIONAL with empty defaults.
  Private class members use `#` (runtime-enforced);
  `protected` members keep the `_` prefix, since `#`
  cannot cross the base/subclass boundary.

## 12. Conformance and testing

- Gate: `npm run check` (typecheck + build + test),
  mirrored by CI. The toolchain needs Node 22+; the
  published package runs on Node 18+.
- Fixtures live in `tests/helpers.ts`: linkedom DOMs
  (`makeTestDom`, `makeTestDocument`), a controllable
  frame scheduler (`makeTestRaf`), and stream drivers
  (`writeAll`, `chunkStream`). Behavior tests assert
  serialized HTML, never internals.
- New or changed target implementations MUST satisfy
  §3 in full — including the error table on every
  id-taking call, twin equivalence (§3.2), and eager
  validation — following the dual-target pattern
  (sync plus animated) in `tests/targets.test.ts`.
- Stream and renderer changes MUST preserve
  chunking-invariance: identical output however chunks
  split lines, from whole-document chunks down to
  single-line writes.
- Parser changes MUST preserve the holdback property
  (§7.3): the trailing block is never committed before
  more input or `flush`. Assert it with mid-stream HTML
  reads, not just final output.
- No test may depend on post-throw output shape, only
  on the wedge (§5.4).

## 13. Deliberately absent and open questions

Removed or rejected — do not reintroduce without new
evidence overturning the rationale:

- Retargeting (`setTarget`): removed as confusing and
  DOM-model-specific; reuse buys nothing over fresh
  instances (§2).
- Closed-stream error: removed; post-close `setConfig`
  is vacuously satisfied, with no invariant to uphold
  (§5.5).
- Detached nodes, moves, and their errors: removed
  with the create/attach split (§3.1).
- `insertBefore` / positional ops, `prependText`: no
  user exists.
- Capabilities query: eager throws cover the single
  case (attribute support, §3.9).
- Renderer metadata channel (titles, TOC, link lists):
  no user exists.
- Abstract target base class: rejected; the
  commit-per-call contract is small enough that each
  target owns its bookkeeping, and id management stays
  fully target-owned.
- `commit(fn)` naming: renamed to `batch` — `commit`
  misled toward `flush` durability, while
  `transaction`/`atomic` wrongly implied rollback.

Open — needs design plus pilots before finalizing:

- A built-in string/collector target.
- Extensions: decoration hooks first, then syntax
  rules piloted against real constructs (spoiler,
  accordion) — hooks alone cannot add syntax.
- Integrated sanitizer: helper-first, then wired
  into the built-ins (§4.7).
- Full CommonMark / GFM coverage, closing the §7.7
  gaps in sliceable pieces.

Roadmap tracking lives in README; this section
records the API-relevant state, not the schedule.
