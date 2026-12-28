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
- Ids MUST be unique numbers within one target instance.
  Cross-target uniqueness is NOT required.
- Built-in targets mint sequential positive integers.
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

Renderers hand targets decoded text and attribute values, not
HTML source. Built-in DOM targets use `createElement`,
`createTextNode`, and `setAttribute` directly. A custom target
that serializes to HTML MUST escape both text and every
attribute value (for example with the public `escapeHTML`
helper); concatenating decoded values into HTML is unsafe
because entity-encoded inputs can re-parse as active markup.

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
The built-in renderers hold back open blocks (§7.3) and
correct two bounded cases in place: tight lists replay
loose, and blocks with unresolved references re-resolve
when definitions arrive. Wider speculation stays an
opt-in strategy for custom renderers, not the default.

### 4.7 Sanitization duty

Sanitization is the renderer's job and is integrated into
parsing: raw HTML tokens and link/image destinations are
filtered as they are recognized, before calling the target,
which never filters (§3.8). There is no separate sanitizer
pass over rendered output.

Each built-in renderer config carries `sanitizer`:
`{ mode?: "sanitize" | "escape" | "bypass"; allow?: Record<string,
readonly string[] | true>; allowUnsafeHtml?: boolean }`. Mode
defaults to `"sanitize"` and `allowUnsafeHtml` defaults to `false`:

- `"sanitize"`: raw HTML is tokenized and filtered. Tags and
  attributes the markdown renderer itself emits are always
  allowed; other tags and attributes are opt-in through
  `allow`. The special `allow["*"]` entry lists attributes
  allowed on every allowed tag (for example `class`),
  still subject to URL checking for URL-bearing attributes.
  The dangerous raw-text tags (`script`, `style`, `textarea`,
  `title`, `xmp`, `iframe`, `noembed`, `noframes`,
  `plaintext`) and the unsafe attributes event handlers
  (`on*`), `style`, and `srcdoc` are never enabled through
  `allow` unless `allowUnsafeHtml: true`: otherwise such entries
  are ignored. With `allowUnsafeHtml: true`, those entries apply
  like any other `allow` entry, for callers that trust their
  input. A disallowed tag is
  dropped while its content stays (except the dangerous
  raw-text tags, whose content is dropped too). Comments,
  processing instructions, declarations, and CDATA are
  unrepresentable in the element target and are dropped.
  URL attributes (`href`, `src`, `action`, `formaction`,
  `poster`, `background`, `cite`, `xlink:href`, `data`,
  `longdesc`, `manifest`, `usemap`, `profile`, `icon`,
  `codebase`, `classid`, `srcset`, `imagesrcset`, `ping`, and
  `archive`) pass an allowlist of safe schemes (schemeless
  paths, queries, and fragments plus `http:`, `https:`,
  `mailto:`, `tel:`, `sms:`, `ftp:`, `ftps:`, `irc:`, `ircs:`,
  `xmpp:`, `matrix:`, `magnet:`, `webcal:`); every candidate
  of list-valued `srcset`/`imagesrcset` and every entry of
  `ping`/`archive` is checked, and scheme detection is
  defensive against entity and control obfuscation. Markdown
  link and image destinations use the same allowlist in this
  mode.
- `"escape"`: preserves the previous behavior — raw HTML is
  not recognized and stays literal text, and destinations use
  the legacy allowlist (§7.6).
- `"bypass"`: raw HTML tags and attributes pass through
  unfiltered (comments, processing instructions,
  declarations, and CDATA are still dropped as
  unrepresentable), and URL scheme filtering is skipped for
  both raw HTML and markdown destinations.

`CommonMarkRendererConfig` and `GFMRendererConfig` are
independent config types; both carry the shared
`SanitizerConfig` shape. Sanitizer decisions live in one
internal policy module (§11).

Sanitization is tag/attribute-name- and scheme-based, and
`allow` is trusted configuration. The default allowlist is
not a general HTML sanitizer: opting into `id` or `name`
permits DOM clobbering, other opted-in tags or attributes can
still enable UI redress, navigation, or network requests,
and `http:`/`https:` destinations are allowed by design.
`allowUnsafeHtml: true` removes the guard on dangerous tags and
unsafe attributes and is only for trusted input. `bypass`
disables filtering entirely. Output safety relies on the
target applying decoded values through DOM APIs or escaping
them (§3.8).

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
internal helpers through composition only
(`FragmentApplier`, block and inline matchers, text
helpers). A new flavor MUST follow the same shape: its
own renderer plus its own state, reusing helpers without
inheriting flavor code.

### 6.2 Flavor delta

GFM is CommonMark blocks and inlines plus tables (§6.3),
task list items (§6.4), strikethrough (§6.5), and extended
autolinks (§6.6). Under CommonMark, table syntax and task
markers stay plain paragraph text, `~` stays literal, and
bare URLs, emails, and mailto:/xmpp: protocols are not
autolinked.

### 6.3 Tables

- A table commits at the delimiter row: the preceding pipe
  line is held as a header candidate (§7.3), and falls back
  to paragraph text — joining an open paragraph — when the
  next line is not a valid delimiter for the same width.
- Header and delimiter rows MUST have the same cell count.
  Delimiter cells contain only hyphens with optional leading
  and/or trailing colons; otherwise no table forms.
- Escaped pipes (`\|`) stay inside cells and decode to `|`,
  including inside code and strong spans.
- After the commit, the header renders immediately and
  body rows stream one at a time. `tbody` is created with
  the first body row and omitted when a table has no body
  rows.
- Column widths come from the header row: short rows are
  padded with empty cells, and extra cells on wide rows are
  ignored.
- Delimiter cells set column alignment (`:` edges → left,
  right, center); columns without alignment carry no
  attribute. Header cells render as `th`, body cells as
  `td`, and alignment applies to both.
- Tables participate in containers (quotes, lists, items)
  like other leaf blocks, and end on a blank line, another
  block-level start, container close, or flush.

### 6.4 Task list items

A GFM list item whose first block is a paragraph beginning
with a task marker renders a disabled checkbox at the start
of that paragraph's content. A marker is optional spaces,
`[`, a whitespace character or `x`/`X`, `]`, followed by
whitespace; whitespace marks it unchecked, `x`/`X` marks it
checked (`checked=""` plus `disabled=""` and
`type="checkbox"`). Markers in ordinary paragraphs, after
another block in the item, or under CommonMark stay literal.

### 6.5 Strikethrough

GFM strikethrough wraps text in a matching pair of one or
two tildes (`~` or `~~`), rendered as `del`. Tilde runs use
the same flanking rules as `*`, only equal-length runs pair,
and runs of three or more tildes stay literal. Strikethrough
never renders `em` or `strong`. Under CommonMark `~` stays
literal.

### 6.6 Extended autolinks

GFM recognizes bare autolinks in text in addition to angle
autolinks: `www.` plus a valid domain links to `http://…`,
`http:`/`https:` URLs link directly, bare emails link via
`mailto:`, and `mailto:`/`xmpp:` protocol forms link as
written. They are recognized at the start of a line/block or
after whitespace or `*`, `_`, `~`, `(`, but not in code
spans, link destinations/labels, or existing link subtrees.
Domain and path validation follows GFM 0.29: valid domains
have at least one period and no underscore in their last two
segments; paths stop at whitespace or `<`, trim trailing
`? ! . , : * _ ~` and unmatched `)`, and exclude an
entity-like `&…;` suffix. Emails use alphanumeric/`._+-`
local parts, dot-separated alphanumeric/`-_` domains with at
least one period and no trailing `-`/`_`; trailing `.` is
excluded. `xmpp:` may include a `/resource` of alphanumeric,
`@`, and `.` characters; mailto trailing `/` and further
xmpp slashes stay literal.

## 7. Incremental parsing internals

The built-in renderers parse line-driven: the public
interface consumes lines (§4.2), and an internal state
machine turns them into fragments (§7.2) applied to the
target. Third-party renderers are free to parse however
they want; this section binds the built-ins and anyone
extending them.

### 7.1 States and line precedence

- `BlockParserState` is the shared base. `CommonMarkState`
  inherits it unchanged; `GFMState` adds tables and task
  list marker recognition. GFM inline parsing enables
  strikethrough and extended autolinks through the inline
  options; CommonMark keeps them literal.
- The state holds a container stack (quotes, lists with
  their items), at most one open leaf (paragraph, code,
  fence, HTML block, or reference candidate), and defined
  references.
- Base precedence per line: an open fence consumes the
  line first; otherwise open containers match outer to
  inner, then a blank remainder takes the blank path, an
  unmatched remainder either continues the open paragraph
  lazily or closes and reprocesses, and a fully matched
  remainder opens blocks.
- GFM precedence per line: an open fence, then an open
  table row after container matching, then the base order,
  with a pending header candidate decided before
  classification.
- Classification order for a fresh remainder: quote
  opener, ATX heading, fence opener, HTML block opener
  (types 1–6 interrupt a paragraph; type 7 only when no
  paragraph is open; disabled in `escape` mode), setext
  underline by an open paragraph, rule, list item,
  reference start, indented code, otherwise paragraph text.
  A GFM pipe line becomes a held table header candidate
  (on its own or as the trailing line of an open paragraph);
  CommonMark treats it as paragraph text. Order matters:
  `- - -` is a rule, not a list, because rules are tested
  first.
- Sibling items resolve during container matching, so a
  same-list marker reopens the item whatever follows it;
  deeper same-list markers nest instead (§7.5).

### 7.2 Fragments

The parser emits structural pieces in document order:

- Whole leaf blocks (paragraphs, headings, fences, code,
  rules) arrive as single `block` fragments once
  complete, carrying parsed `Block` values, not source.
  A paragraph block carries its task marker state (§6.4)
  when GFM detected one.
- Containers stream: `quoteStart` / `quoteEnd`,
  `listStart` (ordered-ness and start number) /
  `listEnd`, one `itemStart` / `itemEnd` per item.
- `listLoose` flips the innermost open list from tight
  to loose. Sibling flips emit after the old item
  closes, so the flipping list itself is on top; new
  block flips emit with the open item on top.
- `refDef` announces a reference label (first definition
  wins); blocks rendered before it re-resolve.
- Tables stream as parsed fragments: `tableHead` carries
  header cells plus alignments, each `tableRow` carries
  parsed cells, and `tableEnd` closes the table. Only the
  GFM state emits those; the CommonMark state never does.

### 7.3 Buffering and holdback

- Open leaves hold back: paragraph, indented code, and
  fence text never render before the leaf completes,
  and open containers never render their close before
  it arrives.
- Complete atomic blocks commit on their completing
  line: ATX headings, rules, setext headings once the
  underline arrives, and fences once closed. Only
  blocks that can still grow hold back, so finished
  blocks paint as they arrive.
- Two bounded corrections replay committed output in
  place (§4.6): a list committed tight replays loose
  when `listLoose` arrives, and blocks rendered with
  unresolved references re-resolve when `refDef`
  arrives. Final output always equals a non-streaming
  render: chunking changes timing, never content (§12).
- A blank line closes open leaves, ends quotes it does
  not reach, and spares lists: items stay open and
  note the blank for looseness, while an item still
  empty strands as abandoned, rejoinable only by a
  sibling marker.
- Under GFM, a pipe line stays held as paragraph text
  until the next line proves a table header by matching
  the delimiter width. A disproved candidate remains in
  the open paragraph; a proved one commits `tableHead`
  immediately, body rows commit one at a time as they
  arrive, and `tbody` appears with the first body row.
  Blank lines, another block-level start, container close,
  and flush close the table first.
- `flush` closes every open context in order — open
  leaf, then open containers innermost out — and
  settles the target. An unclosed fence at flush
  renders as a fence with the content seen so far.
  Under GFM, a pending header candidate stays paragraph
  text and an open table closes first.

### 7.4 Leaf block rules

- ATX headings: 1–6 `#` with up to 3 columns indent,
  followed by whitespace or end of line; a closing
  hash run preceded by whitespace is stripped. Seven
  or more hashes, or `#` without a following space,
  is paragraph text.
- Setext headings: a `=` (level 1) or `-` (level 2)
  underline converts the open paragraph; without one
  it is paragraph text, and `-` lines that also rule
  or list take those shapes first (§7.1).
- Rules: three or more of one of `*`, `-`, `_`, with
  only spaces and tabs around, up to 3 indent.
- Fences: an opener is 3+ backticks or tildes with up
  to 3 indent; a backtick info string holding a
  backtick matches nothing. Content strips up to the
  opener's indent. A closer is a same-character run at
  least as long with only trailing whitespace.
  Unclosed fences end at the container or document
  end; unmatched lines never continue a fence lazily.
- Indented code: 4+ columns where no paragraph is
  open; blank lines inside join the block (trailing
  ones drop); a line under 4 columns ends it.
- Paragraphs absorb text lines until a blank line, an
  interrupting block, or container end. A plain line
  that matches no opener continues the open paragraph
  even across unmatched containers (lazy), unless the
  line is blank, indented code, or opens a fence,
  heading, rule, quote, or list item. Under GFM, a pipe
  line stays in the paragraph until a delimiter proves
  it a table header (§6.3).
- Reference definitions: `[label]:`, a destination
  (`<...>` or bare), and an optional title on
  following lines with no blank between; the first
  definition of a label wins and emits `refDef`.
  Failed candidates fall back to paragraph text.
- HTML blocks (CommonMark §4.6 types 1–7) are recognized
  in `sanitize` and `bypass` modes; in `escape` mode
  tag-looking lines stay paragraph text. Types 1–5 end on
  their closing pattern (`</script>`/`</pre>`/`</style>`/
  `</textarea>`, `-->`, `?>`, `>`, `]]>`); types 6–7 end at
  a blank line or an unmatched container. Type 7 requires a
  complete tag alone on the line and cannot interrupt a
  paragraph. Block content is raw HTML (no markdown parsing)
  and is held back until the block completes. Unmatched
  containers end the block like fences.

Output mapping: heading → `h1`–`h6`, paragraph → `p`,
fence and code → `pre` > `code` (plus
`language-<info>` on fenced code when present),
rule → `hr`.

### 7.5 Container rules

- Quotes: up to 3 columns indent, `>` plus one optional
  space column. Quote lines merge; a line without the
  marker ends the quote unless it lazily continues the
  open paragraph (§7.4). A blank line without the
  marker ends the quote; one with it ends only the
  paragraph. Quotes render as `blockquote`.
- List markers: bullets `-`, `+`, `*`, or 1–9 digits
  with `.` / `)`, up to 3 indent, followed by
  whitespace or end of line. Item content indents past
  the marker: marker width plus following spaces (1–4;
  5+ or end of line starts one past the marker).
- Nesting: a same-type marker opens a sibling when its
  item is unmatched, whatever the marker indent; when
  the item matched, the marker nests a new list.
- Interruption: a fresh bullet always interrupts a
  paragraph; a fresh ordered marker only from 1; an
  empty item or a non-1 ordered marker never does.
  These guards apply at the paragraph's own level:
  past unmatched containers every marker starts
  fresh.
- An empty item holds no leaf; content at its indent
  still joins it until a blank strands it (§7.3).
- GFM task markers are recognized when an item's first
  paragraph opens (§6.4): optional leading spaces and the
  `[ ]`/`[x]`/`[X]` marker plus following whitespace are
  handled before line joining, checkbox state rides on
  the paragraph block, and later paragraphs never qualify.
- A list is loose when a blank separates two of its
  blocks: sibling items across a blank, or a second
  block after a blank inside one item. Loose items
  wrap paragraphs in `p`; tight items keep them bare.
  Ordered lists carry `start` when it is not 1.

### 7.6 Inline rules

Inline parsing runs over each block's joined lines, so
constructs may span line endings. Per position, in
order: backslash escapes, code spans, emphasis runs
(recorded, resolved after links), brackets, autolinks,
entities, and breaks, with unmatched syntax staying
literal.

- Escapes: backslash plus ASCII punctuation yields the
  punctuation; before a line ending it yields a hard
  break; otherwise the backslash stays literal.
- Entities: named references from the vendored HTML table
  (§11) plus decimal and hexadecimal numeric references,
  each requiring `;`. Unknown names stay literal.
- Code spans: equal-length backtick runs delimit raw
  content (no escapes or emphasis inside); line endings
  fold to spaces, and one surrounding space pair strips
  when the content is not all spaces. Unmatched runs
  stay literal.
- Emphasis: `*`/`**` and `_`/`__` by CommonMark
  flanking: `*` opens left-flanking and closes
  right-flanking; `_` additionally refuses intra-word
  openers and closers; odd matches (a both-flanking run
  with lengths summing to a multiple of 3) never form.
  GFM adds `~`/`~~` with the same flanking rules; only
  equal-length runs pair, produce `del` rather than
  `em`/`strong`, and runs of 3+ stay literal (§6.5).
  Runs resolve inside out in separate delimiter classes;
  unmatched markers stay literal.
- Links: `[text](dest)`, `[text](<dest>)`, and titled
  forms; reference `[text][label]`, collapsed
  `[text][]`, and shortcut `[text]` against §7.4
  definitions. Links never nest; images may contain
  them. A link whose label is undefined stays literal
  and re-resolves if its definition arrives later
  (§7.3). Destinations are checked by the sanitizer mode
  (§4.7): `sanitize` uses the safe-scheme allowlist,
  `escape` keeps the legacy `http:`/`https:`/`mailto:` plus
  GFM `xmpp:` allowlist, and `bypass` skips scheme checks;
  schemeless paths, queries, and fragments always pass.
  Disallowed destinations keep their children without the
  anchor.
- Images: `![alt](dest)` forms matching links; `alt`
  is the plain label text. The destination policy
  matches links; disallowed images keep their alt
  text.
- Autolinks: `<scheme:...>` (2–32 character scheme)
  links when the sanitizer allows the scheme; email
  `<user@host>` forms link via `mailto:`; other
  angle-bracket forms stay literal (§7.7).
- Raw HTML (inline): in `sanitize` and `bypass` modes,
  open tags, closing tags, comments, processing
  instructions, declarations, and CDATA sections are
  recognized at `<` before autolinks. Allowed tags and
  attributes become element nodes during parsing;
  disallowed tags are dropped (raw-text tags drop their
  content too), and comments/PI/declarations/CDATA are
  dropped as unrepresentable. `escape` mode keeps the
  previous behavior: only autolinks are recognized and
  other tag shapes stay literal text.
- Extended autolinks (GFM): bare `www.` domains, `http:`
  and `https:` URLs, emails, and `mailto:`/`xmpp:`
  protocols follow §6.6. Boundary checks run against the
  source character before the start; URL spans consume
  paths across emphasis punctuation; email and protocol
  forms post-process consolidated text nodes while
  skipping link subtrees. They never form inside code
  spans, escapes, or link destinations, and CommonMark
  never recognizes them.
- Breaks: two trailing spaces or a backslash before a
  line ending emits `br`; other line endings emit a
  soft break (newline). Headings strip trailing
  spaces without break processing.

### 7.7 Known gaps

The following are specified current behavior, not bugs
to fix ad hoc. Each is future work with the exact rule
to replace:

- Under the default `sanitize` mode, raw HTML survives only
  for tags and attributes in the markdown-tag allowlist or
  opted in through `allow`. Unlisted tags are stripped while
  keeping their text (raw-text tags drop their content), and
  unlisted attributes are dropped. Comments, processing
  instructions, declarations, and CDATA are unrepresentable in
  the element target and are dropped in `sanitize` and
  `bypass` modes. Malformed or cross-construct raw HTML can
  also produce a different tree than a browser's full HTML
  parser (the target has no comments or raw-HTML nodes). The
  conformance suites pin the remaining affected examples
  (§12).
- Scheme handling in `sanitize` mode is an allowlist:
  `http:`, `https:`, `mailto:`, `tel:`, `sms:`, `ftp:`,
  `ftps:`, `irc:`, `ircs:`, `xmpp:`, `matrix:`, `magnet:`,
  and `webcal:`, plus schemeless paths, queries, and
  fragments; other schemes stay literal (§7.6). The suites
  pin the remaining exotic-scheme examples (§12).
- Footnoting is not implemented: footnotes are a GitHub
  extension outside GFM 0.29 and stay literal text.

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
  `crypto.randomUUID` where sequential numeric ids
  are required) MUST NOT be substituted.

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
- Built-in sanitization policy lives in one internal
  module, `renderers/internal/sanitizer.ts`: normalized
  `SanitizerPolicy` creation, the markdown-tag and attribute
  allowlists, URL destination cleaning (`cleanUrl`), legacy
  scheme checks (`isAllowedUrl`), safe-scheme checks, and HTML
  attribute filtering helpers. Raw HTML scanning/tokenization
  lives in `renderers/internal/html.ts`. Public sanitizer
  config types (`SanitizerConfig`, `SanitizerMode`,
  `SanitizerAllow`) are exported from the barrel and shared by
  both independent renderer config interfaces.
- Generated parser data tables
  (`src/renderers/internal/parser/entities.ts` for the
  WHATWG named-entity list and `unicode-tables.ts` for
  UCD `UnicodeData.txt` punctuation and whitespace,
  Unicode 16.0) are vendored and MUST NOT be edited by
  hand. Regenerate them with `scripts/gen-tables.mjs`,
  which reads the two source files from `scripts/` when
  they are fetched there; the script lives outside `src/`
  and is not part of the published package.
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
  (§7.3): open blocks never commit before more input
  or `flush`, while complete atomic blocks commit on
  arrival. GFM table headers hold until a delimiter
  proves them, task checkboxes and `tbody` appear only
  when their content arrives, and rows commit one at a
  time. Assert it with mid-stream HTML reads, not just
  final output.
- CommonMark conformance: `tests/spec-conformance`
  runs the 652 spec examples under whole, per-line,
  and split writes. Examples that diverge only because the
  default sanitizer strips unallowed raw HTML, drops
  unrepresentable nodes, or rejects non-allowlisted schemes
  stay pinned (§7.7); the suite fails if a pin starts
  matching.
- GFM conformance: `tests/gfm-conformance` runs the 677
  GFM 0.29 spec examples under the same three chunkings.
  Raw HTML, disallowed-tag filter, and non-allowlisted
  scheme deviations stay pinned (§7.7); pre-extension
  autolink examples stay pinned as overrides because
  GFM's autolink extension changes them. The suite fails
  if a pin starts matching.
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
- `innerHTML` / `appendHTML` (raw-source HTML insertion) on
  `HTMLTarget`: not planned. They cannot return a node id,
  and accepting unvalidated or broken HTML would force the
  renderer to parse/validate it anyway while leaving opaque,
  untracked subtrees outside the id lifecycle (§3.5) and
  undermining target portability. Raw-output concerns for
  string serialization belong in the string-target design.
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

- A built-in string/collector target (SSR); its raw-HTML
  handling and escaping rules still need design and pilots.
- Extensions: decoration hooks first, then syntax
  rules piloted against real constructs (spoiler,
  accordion) — hooks alone cannot add syntax.
- Footnotes (a GitHub extension outside GFM 0.29):
  syntax and rendering undecided.

Roadmap tracking lives in README; this section
records the API-relevant state, not the schedule.
