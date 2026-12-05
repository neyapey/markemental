import { describe, expect, it } from "vitest";
import { escapeHTML, getRuntime } from "../src/index";

describe("escapeHTML", () => {
  it("escapes exactly & < > \" '", () => {
    expect(escapeHTML(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#x27;");
  });

  it("escapes ampersands first", () => {
    expect(escapeHTML("&amp;")).toBe("&amp;amp;");
    expect(escapeHTML("<script>alert(1)</script>")).toBe(
      "&lt;script&gt;alert(1)&lt;/script&gt;",
    );
  });

  it("leaves everything else alone", () => {
    expect(escapeHTML("")).toBe("");
    expect(escapeHTML("plain a/b`c=d-e_f café €")).toBe("plain a/b`c=d-e_f café €");
  });

  it("delegates to Bun.escapeHTML when available", () => {
    const host = globalThis as unknown as { Bun?: unknown };
    const prior = host.Bun;
    let seen: string | undefined;
    host.Bun = {
      escapeHTML: (value: string): string => {
        seen = value;
        return `bun:${value}`;
      },
    };
    try {
      expect(escapeHTML("a&b")).toBe("bun:a&b");
      expect(seen).toBe("a&b");
    } finally {
      if (prior === undefined) delete host.Bun;
      else host.Bun = prior;
    }
  });
});

describe("getRuntime", () => {
  it("detects node under vitest", () => {
    expect(getRuntime()).toBe("node");
  });
});
