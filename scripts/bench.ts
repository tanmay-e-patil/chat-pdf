import { locateExcerpt } from "../src/lib/pdf-highlight";
import {
  citedClaims,
  linkifyCitations,
} from "../src/lib/document-index/shared";
import { excerptFor } from "../src/lib/document-index/internal/excerpt";
import { chunkPage } from "../src/lib/document-index/internal/chunk";

type BenchCase = {
  name: string;
  iterations: number;
  fn: () => unknown;
};

function runBench(b: BenchCase) {
  // Warmup
  const warmup = Math.min(200, Math.max(20, Math.floor(b.iterations / 10)));
  for (let i = 0; i < warmup; i++) {
    b.fn();
  }

  const bunRuntime = (
    globalThis as { Bun?: { gc?: (force?: boolean) => void } }
  ).Bun;
  bunRuntime?.gc?.(true);
  const heapBefore = process.memoryUsage().heapUsed;
  const started = performance.now();

  let sink: unknown;
  for (let i = 0; i < b.iterations; i++) {
    sink = b.fn();
  }

  const elapsedMs = performance.now() - started;
  const heapAfter = process.memoryUsage().heapUsed;
  void sink;

  const nsPerOp = (elapsedMs * 1_000_000) / b.iterations;
  const opsPerSec = Math.round((b.iterations / elapsedMs) * 1000);
  const bytesPerOp = Math.max(
    0,
    Math.round((heapAfter - heapBefore) / b.iterations),
  );

  return {
    name: b.name,
    iterations: b.iterations,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    nsPerOp: Math.round(nsPerOp),
    opsPerSec,
    bytesPerOp,
  };
}

const pdfItems = [
  "Q3 Product Strategy & Growth Review. ",
  "Net revenue retention rose 18 percent in Q3 ",
  "after automated citation work-",
  "flows shipped to enterprise workspaces. ",
  "Self-serve onboarding activation improved by 31 percent ",
  "following the streamlined single-screen PDF intake redesign. ",
  "Production API p99 latency must remain below 250 milliseconds ",
  "for document reads and below 400 milliseconds for presigned PDF streaming.",
];

const targetExcerpt =
  "Net revenue retention rose 18 percent in Q3 after automated citation workflows shipped to enterprise workspaces.";

const samplePageText = [
  "Chapter 1. Executive Summary.",
  "Net revenue retention rose 18 percent in Q3 after automated citation workflows shipped to enterprise workspaces.",
  "Self-serve onboarding activation improved by 31 percent following the single-screen PDF intake redesign.",
  "Production API p99 latency must remain below 250 milliseconds for document reads and below 400 milliseconds for presigned PDF streaming.",
  "Primary operational risk: scanned PDFs without selectable text layers fail ingestion until optional OCR ships in Q4.",
  "Action item 1: Platform engineering will ship automated bundle budget checks and isolated perf verification.",
].join("\n");

const sampleAnswer = [
  "Growth came from faster onboarding [p. 1] and enterprise citation workflows [p. 1].",
  "Read latency stays under 250 milliseconds [p. 2], while streaming stays under 400 milliseconds [p. 2].",
  "```ts\n// Ignore [p. 99] inside code fences\nconst latency = 250;\n```",
  "Next quarter platform engineering ships bundle checks [p. 3][p. 4].",
].join("\n\n");

const largePage = {
  page: 1,
  text: `${samplePageText}\n\n`.repeat(20),
};

const cases: BenchCase[] = [
  {
    name: "pdf-highlight:locateExcerpt",
    iterations: 5_000,
    fn: () => locateExcerpt(pdfItems, targetExcerpt),
  },
  {
    name: "document-index:excerptFor",
    iterations: 10_000,
    fn: () =>
      excerptFor(
        ["Production API p99 latency must remain under 250 milliseconds"],
        samplePageText,
      ),
  },
  {
    name: "document-index:citedClaims",
    iterations: 20_000,
    fn: () => citedClaims(sampleAnswer),
  },
  {
    name: "document-index:linkifyCitations",
    iterations: 20_000,
    fn: () => linkifyCitations(sampleAnswer),
  },
  {
    name: "document-index:chunkPage (12KB)",
    iterations: 5_000,
    fn: () => chunkPage(largePage),
  },
];

console.log("Running chat-pdf hot-path microbenchmarks...\n");
const results = cases.map(runBench);

console.log(
  [
    "Benchmark".padEnd(36),
    "Ops/sec".padStart(12),
    "ns/op".padStart(10),
    "~B/op".padStart(10),
    "Total ms".padStart(10),
  ].join(" "),
);
console.log("-".repeat(82));
for (const row of results) {
  console.log(
    [
      row.name.padEnd(36),
      row.opsPerSec.toLocaleString().padStart(12),
      row.nsPerOp.toLocaleString().padStart(10),
      row.bytesPerOp.toLocaleString().padStart(10),
      row.elapsedMs.toFixed(2).padStart(10),
    ].join(" "),
  );
}
