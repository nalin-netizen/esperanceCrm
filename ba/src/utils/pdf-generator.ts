/**
 * Lightweight, zero-dependency PDF 1.4 generator for EOS Payslips & HR Letters.
 *
 * Uses built-in Helvetica / Helvetica-Bold fonts (WinAnsi encoding) so generated
 * documents render cleanly in every browser/viewer without inflating the
 * Cloudflare Worker bundle size.
 */

export interface PdfKeyValue {
  label: string;
  value: string;
}

export interface PdfTableRow {
  leftLabel: string;
  leftValue: string;
  rightLabel?: string;
  rightValue?: string;
  isTotal?: boolean;
}

export interface StructuredPdfDocument {
  documentTitle: string;
  companyName: string;
  companySubtitle?: string;
  referenceLabel: string;
  badgeText?: string;
  metadataPairs: PdfKeyValue[];
  paragraphs?: string[];
  table?: {
    leftHeader: string;
    rightHeader: string;
    rows: PdfTableRow[];
  };
  highlightBox?: {
    label: string;
    primaryValue: string;
    secondaryText?: string;
  };
  footerLines: string[];
}

function toPdfAscii(input: string): string {
  return String(input ?? "")
    .replace(/₹/g, "INR ")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\n]/g, " ")
    .replace(/\r/g, "");
}

function escapePdfString(input: string): string {
  return toPdfAscii(input)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  for (const rawLine of toPdfAscii(text).split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const w of words) {
      if (!current) {
        current = w;
      } else if (current.length + 1 + w.length <= maxChars) {
        current += ` ${w}`;
      } else {
        out.push(current);
        current = w;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function wordsBelowHundred(n: number): string {
  if (n < 20) return ONES[n] ?? "";
  return `${TENS[Math.floor(n / 10)] ?? ""}${n % 10 ? ` ${ONES[n % 10]}` : ""}`.trim();
}

function wordsBelowThousand(n: number): string {
  if (n < 100) return wordsBelowHundred(n);
  return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${wordsBelowHundred(n % 100)}` : ""}`.trim();
}

/** Formats integer paise in Indian numbering words (Crore / Lakh / Thousand / Rupees). */
export function formatInrAmountInWords(paise: number | bigint): string {
  const rupees = Math.max(0, Math.round(Number(paise) / 100));
  if (rupees === 0) return "INR Zero Only";
  const crore = Math.floor(rupees / 1_00_00_000);
  const lakh = Math.floor((rupees % 1_00_00_000) / 1_00_000);
  const thousand = Math.floor((rupees % 1_00_000) / 1_000);
  const rest = rupees % 1_000;
  const parts: string[] = [];
  if (crore) parts.push(`${wordsBelowThousand(crore)} Crore`);
  if (lakh) parts.push(`${wordsBelowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${wordsBelowHundred(thousand)} Thousand`);
  if (rest) parts.push(wordsBelowThousand(rest));
  return `INR ${parts.join(" ")} Only`;
}

export function formatInrAscii(paise: number | bigint): string {
  const rupees = Number(paise) / 100;
  if (!Number.isFinite(rupees)) return "INR 0.00";
  const formatted = new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(rupees);
  return `INR ${formatted}`;
}

export function buildStructuredPdf(doc: StructuredPdfDocument): Uint8Array {
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const marginX = 44;
  const contentWidth = pageWidth - marginX * 2;

  const pages: string[][] = [[]];
  let cmds = pages[0]!;
  let y = pageHeight - 48;

  const ensureSpace = (needed: number) => {
    if (y - needed < 56) {
      cmds = [];
      pages.push(cmds);
      y = pageHeight - 52;
    }
  };

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    size = 10,
    bold = false,
    r = 0.09,
    g = 0.11,
    b = 0.16
  ) => {
    const font = bold ? "/F2" : "/F1";
    cmds.push(
      `BT ${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 1 0 0 1 ${x.toFixed(2)} ${yPos.toFixed(2)} Tm (${escapePdfString(text)}) Tj ET`
    );
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number, gray = 0.85, width = 0.75) => {
    cmds.push(`${width} w ${gray} G ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S 0 G`);
  };

  const drawRect = (x: number, yBottom: number, w: number, h: number, fillRgb: [number, number, number]) => {
    cmds.push(
      `${fillRgb[0].toFixed(3)} ${fillRgb[1].toFixed(3)} ${fillRgb[2].toFixed(3)} rg ${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f 0 0 0 rg`
    );
  };

  // Header Banner
  drawRect(marginX, y - 42, contentWidth, 54, [0.95, 0.96, 0.98]);
  drawText(doc.companyName, marginX + 12, y - 4, 14, true, 0.08, 0.14, 0.28);
  if (doc.companySubtitle) {
    drawText(doc.companySubtitle, marginX + 12, y - 19, 8.5, false, 0.35, 0.4, 0.48);
  }
  drawText(doc.documentTitle, marginX + 12, y - 34, 11, true, 0.12, 0.25, 0.55);
  drawText(doc.referenceLabel, pageWidth - marginX - 185, y - 6, 8.5, true, 0.2, 0.25, 0.34);
  if (doc.badgeText) {
    drawText(doc.badgeText, pageWidth - marginX - 185, y - 22, 8, true, 0.55, 0.2, 0.2);
  }
  y -= 62;

  // Metadata 2-column grid
  if (doc.metadataPairs.length > 0) {
    for (let i = 0; i < doc.metadataPairs.length; i += 2) {
      ensureSpace(22);
      const left = doc.metadataPairs[i];
      if (!left) continue;
      const right = doc.metadataPairs[i + 1];
      drawText(`${left.label}:`, marginX, y, 8.5, true, 0.35, 0.4, 0.48);
      drawText(left.value.slice(0, 38), marginX + 95, y, 9, false);
      if (right) {
        drawText(`${right.label}:`, marginX + 265, y, 8.5, true, 0.35, 0.4, 0.48);
        drawText(right.value.slice(0, 36), marginX + 358, y, 9, false);
      }
      y -= 16;
    }
    y -= 6;
    drawLine(marginX, y, pageWidth - marginX, y);
    y -= 16;
  }

  // Narrative Paragraphs (HR Letters)
  if (doc.paragraphs && doc.paragraphs.length > 0) {
    for (const para of doc.paragraphs) {
      const lines = wrapText(para, 92);
      for (const line of lines) {
        ensureSpace(15);
        if (line) {
          drawText(line, marginX, y, 10, false, 0.1, 0.12, 0.16);
        }
        y -= 14;
      }
      y -= 4;
    }
  }

  // Payslip / Settlement Comparison Table
  if (doc.table && doc.table.rows.length > 0) {
    ensureSpace(34);
    drawRect(marginX, y - 6, contentWidth, 20, [0.92, 0.94, 0.97]);
    drawText(doc.table.leftHeader, marginX + 8, y, 9, true, 0.12, 0.2, 0.35);
    if (doc.table.rightHeader) {
      drawText(doc.table.rightHeader, marginX + contentWidth / 2 + 8, y, 9, true, 0.12, 0.2, 0.35);
    }
    y -= 20;

    for (const row of doc.table.rows) {
      ensureSpace(18);
      if (row.isTotal) {
        drawLine(marginX, y + 10, pageWidth - marginX, y + 10, 0.72, 0.8);
      }
      drawText(row.leftLabel.slice(0, 30), marginX + 8, y, 9, Boolean(row.isTotal));
      drawText(row.leftValue.slice(0, 18), marginX + 175, y, 9, Boolean(row.isTotal));
      if (row.rightLabel) {
        drawText(row.rightLabel.slice(0, 28), marginX + contentWidth / 2 + 8, y, 9, Boolean(row.isTotal));
      }
      if (row.rightValue) {
        drawText(row.rightValue.slice(0, 18), marginX + contentWidth - 95, y, 9, Boolean(row.isTotal));
      }
      y -= 16;
    }
    y -= 6;
  }

  // Highlight Box (Net Pay / F&F Payable)
  if (doc.highlightBox) {
    ensureSpace(48);
    drawRect(marginX, y - 30, contentWidth, 38, [0.93, 0.97, 0.94]);
    drawText(doc.highlightBox.label, marginX + 12, y - 6, 9, true, 0.1, 0.35, 0.2);
    drawText(doc.highlightBox.primaryValue, marginX + 12, y - 22, 13, true, 0.06, 0.28, 0.14);
    if (doc.highlightBox.secondaryText) {
      drawText(doc.highlightBox.secondaryText.slice(0, 60), marginX + 200, y - 16, 8.5, false, 0.22, 0.3, 0.25);
    }
    y -= 48;
  }

  // Footer
  ensureSpace(16 + doc.footerLines.length * 12);
  drawLine(marginX, y, pageWidth - marginX, y, 0.85, 0.6);
  y -= 14;
  for (const line of doc.footerLines) {
    drawText(line.slice(0, 105), marginX, y, 8, false, 0.42, 0.46, 0.52);
    y -= 11;
  }

  // Assemble PDF objects cleanly with exact byte offsets
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font F1 Helvetica, 4: Font F2 Helvetica-Bold
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  const pageObjNums: number[] = [];
  let nextObjNum = 5;
  const pageAndStreamObjects: Array<{ num: number; body: string }> = [];

  for (const pageCmds of pages) {
    const pageNum = nextObjNum++;
    const streamNum = nextObjNum++;
    pageObjNums.push(pageNum);
    const streamBody = pageCmds.join("\n");
    const streamLen = Buffer.byteLength(streamBody, "latin1");
    pageAndStreamObjects.push({
      num: pageNum,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamNum} 0 R >>`
    });
    pageAndStreamObjects.push({
      num: streamNum,
      body: `<< /Length ${streamLen} >>\nstream\n${streamBody}\nendstream`
    });
  }

  objects.push(`<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageObjNums.length} >>`);
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  for (const obj of pageAndStreamObjects) {
    objects.push(obj.body);
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefStart = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(pdf, "latin1"));
}
