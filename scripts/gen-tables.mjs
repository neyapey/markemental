// Generate vendored data tables from UCD + WHATWG entities.
//
// Inputs, fetched once into this directory:
//   entities.json   - https://html.spec.whatwg.org/entities.json (WHATWG, CC0)
//   UnicodeData.txt - https://www.unicode.org/Public/16.0/ucd/UnicodeData.txt (UCD terms)
// Run from the repo root: node scripts/gen-tables.mjs
// Writes: src/renderers/internal/parser/entities.ts, unicode-tables.ts
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "src", "renderers", "internal", "parser");

// ---------- entities (CommonMark requires trailing ';': only &name; forms) ----------
const entities = JSON.parse(readFileSync(join(HERE, "entities.json"), "utf8"));
const named = {};
for (const [key, value] of Object.entries(entities)) {
  if (!key.endsWith(";")) continue;
  named[key.slice(1, -1)] = value.characters;
}
const names = Object.keys(named).sort();
console.log("named entities with ';':", names.length);
let est = "/* eslint-disable */\n";
est +=
  "/**\n * Valid HTML5 named entity references (`&name;` to replacement text).\n *\n * @remarks\n * Generated from https://html.spec.whatwg.org/entities.json (WHATWG, CC0).\n * Only semicolon forms are kept: CommonMark does not recognize entities\n * without a trailing semicolon. Regenerate with scripts/gen-tables.mjs.\n *\n * @internal\n */\n";
est += "export const NAMED_ENTITIES: Record<string, string> = {\n";
for (const n of names) est += `  ${JSON.stringify(n)}: ${JSON.stringify(named[n])},\n`;
est += "};\n";
writeFileSync(join(OUT, "entities.ts"), est);
console.log("entities.ts bytes:", est.length);

// ---------- UCD categories: Zs (whitespace), P + S (punctuation) ----------
const rows = readFileSync(join(HERE, "UnicodeData.txt"), "utf8").split("\n");
const cats = { Zs: [], P: [], S: [] };
for (const row of rows) {
  if (!row) continue;
  const [cpHex, , cat] = row.split(";");
  // Skip range placeholders (e.g. <CJK Ideograph Extension A, First>); the
  // individual entries for surrogates etc. are not enumerable here, but P/S
  // have no such ranges that matter (CJK ranges are Lo).
  if (cpHex === undefined || cat === undefined) continue;
  const cp = parseInt(cpHex, 16);
  const group = cat[0];
  if (cat === "Zs") cats.Zs.push(cp);
  else if (group === "P") cats.P.push(cp);
  else if (group === "S") cats.S.push(cp);
}
function toRanges(sorted) {
  const ranges = [];
  let s = -1,
    p = -2;
  for (const cp of sorted) {
    if (cp !== p + 1) {
      if (s !== -1) ranges.push([s, p]);
      s = cp;
    }
    p = cp;
  }
  if (s !== -1) ranges.push([s, p]);
  return ranges;
}
const punct = toRanges([...cats.P, ...cats.S].sort((a, b) => a - b));
console.log("Zs:", cats.Zs.length, "P:", cats.P.length, "S:", cats.S.length, "punct ranges:", punct.length);
let ust =
  '/**\n * Unicode category tables for flanking and whitespace rules.\n *\n * @remarks\n * Generated from UnicodeData.txt (Unicode 16.0, UCD terms of use).\n * `UNICODE_PUNCT_RANGES` covers general categories P and S: a "Unicode\n * punctuation character" per the spec. `UNICODE_SPACE_SEPARATORS` covers\n * Zs; spec whitespace is Zs plus tab, LF, FF, and CR (note: no VT).\n * Regenerate with scripts/gen-tables.mjs.\n *\n * @internal\n */\n';
ust += `export const UNICODE_SPACE_SEPARATORS: readonly number[] = [${cats.Zs.sort((a, b) => a - b).join(", ")}];\n`;
ust += `export const UNICODE_PUNCT_RANGES: readonly (readonly [number, number])[] = [${punct.map(([a, b]) => `[${a}, ${b}]`).join(", ")}];\n`;
writeFileSync(join(OUT, "unicode-tables.ts"), ust);
console.log("unicode-tables.ts bytes:", ust.length);
