/**
 * Tab-aware position in a source line: a UTF-16 offset, a visual column
 * (tab stops every 4), and the virtual spaces left when a tab was only
 * partly consumed by indentation.
 */
export interface ScanState {
  /** Offset into the line; at a tab while `tabFill` is nonzero. */
  offset: number;
  /** Visual column of `offset`. */
  column: number;
  /** Virtual spaces remaining from a partly consumed tab. */
  tabFill: number;
}

/**
 * A scan positioned at the start of a line.
 *
 * @returns A fresh scan state.
 */
export function startScan(): ScanState {
  return { offset: 0, column: 0, tabFill: 0 };
}

/**
 * Copy a scan state.
 *
 * @param s - State to copy.
 * @returns An independent copy.
 */
export function cloneScan(s: ScanState): ScanState {
  return { offset: s.offset, column: s.column, tabFill: s.tabFill };
}

/**
 * Measure the indentation columns available from a scan without moving it.
 *
 * @param line - Source line.
 * @param s - Position to measure from.
 * @returns Columns of spaces and tabs before other content.
 */
export function measureIndent(line: string, s: ScanState): number {
  let cols = s.tabFill;
  let offset = s.tabFill > 0 ? s.offset + 1 : s.offset;
  let column = s.column + s.tabFill;
  const len = line.length;
  while (offset < len) {
    const code = line.charCodeAt(offset);
    if (code === 32) {
      cols++;
      offset++;
      column++;
    } else if (code === 9) {
      const width = 4 - (column & 3);
      cols += width;
      offset++;
      column += width;
    } else break;
  }
  return cols;
}

/**
 * Consume exactly `n` columns of indentation, leaving the scan untouched
 * when fewer are available.
 *
 * @param line - Source line.
 * @param s - Position to advance.
 * @param n - Columns to consume.
 * @returns True when `n` columns were consumed.
 */
export function consumeIndent(line: string, s: ScanState, n: number): boolean {
  if (measureIndent(line, s) < n) return false;
  const len = line.length;
  while (n > 0) {
    if (s.tabFill > 0) {
      const take = n < s.tabFill ? n : s.tabFill;
      s.tabFill -= take;
      s.column += take;
      n -= take;
      if (s.tabFill === 0) s.offset++;
    } else if (s.offset < len && line.charCodeAt(s.offset) === 32) {
      s.offset++;
      s.column++;
      n--;
    } else {
      const width = 4 - (s.column & 3);
      if (n >= width) {
        s.offset++;
        s.column += width;
        n -= width;
      } else {
        s.tabFill = width - n;
        s.column += n;
        n = 0;
      }
    }
  }
  return true;
}

/**
 * Consume the whole run of spaces and tabs from a scan.
 *
 * @param line - Source line.
 * @param s - Position to advance past the run.
 * @returns Columns consumed.
 */
export function consumeIndentRun(line: string, s: ScanState): number {
  let cols = 0;
  const len = line.length;
  for (;;) {
    if (s.tabFill > 0) {
      cols += s.tabFill;
      s.column += s.tabFill;
      s.tabFill = 0;
      s.offset++;
    } else if (s.offset < len) {
      const code = line.charCodeAt(s.offset);
      if (code === 32) {
        cols++;
        s.column++;
        s.offset++;
      } else if (code === 9) {
        const width = 4 - (s.column & 3);
        cols += width;
        s.column += width;
        s.offset++;
      } else break;
    } else break;
  }
  return cols;
}

/**
 * The remainder of a line from a scan, materializing a partly consumed
 * tab as spaces.
 *
 * @param line - Source line.
 * @param s - Position to read from.
 * @returns The remainder text.
 */
export function restText(line: string, s: ScanState): string {
  if (s.tabFill > 0) return " ".repeat(s.tabFill) + line.slice(s.offset + 1);
  return line.slice(s.offset);
}

/**
 * Whether a line is blank: empty or only spaces and tabs.
 *
 * @param line - Source line to test.
 * @returns True for blank lines.
 */
export function isBlankLine(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code !== 32 && code !== 9) return false;
  }
  return true;
}

/**
 * Consume a block quote marker (`>` plus one optional space column) at the
 * scan. The scan moves only on success.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns True when a marker was consumed.
 */
export function consumeQuoteMarker(line: string, s: ScanState): boolean {
  const offset = s.offset;
  const column = s.column;
  const tabFill = s.tabFill;
  if (consumeIndentRun(line, s) > 3 || !consumeQuoteMarkerAt(line, s)) {
    s.offset = offset;
    s.column = column;
    s.tabFill = tabFill;
    return false;
  }
  return true;
}

/**
 * Consume a `>` marker from a scan already positioned at the first content
 * column after leading indentation. Moves the scan to the quote content.
 *
 * @param line - Source line.
 * @param probe - Scan after indentation; mutated on success.
 * @returns True when a marker was consumed.
 */
export function consumeQuoteMarkerAt(line: string, probe: ScanState): boolean {
  const len = line.length;
  if (probe.offset >= len || line.charCodeAt(probe.offset) !== 62) return false;
  probe.offset++;
  probe.column++;
  if (probe.offset < len) {
    const next = line.charCodeAt(probe.offset);
    if (next === 32) {
      probe.offset++;
      probe.column++;
    } else if (next === 9) {
      consumeIndent(line, probe, 1);
    }
  }
  return true;
}

/**
 * A list marker with its content geometry.
 */
export interface ListMarker {
  /** Whether the marker is ordered (`1.` / `1)`). */
  ordered: boolean;
  /** Marker character (`-`, `+`, `*`) or delimiter (`.` / `)`) for same-type checks. */
  kind: string;
  /** Start number for ordered markers. */
  start: number;
  /** Columns from the container content start where item content begins. */
  contentIndent: number;
  /** Columns of indentation before the marker. */
  indent: number;
  /** Offset of the marker's first character in the line. */
  startOffset: number;
  /** Scan positioned at the item content. */
  content: ScanState;
  /** True when nothing but whitespace follows the marker. */
  empty: boolean;
}

/**
 * Match a list marker at the scan: up to 3 columns of indentation, a
 * bullet or ordered marker, then whitespace or end of line.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns The marker, or null for non-item lines.
 */
export function matchListMarker(line: string, s: ScanState): ListMarker | null {
  const probe = cloneScan(s);
  const indent = consumeIndentRun(line, probe);
  if (indent > 3) return null;
  return matchListMarkerAt(line, probe, indent);
}

/**
 * Match a list marker from a probe already positioned after indentation.
 *
 * @param line - Source line.
 * @param probe - Scan at the first content column after indentation.
 * @param indent - Columns of indentation consumed into the probe.
 * @returns The marker, or null for non-item lines.
 */
export function matchListMarkerAt(line: string, probe: ScanState, indent: number): ListMarker | null {
  const len = line.length;
  let offset = probe.offset;
  let column = probe.column;
  const startOffset = offset;
  if (offset >= len) return null;
  const firstCode = line.charCodeAt(offset);
  let ordered = false;
  let kind: string;
  let start = 0;
  if (firstCode === 45 || firstCode === 43 || firstCode === 42) {
    kind = line[offset] as string;
    offset++;
    column++;
  } else if (firstCode >= 48 && firstCode <= 57) {
    let digits = 0;
    let value = 0;
    for (;;) {
      if (offset >= len) break;
      const code = line.charCodeAt(offset);
      if (code < 48 || code > 57) break;
      if (digits >= 9) return null;
      value = value * 10 + (code - 48);
      offset++;
      column++;
      digits++;
    }
    if (offset >= len) return null;
    const delim = line.charCodeAt(offset);
    if (delim !== 46 && delim !== 41) return null;
    kind = delim === 46 ? "." : ")";
    offset++;
    column++;
    ordered = true;
    start = value;
  } else return null;
  const markerColumn = indent;
  const width = column - probe.column;
  const afterOffset = offset;
  const afterColumn = column;
  let spaces = 0;
  while (offset < len) {
    const code = line.charCodeAt(offset);
    if (code === 32) {
      spaces++;
      offset++;
      column++;
    } else if (code === 9) {
      const tabWidth = 4 - (column & 3);
      spaces += tabWidth;
      offset++;
      column += tabWidth;
    } else break;
  }
  if (offset >= len) {
    return {
      ordered,
      kind,
      start,
      contentIndent: markerColumn + width + 1,
      indent,
      startOffset,
      content: { offset, column, tabFill: 0 },
      empty: true,
    };
  }
  if (spaces === 0) return null;
  if (spaces >= 5) {
    let contentOffset = afterOffset;
    let contentColumn = afterColumn;
    let contentTabFill = 0;
    if (line.charCodeAt(contentOffset) === 32) {
      contentOffset++;
      contentColumn++;
    } else {
      const tabWidth = 4 - (contentColumn & 3);
      if (tabWidth === 1) {
        contentOffset++;
        contentColumn++;
      } else {
        contentTabFill = tabWidth - 1;
        contentColumn++;
      }
    }
    return {
      ordered,
      kind,
      start,
      contentIndent: markerColumn + width + 1,
      indent,
      startOffset,
      content: { offset: contentOffset, column: contentColumn, tabFill: contentTabFill },
      empty: false,
    };
  }
  return {
    ordered,
    kind,
    start,
    contentIndent: markerColumn + width + spaces,
    indent,
    startOffset,
    content: { offset, column, tabFill: 0 },
    empty: false,
  };
}

/**
 * An ATX heading found on one line.
 */
export interface HeadingMatch {
  /** Heading level (1-6). */
  level: number;
  /** Heading text with closing hashes stripped. */
  text: string;
}

/**
 * Match an ATX heading at the scan.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns The heading, or null for non-heading lines.
 */
export function matchHeading(line: string, s: ScanState): HeadingMatch | null {
  const probe = cloneScan(s);
  if (consumeIndentRun(line, probe) > 3) return null;
  return matchHeadingAt(line, probe.offset);
}

/**
 * Match an ATX heading from a probe already positioned after indentation.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content column.
 * @returns The heading, or null for non-heading lines.
 */
export function matchHeadingAt(line: string, offset: number): HeadingMatch | null {
  const len = line.length;
  let level = 0;
  while (offset < len && line.charCodeAt(offset) === 35) {
    offset++;
    level++;
  }
  if (level === 0 || level > 6) return null;
  if (offset < len) {
    const after = line.charCodeAt(offset);
    if (after !== 32 && after !== 9) return null;
  }
  let text = line.slice(offset).trim();
  let end = text.length;
  while (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code !== 32 && code !== 9) break;
    end--;
  }
  let run = end;
  while (run > 0 && text.charCodeAt(run - 1) === 35) run--;
  if (run < end && (run === 0 || text.charCodeAt(run - 1) === 32 || text.charCodeAt(run - 1) === 9)) {
    let cut = run;
    while (cut > 0) {
      const code = text.charCodeAt(cut - 1);
      if (code !== 32 && code !== 9) break;
      cut--;
    }
    text = text.slice(0, cut);
  }
  return { level, text };
}

/**
 * Whether the scan holds a thematic break: three or more of one mark with
 * only spaces and tabs around.
 *
 * @param line - Source line.
 * @param s - Position to test.
 * @returns True for rule lines.
 */
export function isRuleLine(line: string, s: ScanState): boolean {
  const probe = cloneScan(s);
  if (consumeIndentRun(line, probe) > 3) return false;
  return isRuleLineAt(line, probe.offset);
}

/**
 * Whether the line holds a thematic break from a probe after indentation.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content column.
 * @returns True for rule lines.
 */
export function isRuleLineAt(line: string, offset: number): boolean {
  const len = line.length;
  if (offset >= len) return false;
  const mark = line.charCodeAt(offset);
  if (mark !== 42 && mark !== 45 && mark !== 95) return false;
  let count = 0;
  while (offset < len) {
    const code = line.charCodeAt(offset);
    if (code === mark) count++;
    else if (code !== 32 && code !== 9) return false;
    offset++;
  }
  return count >= 3;
}

/**
 * Match a setext heading underline at the scan: a run of `=` (level 1) or
 * `-` (level 2) with only trailing spaces and tabs.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns The level, or null for non-underline lines.
 */
export function matchSetextUnderline(line: string, s: ScanState): 1 | 2 | null {
  const probe = cloneScan(s);
  if (consumeIndentRun(line, probe) > 3) return null;
  return matchSetextUnderlineAt(line, probe.offset);
}

/**
 * Match a setext underline from a probe after indentation.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content column.
 * @returns The level, or null for non-underline lines.
 */
export function matchSetextUnderlineAt(line: string, offset: number): 1 | 2 | null {
  const len = line.length;
  if (offset >= len) return null;
  const mark = line.charCodeAt(offset);
  if (mark !== 61 && mark !== 45) return null;
  offset++;
  while (offset < len && line.charCodeAt(offset) === mark) offset++;
  while (offset < len) {
    const code = line.charCodeAt(offset);
    if (code !== 32 && code !== 9) return null;
    offset++;
  }
  return mark === 61 ? 1 : 2;
}

/**
 * An opening or closing fence marker found on one line.
 */
export interface FenceMatch {
  /** Fence character: backtick or tilde. */
  marker: string;
  /** Length of the marker run (three or more). */
  length: number;
  /** Columns of indentation before the marker, for content stripping. */
  indent: number;
  /** Info string after the marker, without surrounding whitespace. */
  info: string;
}

/**
 * Match a fence opener at the scan. A backtick info string holding a
 * backtick matches nothing.
 *
 * @param line - Source line.
 * @param s - Position to match at.
 * @returns The marker, or null when the line opens no fence.
 */
export function matchFenceOpen(line: string, s: ScanState): FenceMatch | null {
  const probe = cloneScan(s);
  const indent = consumeIndentRun(line, probe);
  if (indent > 3) return null;
  return matchFenceOpenAt(line, probe.offset, indent);
}

/**
 * Match a fence opener from a probe after indentation.
 *
 * @param line - Source line.
 * @param offset - Offset of the first content column.
 * @param indent - Columns of indentation consumed into the probe.
 * @returns The marker, or null when the line opens no fence.
 */
export function matchFenceOpenAt(line: string, offset: number, indent: number): FenceMatch | null {
  const len = line.length;
  if (offset >= len) return null;
  const code = line.charCodeAt(offset);
  if (code !== 96 && code !== 126) return null;
  let length = 0;
  while (offset < len && line.charCodeAt(offset) === code) {
    offset++;
    length++;
  }
  if (length < 3) return null;
  const info = line.slice(offset).trim();
  if (code === 96 && info.includes("`")) return null;
  return { marker: code === 96 ? "`" : "~", length, indent, info };
}

/**
 * Whether the scan holds a fence closer: a same-character run at least as
 * long as the opener, trailed by spaces and tabs only.
 *
 * @param line - Source line.
 * @param s - Position to test.
 * @param marker - Opening fence character.
 * @param length - Opening fence run length.
 * @returns True for closing lines.
 */
export function isFenceClose(line: string, s: ScanState, marker: string, length: number): boolean {
  const probe = cloneScan(s);
  if (consumeIndentRun(line, probe) > 3) return false;
  let run = 0;
  while (line[probe.offset] === marker) {
    probe.offset++;
    run++;
  }
  if (run < length) return false;
  while (probe.offset < line.length) {
    const ch = line[probe.offset] as string;
    if (ch !== " " && ch !== "\t") return false;
    probe.offset++;
  }
  return true;
}
