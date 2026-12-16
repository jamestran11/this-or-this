import { describe, expect, it } from "vitest";
import { CodeInput, EmailInput, safeRedirectPath } from "./validation";

describe("EmailInput", () => {
  it("trims and lowercases", () => {
    expect(EmailInput.parse("  James@Example.COM ")).toBe("james@example.com");
  });

  it("rejects invalid or missing emails", () => {
    for (const bad of ["", "not-an-email", "a@", "@b.com", undefined, null]) {
      expect(EmailInput.safeParse(bad).success).toBe(false);
    }
  });
});

describe("CodeInput", () => {
  it("accepts 6 to 10 digits", () => {
    expect(CodeInput.parse(" 12345678 ")).toBe("12345678");
    expect(CodeInput.safeParse("123456").success).toBe(true);
    expect(CodeInput.safeParse("1234567890").success).toBe(true);
  });

  it("rejects anything else", () => {
    for (const bad of ["", "12345", "12345678901", "1234abcd", "12 34 56", undefined]) {
      expect(CodeInput.safeParse(bad).success).toBe(false);
    }
  });
});

describe("safeRedirectPath", () => {
  it("allows paths on this site", () => {
    expect(safeRedirectPath("/")).toBe("/");
    expect(safeRedirectPath("/polls/new")).toBe("/polls/new");
    expect(safeRedirectPath("/results?id=1")).toBe("/results?id=1");
  });

  it("blocks redirects to other sites and junk", () => {
    for (const bad of [
      "//evil.com",
      "/\\evil.com",
      "https://evil.com",
      "evil.com",
      "javascript:alert(1)",
      "/ok\\..\\x",
      "/a\nb",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(safeRedirectPath(bad)).toBe("/");
    }
  });
});
