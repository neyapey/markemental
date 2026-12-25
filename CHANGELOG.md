# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.8.1] - 2026-12-25

### Changed

- Improved emphasis resolution performance: emphasis inside a single large block now renders in linear time instead of quadratic time. Rendering behavior and public API are unchanged.
- Improved inline scanning performance for long text blocks: special characters are scanned directly, and GFM blocks without autolink hints skip extended-autolink boundary scanning. Rendering behavior and public API are unchanged.

## [0.8.0] - 2026-12-25

### Added

- GFM task list items: a list item's first paragraph starting with `[ ]`, `[x]`, or `[X]` (plus whitespace) renders a disabled checkbox in that paragraph, tight or loose, including nested lists and forward-reference corrections.
- GFM extended autolinks: bare `www.` domains, `http:`/`https:` URLs, email addresses, and `mailto:`/`xmpp:` protocols now link under the GFM autolink boundary and path-validation rules.
- GFM spec conformance suite: all 677 GFM 0.29 examples run under whole, per-line, and split writes, with raw HTML, disallowed-tag filter, and non-allowlisted schemes pinned as known deviations; pre-extension autolink examples stay pinned as overrides.

### Changed

- **BREAKING:** GFM tables now match GFM 0.29: header and delimiter rows must have the same cell count, escaped pipes stay in cells and decode to `|`, excess body cells are ignored, and `tbody` is emitted only when body rows exist. Tables work inside containers, and a pipe line after paragraph text stays paragraph text unless a delimiter commits the table.
- **BREAKING:** GFM strikethrough now accepts one or two tildes as `<del>`; runs of three or more tildes stay literal, and the grammar is resolved with emphasis-style flanking and equal-length pairing.
- **BREAKING:** `mailto:` is now an allowed link destination in both flavors (unblocking CommonMark email autolinks), and GFM additionally allows `xmpp:` destinations and protocol autolinks; other non-allowlisted schemes still stay literal.
- Improved GFM parser performance: prose no longer scans for table pipes, extended-autolink scanning is bounded and allocation-light, and email/protocol post-processing is skipped for blocks without `@`. CommonMark parser behavior and speed remain unchanged.

## [0.7.1] - 2026-12-20

### Changed

- Improved CommonMark renderer performance with faster inline scanning, plain-text fast paths, and lower-allocation URL, label, and code-span handling. Rendering behavior and public API are unchanged.

## [0.7.0] - 2026-12-20

### Added

- Full CommonMark block and inline coverage in the CommonMark renderer: setext headings, reference links and images, fenced code with info strings, indented code, lazy quote continuation, multi-block list items with tight and loose rendering, emphasis with flanking rules, multi-line code spans, autolinks, entities, and hard and soft breaks. Raw HTML is escaped rather than passed through.
- Spec conformance suite: all 652 CommonMark spec examples run under whole, per-line, and split writes, with the 72 raw-HTML examples and 7 non-allowlisted-scheme examples pinned as known deviations.

### Changed

- **BREAKING:** `NodeId` is now a numeric target id (`number`) instead of a string; `UnknownNodeError.nodeId` is numeric as well, and custom targets must mint numeric ids. Built-in DOM targets mint sequential numbers and use dense arrays internally.
- **BREAKING:** soft breaks now render as newlines instead of spaces.
- **BREAKING:** lists now span blank lines as one loose list instead of splitting into separate lists.
- **BREAKING:** finished blocks (headings, rules, closed fences) now render as they arrive instead of waiting for the next block; only blocks that can still grow hold back.

### Security

- Link and image destinations now allow only `http:`, `https:`, paths, queries, and fragments; other schemes stay literal text until the sanitizer supports them.

## [0.6.0] - 2026-12-12

Baseline: this changelog starts at the current version. Earlier changes are not reconstructed here; see the git history.

[Unreleased]: https://github.com/neyapey/markemental/compare/v0.8.1...HEAD
[0.8.1]: https://github.com/neyapey/markemental/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/neyapey/markemental/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/neyapey/markemental/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/neyapey/markemental/compare/v0.6.0...v0.7.0
