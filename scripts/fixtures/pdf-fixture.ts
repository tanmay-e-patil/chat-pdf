/**
 * Minimal, spec-compliant PDF 1.4 generator with real selectable Helvetica text layers.
 * Produces valid PDFs accepted by pdf-parse, pdfjs-dist / react-pdf, and strict
 * X-Content-Type-Options: nosniff browsers.
 */

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapLine(line: string, maxChars = 76): string[] {
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const out: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

export type PdfPageSpec = {
  heading?: string;
  paragraphs: string[];
};

export function createTextPdfBuffer(pages: PdfPageSpec[]): Buffer {
  const safePages =
    pages.length > 0 ? pages : [{ heading: "Empty Document", paragraphs: [] }];

  // Object layout:
  // 1: Catalog
  // 2: Pages
  // 3: Font (Helvetica)
  // For each page i (0..N-1):
  //   pageObj = 4 + i * 2
  //   contentObj = 5 + i * 2
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let i = 0; i < safePages.length; i++) {
    pageObjNums.push(4 + i * 2);
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${safePages.length} >>\nendobj\n`,
  );
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  );

  for (let i = 0; i < safePages.length; i++) {
    const page = safePages[i];
    const pageObjNum = 4 + i * 2;
    const contentObjNum = 5 + i * 2;

    const commands: string[] = [];
    let y = 740;

    if (page.heading) {
      commands.push("BT");
      commands.push("/F1 18 Tf");
      commands.push(`54 ${y} Td`);
      commands.push(`(${escapePdfText(page.heading)}) Tj`);
      commands.push("ET");
      y -= 34;
    }

    for (const paragraph of page.paragraphs) {
      const lines = wrapLine(paragraph, 78);
      for (const line of lines) {
        if (y < 64) break;
        commands.push("BT");
        commands.push("/F1 11 Tf");
        commands.push(`54 ${y} Td`);
        commands.push(`(${escapePdfText(line)}) Tj`);
        commands.push("ET");
        y -= 16;
      }
      y -= 12;
    }

    const stream = `${commands.join("\n")}\n`;
    const streamLen = Buffer.byteLength(stream, "utf8");

    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${stream}endstream\nendobj\n`,
    );
  }

  const header = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const parts: Buffer[] = [Buffer.from(header, "binary")];
  const offsets: number[] = [0];
  let offset = parts[0].byteLength;

  for (const obj of objects) {
    offsets.push(offset);
    const buf = Buffer.from(obj, "utf8");
    parts.push(buf);
    offset += buf.byteLength;
  }

  const xrefOffset = offset;
  const xrefLines = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets
      .slice(1)
      .map((pos) => `${String(pos).padStart(10, "0")} 00000 n `),
  ];
  const trailer = [
    ...xrefLines,
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefOffset),
    "%%EOF\n",
  ].join("\n");

  parts.push(Buffer.from(trailer, "utf8"));
  return Buffer.concat(parts);
}

/**
 * Valid single-page PDF with no selectable text layer (simulates a scanned PDF).
 */
export function createBlankPdfBuffer(): Buffer {
  return createTextPdfBuffer([{ paragraphs: [] }]);
}
