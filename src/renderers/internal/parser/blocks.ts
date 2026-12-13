import { isDigitCp } from "./text";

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
  while (offset < line.length) {
    const ch = line[offset] as string;
    if (ch === " ") {
      cols++;
      offset++;
      column++;
    } else if (ch === "\t") {
      const width = 4 - (column % 4);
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
  while (n > 0) {
    if (s.tabFill > 0) {
      const take = Math.min(n, s.tabFill);
      s.tabFill -= take;
      s.column += take;
      n -= take;
      if (s.tabFill === 0) s.offset++;
    } else if (line[s.offset] === " ") {
      s.offset++;
      s.column++;
      n--;
    } else {
      const width = 4 - (s.column % 4);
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
  for (;;) {
    if (s.tabFill > 0) {
      cols += s.tabFill;
      s.column += s.tabFill;
      s.tabFill = 0;
      s.offset++;
    } else if (line[s.offset] === " ") {
      cols++;
      s.column++;
      s.offset++;
    } else if (line[s.offset] === "\t") {
      const width = 4 - (s.column % 4);
      cols += width;
      s.column += width;
      s.offset++;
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
    const ch = line[i] as string;
    if (ch !== " " && ch !== "\t") return false;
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
  const save = cloneScan(s);
  if (consumeIndentRun(line, s) > 3 || line[s.offset] !== ">") {
    Object.assign(s, save);
    return false;
  }
  s.offset++;
  s.column++;
  if (line[s.offset] === " ") {
    s.offset++;
    s.column++;
  } else if (line[s.offset] === "\t") {
    consumeIndent(line, s, 1);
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
  if (consumeIndentRun(line, probe) > 3) return null;
  const markerColumn = probe.column - s.column;
  const first = line[probe.offset] as string;
  let ordered = false;
  let kind = first;
  let start = 0;
  if (first === "-" || first === "+" || first === "*") {
    probe.offset++;
    probe.column++;
  } else if (first !== undefined && isDigitCp(first.charCodeAt(0))) {
    let digits = 0;
    let value = 0;
    for (;;) {
      const unit = line[probe.offset];
      if (unit === undefined || !isDigitCp(unit.charCodeAt(0))) break;
      if (digits >= 9) return null;
      value = value * 10 + (unit.charCodeAt(0) - 0x30);
      probe.offset++;
      probe.column++;
      digits++;
    }
    const delim = line[probe.offset] as string;
    if (delim !== "." && delim !== ")") return null;
    probe.offset++;
    probe.column++;
    ordered = true;
    kind = delim;
    start = value;
  } else return null;
  const width = probe.column - s.column - markerColumn;
  const afterMarker = cloneScan(probe);
  const spaces = consumeIndentRun(line, probe);
  if (probe.offset >= line.length) {
    // Empty item: content indents one past the marker whatever follows.
    return { ordered, kind, start, contentIndent: markerColumn + width + 1, content: probe, empty: true };
  }
  if (spaces === 0) return null;
  if (spaces >= 5) {
    consumeIndent(line, afterMarker, 1);
    return {
      ordered,
      kind,
      start,
      contentIndent: markerColumn + width + 1,
      content: afterMarker,
      empty: false,
    };
  }
  return {
    ordered,
    kind,
    start,
    contentIndent: markerColumn + width + spaces,
    content: probe,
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
  let level = 0;
  while (line[probe.offset] === "#") {
    probe.offset++;
    probe.column++;
    level++;
  }
  if (level === 0 || level > 6) return null;
  const after = line[probe.offset] as string;
  if (after !== " " && after !== "\t" && probe.offset < line.length) return null;
  let text = restText(line, probe).trim();
  // Strip a closing hash run: trailing hashes preceded by a space, or the
  // whole content when the heading is only hashes.
  let end = text.length;
  while (end > 0 && (text[end - 1] === " " || text[end - 1] === "\t")) end--;
  let run = end;
  while (run > 0 && text[run - 1] === "#") run--;
  if (run < end && (run === 0 || text[run - 1] === " " || text[run - 1] === "\t")) {
    let cut = run;
    while (cut > 0 && (text[cut - 1] === " " || text[cut - 1] === "\t")) cut--;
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
  const mark = line[probe.offset] as string;
  if (mark !== "*" && mark !== "-" && mark !== "_") return false;
  let count = 0;
  while (probe.offset < line.length) {
    const ch = line[probe.offset] as string;
    if (ch === mark) count++;
    else if (ch !== " " && ch !== "\t") return false;
    probe.offset++;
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
  const mark = line[probe.offset] as string;
  if (mark !== "=" && mark !== "-") return null;
  while (line[probe.offset] === mark) probe.offset++;
  while (probe.offset < line.length) {
    const ch = line[probe.offset] as string;
    if (ch !== " " && ch !== "\t") return null;
    probe.offset++;
  }
  return mark === "=" ? 1 : 2;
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
  const marker = line[probe.offset] as string;
  if (marker !== "`" && marker !== "~") return null;
  let length = 0;
  while (line[probe.offset] === marker) {
    probe.offset++;
    probe.column++;
    length++;
  }
  if (length < 3) return null;
  const info = restText(line, probe).trim();
  if (marker === "`" && info.includes("`")) return null;
  return { marker, length, indent, info };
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
