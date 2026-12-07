import * as fs from "fs/promises";
import * as path from "path";
import { gzipSync } from "zlib";

type AssetStat = {
  file: string;
  rawBytes: number;
  gzipBytes: number;
};

type Budget = {
  label: string;
  actualBytes: number;
  maxBytes: number;
};

// Budgets (in KiB) tuned to catch accidental client/lambda bloat.
// Note: pdfjs-dist / react-pdf runs dynamically on the chat route and carries a ~1MB PDF worker,
// so worker files are tracked separately from main app JS chunks.
const BUDGETS_KIB = {
  totalAppJsGzip: Number(process.env.BUDGET_JS_GZIP_KIB ?? "800"),
  totalCssGzip: Number(process.env.BUDGET_CSS_GZIP_KIB ?? "25"),
  largestAppJsChunkGzip: Number(process.env.BUDGET_MAX_CHUNK_GZIP_KIB ?? "200"),
  lambdaRaw: Number(process.env.BUDGET_LAMBDA_RAW_KIB ?? "18000"),
};

async function collectFiles(dir: string, ext: string): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full, ext)));
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      files.push(full);
    }
  }
  return files;
}

async function measureFiles(
  files: string[],
  root: string,
): Promise<AssetStat[]> {
  return Promise.all(
    files.map(async (file) => {
      const content = await fs.readFile(file);
      return {
        file: path.relative(root, file),
        rawBytes: content.byteLength,
        gzipBytes: gzipSync(content, { level: 9 }).byteLength,
      };
    }),
  );
}

function fmtKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

async function main() {
  const root = process.cwd();
  const staticDir = path.join(root, ".next", "static");

  try {
    await fs.access(staticDir);
  } catch {
    console.error("Missing .next/static — run `pnpm build` first.");
    process.exit(1);
  }

  const jsFiles = await collectFiles(path.join(staticDir, "chunks"), ".js");
  const cssFiles = await collectFiles(path.join(staticDir, "css"), ".css");
  const mediaWorkers = await collectFiles(
    path.join(staticDir, "media"),
    ".mjs",
  );

  const jsStats = await measureFiles(jsFiles, root);
  const cssStats = await measureFiles(cssFiles, root);
  const workerStats = await measureFiles(mediaWorkers, root);

  const appJsStats = jsStats.filter((s) => !s.file.includes("pdf.worker"));
  const totalJsRaw = appJsStats.reduce((sum, s) => sum + s.rawBytes, 0);
  const totalJsGzip = appJsStats.reduce((sum, s) => sum + s.gzipBytes, 0);
  const totalCssRaw = cssStats.reduce((sum, s) => sum + s.rawBytes, 0);
  const totalCssGzip = cssStats.reduce((sum, s) => sum + s.gzipBytes, 0);
  const largestChunk = [...appJsStats].sort(
    (a, b) => b.gzipBytes - a.gzipBytes,
  )[0];

  const budgets: Budget[] = [
    {
      label: "Client JS total (gzip)",
      actualBytes: totalJsGzip,
      maxBytes: BUDGETS_KIB.totalAppJsGzip * 1024,
    },
    {
      label: "Client CSS total (gzip)",
      actualBytes: totalCssGzip,
      maxBytes: BUDGETS_KIB.totalCssGzip * 1024,
    },
    {
      label: `Largest JS chunk gzip (${largestChunk?.file ?? "none"})`,
      actualBytes: largestChunk?.gzipBytes ?? 0,
      maxBytes: BUDGETS_KIB.largestAppJsChunkGzip * 1024,
    },
  ];

  const lambdaPath = path.join(root, "dist", "ingestion-lambda", "index.cjs");
  let lambdaStat: AssetStat | null = null;
  try {
    const content = await fs.readFile(lambdaPath);
    lambdaStat = {
      file: path.relative(root, lambdaPath),
      rawBytes: content.byteLength,
      gzipBytes: gzipSync(content, { level: 9 }).byteLength,
    };
    budgets.push({
      label: "Ingestion Lambda bundle (raw)",
      actualBytes: lambdaStat.rawBytes,
      maxBytes: BUDGETS_KIB.lambdaRaw * 1024,
    });
  } catch {
    // Optional if lambda build was not run yet.
  }

  console.log("Bundle Size Summary:");
  console.log(
    `  JS chunks (${appJsStats.length}): raw ${fmtKiB(totalJsRaw)} | gzip ${fmtKiB(totalJsGzip)}`,
  );
  console.log(
    `  CSS files (${cssStats.length}): raw ${fmtKiB(totalCssRaw)} | gzip ${fmtKiB(totalCssGzip)}`,
  );
  if (workerStats.length > 0) {
    const workerGzip = workerStats.reduce((s, x) => s + x.gzipBytes, 0);
    console.log(
      `  PDF workers (${workerStats.length}, lazy): gzip ${fmtKiB(workerGzip)}`,
    );
  }
  if (lambdaStat) {
    console.log(
      `  Lambda (${lambdaStat.file}): raw ${fmtKiB(lambdaStat.rawBytes)} | gzip ${fmtKiB(lambdaStat.gzipBytes)}`,
    );
  }

  console.log("\nTop 5 Client JS Chunks (gzip):");
  for (const chunk of [...appJsStats]
    .sort((a, b) => b.gzipBytes - a.gzipBytes)
    .slice(0, 5)) {
    console.log(
      `  ${fmtKiB(chunk.gzipBytes).padStart(10)} gzip (${fmtKiB(chunk.rawBytes).padStart(10)} raw)  ${chunk.file}`,
    );
  }

  console.log("\nBudget Checks:");
  let failed = false;
  for (const budget of budgets) {
    const ok = budget.actualBytes <= budget.maxBytes;
    const status = ok ? "PASS" : "FAIL";
    console.log(
      `  [${status}] ${budget.label}: ${fmtKiB(budget.actualBytes)} / ${fmtKiB(budget.maxBytes)}`,
    );
    if (!ok) failed = true;
  }

  if (failed) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("bundle budget check failed:", error);
  process.exit(1);
});
