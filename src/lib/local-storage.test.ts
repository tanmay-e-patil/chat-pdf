import { describe, expect, test } from "bun:test";
import * as path from "path";
import { parseByteRange, resolveLocalObjectPath } from "./local-storage";

describe("parseByteRange", () => {
  test("parses bounded, open-ended, and suffix byte ranges", () => {
    expect(parseByteRange("bytes=0-99", 500)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange("bytes=100-", 500)).toEqual({ start: 100, end: 499 });
    expect(parseByteRange("bytes=-50", 500)).toEqual({ start: 450, end: 499 });
    expect(parseByteRange("bytes=400-9999", 500)).toEqual({
      start: 400,
      end: 499,
    });
  });

  test("returns null when header absent and invalid for malformed or out-of-bounds ranges", () => {
    expect(parseByteRange(null, 500)).toBeNull();
    expect(parseByteRange("items=0-10", 500)).toBe("invalid");
    expect(parseByteRange("bytes=500-600", 500)).toBe("invalid");
    expect(parseByteRange("bytes=200-100", 500)).toBe("invalid");
    expect(parseByteRange("bytes=-0", 500)).toBe("invalid");
  });
});

describe("resolveLocalObjectPath", () => {
  const devEnv = {
    NODE_ENV: "development",
    LOCAL_STORAGE_DIR: "/tmp/chatpdf-test-storage",
  };

  test("resolves nested keys within root and rejects traversal", () => {
    expect(resolveLocalObjectPath("uploads/user_1/doc.pdf", devEnv)).toBe(
      path.resolve("/tmp/chatpdf-test-storage", "uploads/user_1/doc.pdf"),
    );

    expect(() => resolveLocalObjectPath("../../etc/passwd", devEnv)).toThrow(
      "Path traversal rejected",
    );
    expect(() => resolveLocalObjectPath("uploads/\0bad.pdf", devEnv)).toThrow(
      "Invalid file key",
    );
  });
});
