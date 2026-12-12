/**
 * Shared runtime infrastructure.
 *
 * @remarks
 * Runtime detection for the smart utilities. Role-specific helpers live
 * next to the contracts they serve (`targets/utils`, and
 * `renderers/utils` once renderer helpers exist) for third-party
 * implementers.
 */

/**
 * JavaScript runtime hosting this module.
 *
 * @public
 */
export type RuntimeKind = "bun" | "deno" | "node" | "browser" | "unknown";

interface GlobalHost {
  Bun?: unknown;
  Deno?: unknown;
  process?: { versions?: { node?: unknown } };
  window?: unknown;
  document?: unknown;
}

/**
 * Detect the JavaScript runtime hosting this module.
 *
 * @remarks
 * Checks `Bun` first, then `Deno`, then Node's `process.versions`, then
 * browser globals. Bun and Deno both expose Node-compatible globals, so
 * order matters: the native brand always wins over the compatibility
 * layer. Used by the smart utilities to prefer runtime built-ins (for
 * example `Bun.escapeHTML`) over bundled fallbacks.
 *
 * @returns The detected runtime, or `"unknown"` when none matches.
 *
 * @public
 */
export function getRuntime(): RuntimeKind {
  const host = globalThis as unknown as GlobalHost;
  if (host.Bun !== undefined) return "bun";
  if (host.Deno !== undefined) return "deno";
  if (typeof host.process?.versions?.node === "string") return "node";
  if (host.window !== undefined || host.document !== undefined) return "browser";
  return "unknown";
}
