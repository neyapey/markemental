# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/neyapey/markemental/compare/v0.7.1...HEAD
[0.7.1]: https://github.com/neyapey/markemental/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/neyapey/markemental/compare/v0.6.0...v0.7.0
