import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs", "esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  target: "es2022",
  // Keep tsup-style names: tsdown defaults to .mjs/.d.mts, but the package
  // map points at index.js and index.d.ts.
  outExtensions: ({ format }) => (format === "es" ? { js: ".js", dts: ".d.ts" } : undefined),
});
