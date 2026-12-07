import "server-only";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";

type ParsedPage = { page: number; text: string };

const PAGE_TAG_RE = /<page number="(\d+)">\s*([\s\S]*?)\s*<\/page>/g;

function extractPagesFromSystemPrompt(system: string): ParsedPage[] {
  const pages: ParsedPage[] = [];
  for (const match of system.matchAll(PAGE_TAG_RE)) {
    pages.push({ page: Number(match[1]), text: match[2].trim() });
  }
  return pages;
}

function tokenize(text: string): Set<string> {
  const words = text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  return new Set(words);
}

function pickBestSentence(pageText: string, queryTokens: Set<string>): string {
  const sentences = pageText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);
  if (sentences.length === 0) return pageText.slice(0, 180).trim();

  let best = sentences[0];
  let bestScore = -1;
  for (const sentence of sentences) {
    let score = 0;
    for (const word of tokenize(sentence)) {
      if (queryTokens.has(word)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return best;
}

export function buildLocalGroundedAnswer(
  systemPrompt: string,
  question: string,
): string {
  const pages = extractPagesFromSystemPrompt(systemPrompt);
  if (pages.length === 0) {
    return "I couldn't find any indexed pages in this document yet.";
  }

  const queryTokens = tokenize(question);
  const scored = pages
    .map((page) => {
      let score = 0;
      for (const word of tokenize(page.text)) {
        if (queryTokens.has(word)) score += 1;
      }
      return { ...page, score };
    })
    .sort((a, b) => b.score - a.score || a.page - b.page);

  const selected = scored.slice(0, Math.min(2, scored.length));
  const bullets = selected.map((page) => {
    const sentence = pickBestSentence(page.text, queryTokens).replace(
      /[.\s]+$/,
      "",
    );
    return `- ${sentence}. [p. ${page.page}]`;
  });

  return `Based on the document:\n\n${bullets.join("\n")}`;
}

export function createLocalChatModel(
  systemPrompt: string,
  question: string,
): MockLanguageModelV3 {
  const answer = buildLocalGroundedAnswer(systemPrompt, question);
  const tokens = answer.match(/\S+\s*/g) ?? [answer];

  return new MockLanguageModelV3({
    provider: "local-dev",
    modelId: "local-grounded-v1",
    doGenerate: async () => ({
      content: [{ type: "text", text: answer }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 64, noCache: 64, cacheRead: 0, cacheWrite: 0 },
        outputTokens: {
          total: tokens.length,
          text: tokens.length,
          reasoning: 0,
        },
      },
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({
        initialDelayInMs: 0,
        chunkDelayInMs: 5,
        chunks: [
          { type: "text-start", id: "local-text-1" },
          ...tokens.map((delta) => ({
            type: "text-delta" as const,
            id: "local-text-1",
            delta,
          })),
          { type: "text-end", id: "local-text-1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: {
                total: 64,
                noCache: 64,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: {
                total: tokens.length,
                text: tokens.length,
                reasoning: 0,
              },
            },
          },
        ],
      }),
    }),
  });
}
