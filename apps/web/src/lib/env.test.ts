import { describe, expect, it } from "vitest";
import { parseSupabaseEnv } from "./env";

const validKey = "sb_publishable_abcdefghijklmnopqrstuvwxyz";

describe("parseSupabaseEnv", () => {
  it("accepts a valid URL and key", () => {
    const r = parseSupabaseEnv({ url: "https://example.supabase.co", publishableKey: validKey });
    expect(r.ok).toBe(true);
  });

  it("rejects missing values with a helpful message", () => {
    const r = parseSupabaseEnv({ url: undefined, publishableKey: undefined });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain("url");
      expect(r.error).toContain("publishableKey");
      expect(r.error).toContain(".env.local");
    }
  });

  it("rejects a non-URL", () => {
    const r = parseSupabaseEnv({ url: "not a url", publishableKey: validKey });
    expect(r.ok).toBe(false);
  });

  it("rejects non-http URLs", () => {
    const r = parseSupabaseEnv({ url: "javascript:alert(1)", publishableKey: validKey });
    expect(r.ok).toBe(false);
  });
});
