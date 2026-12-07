import { describe, expect, test } from "bun:test";
import { chunkPage } from "./chunk";

describe("chunkPage", () => {
  test("keeps short pages in a single chunk", () => {
    const chunks = chunkPage({
      page: 1,
      text: "Short document page with one sentence.",
    });
    expect(chunks).toEqual([
      {
        page: 1,
        ordinal: 0,
        start: 0,
        end: 38,
        text: "Short document page with one sentence.",
      },
    ]);
  });

  test("splits long pages with overlap and sequential ordinals", () => {
    const paragraph =
      "ChatPDF extracts selectable text layers from PDF pages and indexes overlapping chunks for grounded citations. ";
    const text = paragraph.repeat(25).trim();
    const chunks = chunkPage({ page: 3, text });

    expect(chunks.length).toBeGreaterThan(2);
    for (let i = 0; i < chunks.length; i++) {
      expect(chunks[i].page).toBe(3);
      expect(chunks[i].ordinal).toBe(i);
      expect(chunks[i].end).toBeGreaterThan(chunks[i].start);
      if (i > 0) {
        expect(chunks[i].start).toBeLessThan(chunks[i - 1].end);
      }
    }
    expect(chunks.at(-1)?.end).toBe(text.length);
  });
});
