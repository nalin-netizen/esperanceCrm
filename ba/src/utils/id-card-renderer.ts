/**
 * Esperance Official Employee ID Card SVG & CR80 Print-Ready PDF Renderer.
 *
 * Matches the Esperance portrait CR80 card visual identity (53.98mm x 85.60mm)
 * and dynamically binds every element to editable Supabase template + company
 * settings + employee record + private R2 photo + real QR code matrix.
 */

import { generateQrMatrix, qrMatrixToSvgPaths } from "./qr-matrix";

export interface IdCardRenderData {
  brandName: string;
  companyLegalName: string;
  officeAddress: string;
  officialEmail: string;
  website: string;
  authorizedSignatoryName: string;
  primaryColor: string;
  secondaryColor: string;
  lightBgColor: string;
  orientation: "portrait" | "landscape";
  taglineText: string;
  disclaimerText: string;
  returnInstructions: string;
  showBloodGroup: boolean;
  showEmergencyContact: boolean;
  showDepartment: boolean;
  showValidThru: boolean;
  showQr: boolean;
  showSignatory: boolean;
  employeeName: string;
  employeeCode: string;
  designation: string;
  department: string;
  baseLocation: string;
  cardNumber: string;
  issuedMonthLabel: string;
  validThruLabel: string;
  bloodGroup: string | null;
  emergencyPhoneDisplay: string | null;
  photoDataOrUrl: string | null;
  qrVerifyUrl: string;
}

function escXml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function splitTwoLines(name: string): [string, string] {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return [parts[0] ?? "Employee", ""];
  if (parts.length === 2) return [parts[0]!, parts[1]!];
  const mid = Math.ceil(parts.length / 2);
  return [parts.slice(0, mid).join(" "), parts.slice(mid).join(" ")];
}

function renderEsperanceMiniLogo(x: number, y: number, wordColor: string, primaryColor: string, brandName: string): string {
  const label = escXml(brandName.toLowerCase());
  return `
    <g transform="translate(${x},${y})">
      <circle cx="10" cy="11" r="8.5" fill="none" stroke="${primaryColor}" stroke-width="2.4" stroke-dasharray="40 12" stroke-dashoffset="5"/>
      <circle cx="10" cy="11" r="5" fill="none" stroke="${primaryColor}" stroke-width="1.8" stroke-dasharray="22 10"/>
      <path d="M9 12 L15 6 M11 6 H15 V10" fill="none" stroke="${primaryColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="18.5" cy="4.2" r="1.4" fill="${primaryColor}"/>
      <text x="24" y="15" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" letter-spacing="-0.3" fill="${wordColor}">${label}</text>
    </g>
  `;
}

export function renderIdCardFrontSvg(d: IdCardRenderData): string {
  const w = d.orientation === "landscape" ? 514 : 324;
  const h = d.orientation === "landscape" ? 324 : 514;
  const [line1, line2] = splitTwoLines(d.employeeName);
  const safePhoto = d.photoDataOrUrl ? escXml(d.photoDataOrUrl) : null;

  if (d.orientation === "landscape") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" role="img" aria-label="Employee ID Card Front">
      <defs>
        <clipPath id="empPhotoClipL"><circle cx="102" cy="154" r="62"/></clipPath>
      </defs>
      <rect width="${w}" height="${h}" rx="18" fill="${d.lightBgColor}"/>
      ${renderEsperanceMiniLogo(24, 22, d.secondaryColor, d.primaryColor, d.brandName)}
      <text x="490" y="30" text-anchor="end" font-family="ui-monospace, monospace" font-size="9" fill="#7A7C75">MEMBER CARD · ${escXml(d.cardNumber)}</text>
      <circle cx="102" cy="154" r="78" fill="none" stroke="${d.primaryColor}" stroke-width="16" stroke-dasharray="320 90" stroke-dashoffset="25"/>
      <circle cx="102" cy="154" r="62" fill="#E3E3DC"/>
      ${safePhoto
        ? `<image href="${safePhoto}" x="40" y="92" width="124" height="124" preserveAspectRatio="xMidYMid slice" clip-path="url(#empPhotoClipL)"/>`
        : `<circle cx="102" cy="138" r="22" fill="#C4C5BD"/><path d="M56 206 C62 174 142 174 148 206" fill="#C4C5BD"/>`}
      <circle cx="182" cy="96" r="11" fill="${d.primaryColor}"/>
      <text x="210" y="132" font-family="Inter, Arial, sans-serif" font-size="26" font-weight="800" fill="${d.secondaryColor}">${escXml(d.employeeName)}</text>
      <text x="210" y="160" font-family="Inter, Arial, sans-serif" font-size="13" fill="#6E7168">${escXml(d.designation || "Team Member")}</text>
      ${d.showDepartment ? `<text x="210" y="182" font-family="Inter, Arial, sans-serif" font-size="12" font-weight="600" fill="${d.secondaryColor}">${escXml(d.department || "General")}</text>` : ""}
      <path d="M0 258 H514 V306 A18 18 0 0 1 496 324 H18 A18 18 0 0 1 0 306 Z" fill="${d.secondaryColor}"/>
      <text x="24" y="280" font-family="ui-monospace, monospace" font-size="8.5" fill="#7C8074">EMP ID</text>
      <text x="24" y="300" font-family="ui-monospace, monospace" font-size="12.5" font-weight="600" fill="#FFFFFF">${escXml(d.employeeCode)}</text>
      <text x="190" y="280" font-family="ui-monospace, monospace" font-size="8.5" fill="#7C8074">BASE</text>
      <text x="190" y="300" font-family="ui-monospace, monospace" font-size="12.5" font-weight="600" fill="#FFFFFF">${escXml(d.baseLocation)}</text>
      ${d.showValidThru ? `<text x="355" y="280" font-family="ui-monospace, monospace" font-size="8.5" fill="#7C8074">VALID THRU</text><text x="355" y="300" font-family="ui-monospace, monospace" font-size="12.5" font-weight="600" fill="#FFFFFF">${escXml(d.validThruLabel)}</text>` : ""}
      <rect x="24" y="313" width="466" height="2.5" fill="${d.primaryColor}"/>
    </svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 324 514" width="100%" height="100%" role="img" aria-label="Employee ID Card Front">
    <defs>
      <clipPath id="empPhotoClipP"><circle cx="152" cy="202" r="82"/></clipPath>
    </defs>
    <rect width="324" height="514" rx="18" fill="${d.lightBgColor}"/>
    <rect x="136" y="16" width="52" height="9" rx="4.5" fill="#E3E2DC"/>
    ${renderEsperanceMiniLogo(24, 38, d.secondaryColor, d.primaryColor, d.brandName)}
    <text x="298" y="46" text-anchor="end" font-family="ui-monospace, monospace" font-size="8.5" letter-spacing="0.8" fill="#8A8C85">MEMBER CARD</text>
    <text x="298" y="59" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" font-weight="600" fill="${d.secondaryColor}">${escXml(d.cardNumber)}</text>

    <!-- Esperance Signature Ring + Diagonal Arrow + Dot -->
    <g>
      <path d="M214 128 A98 98 0 1 0 242 238" fill="none" stroke="${d.primaryColor}" stroke-width="24" stroke-linecap="butt"/>
      <line x1="205" y1="158" x2="246" y2="128" stroke="${d.primaryColor}" stroke-width="22" stroke-linecap="butt"/>
      <polygon points="212,118 262,116 244,162" fill="${d.primaryColor}"/>
      <circle cx="284" cy="116" r="15" fill="${d.primaryColor}"/>
    </g>

    <circle cx="152" cy="202" r="82" fill="#DFDFD9"/>
    ${safePhoto
      ? `<image href="${safePhoto}" x="70" y="120" width="164" height="164" preserveAspectRatio="xMidYMid slice" clip-path="url(#empPhotoClipP)"/>`
      : `<circle cx="152" cy="180" r="28" fill="#C4C5BD"/><path d="M98 262 C108 220 196 220 206 262" fill="#C4C5BD"/>`}

    <text x="24" y="366" font-family="Inter, Arial, sans-serif" font-size="33" font-weight="800" letter-spacing="-0.6" fill="${d.secondaryColor}">${escXml(line1)}</text>
    ${line2 ? `<text x="24" y="400" font-family="Inter, Arial, sans-serif" font-size="33" font-weight="800" letter-spacing="-0.6" fill="${d.secondaryColor}">${escXml(line2)}</text>` : ""}

    <text x="24" y="426" font-family="Inter, Arial, sans-serif" font-size="12.5" fill="#6E7168">${escXml(d.designation || "Employee")}</text>
    ${d.showDepartment ? `<text x="300" y="426" text-anchor="end" font-family="Inter, Arial, sans-serif" font-size="12.5" font-weight="500" fill="${d.secondaryColor}">${escXml(d.department || "General")}</text>` : ""}

    <!-- Dark Bottom Bar -->
    <path d="M0 446 H324 V496 A18 18 0 0 1 306 514 H18 A18 18 0 0 1 0 496 Z" fill="${d.secondaryColor}"/>
    <line x1="108" y1="464" x2="108" y2="492" stroke="#2D3028" stroke-width="1"/>
    <line x1="208" y1="464" x2="208" y2="492" stroke="#2D3028" stroke-width="1"/>

    <text x="24" y="472" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#7C8074">EMP ID</text>
    <text x="24" y="489" font-family="ui-monospace, monospace" font-size="11.5" font-weight="600" fill="#F2F2ED">${escXml(d.employeeCode)}</text>

    <text x="120" y="472" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#7C8074">BASE</text>
    <text x="120" y="489" font-family="ui-monospace, monospace" font-size="11.5" font-weight="600" fill="#F2F2ED">${escXml(d.baseLocation.slice(0, 12))}</text>

    ${d.showValidThru ? `<text x="220" y="472" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#7C8074">VALID THRU</text><text x="220" y="489" font-family="ui-monospace, monospace" font-size="11.5" font-weight="600" fill="#F2F2ED">${escXml(d.validThruLabel)}</text>` : ""}

    <rect x="24" y="502" width="276" height="2" fill="${d.primaryColor}"/>
  </svg>`;
}

export function renderIdCardBackSvg(d: IdCardRenderData): string {
  const words = d.taglineText.trim().split(/\s+/);
  const lastWord = words.length > 1 ? words.pop()! : "";
  const leadingTagline = words.join(" ");
  const tagWords = leadingTagline.split(" ");
  const lineA = tagWords.slice(0, 3).join(" ");
  const lineB = tagWords.slice(3).join(" ");

  const qrMatrix = d.showQr ? generateQrMatrix(d.qrVerifyUrl) : null;
  const qrPaths = qrMatrix ? qrMatrixToSvgPaths(qrMatrix, 241, 304, 52) : "";

  const addressLines = d.officeAddress.split(",").map((p) => p.trim()).filter(Boolean);
  const addr1 = addressLines.slice(0, 2).join(", ");
  const addr2 = addressLines.slice(2, 4).join(", ");
  const addr3 = addressLines.slice(4).join(", ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 324 514" width="100%" height="100%" role="img" aria-label="Employee ID Card Back">
    <rect width="324" height="514" rx="18" fill="${d.secondaryColor}"/>
    <!-- Subtle Brand Watermark Ring -->
    <path d="M250 110 A160 160 0 1 0 280 390" fill="none" stroke="${d.primaryColor}" stroke-opacity="0.06" stroke-width="58"/>
    <rect x="136" y="16" width="52" height="9" rx="4.5" fill="#2A2D24"/>
    ${renderEsperanceMiniLogo(24, 38, "#FFFFFF", d.primaryColor, d.brandName)}

    <text x="24" y="108" font-family="Inter, Arial, sans-serif" font-size="25" font-weight="800" fill="#F4F4EE">${escXml(lineA)}</text>
    <text x="24" y="137" font-family="Inter, Arial, sans-serif" font-size="25" font-weight="800" fill="#F4F4EE">${escXml(lineB)}${lineB ? " " : ""}<tspan fill="${d.primaryColor}">${lastWord && lineB.length <= 16 ? escXml(lastWord) : ""}</tspan></text>
    ${lastWord && lineB.length > 16 ? `<text x="24" y="166" font-family="Inter, Arial, sans-serif" font-size="25" font-weight="800" fill="${d.primaryColor}">${escXml(lastWord)}</text>` : ""}

    <line x1="24" y1="186" x2="300" y2="186" stroke="#282B22" stroke-width="1"/>
    ${d.showBloodGroup ? `<text x="24" y="206" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#787C70">BLOOD GROUP</text><text x="24" y="224" font-family="ui-monospace, monospace" font-size="12.5" fill="#F4F4EE">${escXml(d.bloodGroup || "—")}</text>` : ""}
    ${d.showEmergencyContact ? `<text x="120" y="206" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#787C70">EMERGENCY</text><text x="120" y="224" font-family="ui-monospace, monospace" font-size="12.5" fill="#F4F4EE">${escXml(d.emergencyPhoneDisplay || "HR Helpdesk")}</text>` : ""}

    <line x1="24" y1="238" x2="300" y2="238" stroke="#282B22" stroke-width="1"/>
    <text x="24" y="256" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#787C70">ISSUED</text>
    <text x="24" y="274" font-family="ui-monospace, monospace" font-size="12.5" fill="#F4F4EE">${escXml(d.issuedMonthLabel)}</text>

    ${d.showSignatory ? `
      <text x="120" y="256" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#787C70">AUTHORISED SIGNATORY</text>
      <path d="M122 276 C130 264, 140 278, 150 268 C160 258, 170 280, 182 269" fill="none" stroke="#E5E5DF" stroke-width="1.8" stroke-linecap="round"/>
    ` : ""}

    <line x1="24" y1="292" x2="220" y2="292" stroke="#282B22" stroke-width="1"/>
    <text x="24" y="310" font-family="ui-monospace, monospace" font-size="8" letter-spacing="0.8" fill="#787C70">${escXml(d.returnInstructions)}</text>
    <text x="24" y="325" font-family="Inter, Arial, sans-serif" font-size="11" font-weight="700" fill="#FFFFFF">${escXml(d.brandName)}</text>
    <text x="24" y="340" font-family="Inter, Arial, sans-serif" font-size="9.5" fill="#9A9E93">${escXml(addr1)}</text>
    ${addr2 ? `<text x="24" y="353" font-family="Inter, Arial, sans-serif" font-size="9.5" fill="#9A9E93">${escXml(addr2)}</text>` : ""}
    ${addr3 ? `<text x="24" y="366" font-family="Inter, Arial, sans-serif" font-size="9.5" fill="#9A9E93">${escXml(addr3)}</text>` : ""}

    ${qrMatrix ? `<rect x="234" y="297" width="66" height="66" rx="10" fill="#FFFFFF"/>${qrPaths}` : ""}

    <text x="24" y="422" font-family="Inter, Arial, sans-serif" font-size="8.5" fill="#7C8074">${escXml(d.disclaimerText.slice(0, 56))}</text>
    <text x="24" y="434" font-family="Inter, Arial, sans-serif" font-size="8.5" fill="#7C8074">${escXml(d.disclaimerText.slice(56, 115))}</text>

    <line x1="24" y1="454" x2="300" y2="454" stroke="#282B22" stroke-width="1"/>
    <text x="24" y="476" font-family="ui-monospace, monospace" font-size="10" fill="#E5E5DF">${escXml(d.officialEmail)}</text>
    <text x="300" y="476" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="${d.primaryColor}">${escXml(d.website)}</text>
    <rect x="24" y="498" width="276" height="2" fill="${d.primaryColor}"/>
  </svg>`;
}

function hexToRgb01(hex: string, fallback: [number, number, number]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function escPdf(s: string): string {
  return String(s ?? "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/**
 * Builds a print-ready 2-page CR80 PDF (Page 1 Front, Page 2 Back) in exact
 * 53.98mm x 85.60mm (153.01pt x 242.65pt) dimensions with vector QR matrix.
 */
export function buildIdCardCr80Pdf(d: IdCardRenderData): Uint8Array {
  const pw = d.orientation === "landscape" ? 242.65 : 153.01;
  const ph = d.orientation === "landscape" ? 153.01 : 242.65;
  const [pr, pg, pb] = hexToRgb01(d.primaryColor, [0.64, 0.9, 0.21]);
  const [sr, sg, sb] = hexToRgb01(d.secondaryColor, [0.07, 0.07, 0.05]);
  const [lr, lg, lb] = hexToRgb01(d.lightBgColor, [0.96, 0.96, 0.94]);

  const frontCmds: string[] = [
    `${lr.toFixed(3)} ${lg.toFixed(3)} ${lb.toFixed(3)} rg 0 0 ${pw} ${ph} re f`,
    `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 12 ${ph - 22} 10 10 re f`,
    `BT /F2 9 Tf ${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} rg 1 0 0 1 25 ${ph - 20} Tm (${escPdf(d.brandName.toLowerCase())}) Tj ET`,
    `BT /F1 6 Tf 0.45 0.46 0.43 rg 1 0 0 1 ${pw - 48} ${ph - 19} Tm (${escPdf(d.cardNumber)}) Tj ET`,
    `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 24 ${ph - 125} ${pw - 48} 76 re f`,
    `0.91 0.91 0.89 rg 34 ${ph - 117} ${pw - 68} 60 re f`,
    `BT /F2 7 Tf 0.4 0.4 0.38 rg 1 0 0 1 46 ${ph - 90} Tm (${escPdf(d.employeeCode)}) Tj ET`,
    `BT /F2 13 Tf ${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} rg 1 0 0 1 12 68 Tm (${escPdf(d.employeeName.slice(0, 22))}) Tj ET`,
    `BT /F1 7.5 Tf 0.43 0.44 0.40 rg 1 0 0 1 12 54 Tm (${escPdf(`${d.designation} | ${d.department}`.slice(0, 34))}) Tj ET`,
    `${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} rg 0 0 ${pw} 42 re f`,
    `BT /F1 5.5 Tf 0.5 0.52 0.48 rg 1 0 0 1 12 30 Tm (EMP ID) Tj ET`,
    `BT /F2 7 Tf 1 1 1 rg 1 0 0 1 12 18 Tm (${escPdf(d.employeeCode)}) Tj ET`,
    `BT /F1 5.5 Tf 0.5 0.52 0.48 rg 1 0 0 1 68 30 Tm (BASE) Tj ET`,
    `BT /F2 7 Tf 1 1 1 rg 1 0 0 1 68 18 Tm (${escPdf(d.baseLocation.slice(0, 10))}) Tj ET`,
    `BT /F1 5.5 Tf 0.5 0.52 0.48 rg 1 0 0 1 112 30 Tm (VALID) Tj ET`,
    `BT /F2 7 Tf 1 1 1 rg 1 0 0 1 112 18 Tm (${escPdf(d.validThruLabel)}) Tj ET`,
    `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 12 6 ${pw - 24} 1.8 re f`
  ];

  const qr = d.showQr ? generateQrMatrix(d.qrVerifyUrl) : null;
  const backCmds: string[] = [
    `${sr.toFixed(3)} ${sg.toFixed(3)} ${sb.toFixed(3)} rg 0 0 ${pw} ${ph} re f`,
    `BT /F2 9 Tf 1 1 1 rg 1 0 0 1 12 ${ph - 20} Tm (${escPdf(d.brandName.toLowerCase())}) Tj ET`,
    `BT /F2 10 Tf ${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 1 0 0 1 12 ${ph - 44} Tm (${escPdf(d.taglineText.slice(0, 30))}) Tj ET`,
    `BT /F1 5.5 Tf 0.55 0.57 0.52 rg 1 0 0 1 12 ${ph - 72} Tm (BLOOD: ${escPdf(d.bloodGroup || "-")}  |  EMERGENCY: ${escPdf(d.emergencyPhoneDisplay || "HR")}) Tj ET`,
    `BT /F1 5.5 Tf 0.55 0.57 0.52 rg 1 0 0 1 12 ${ph - 86} Tm (ISSUED: ${escPdf(d.issuedMonthLabel)}  |  SIGNATORY: ${escPdf(d.authorizedSignatoryName.slice(0, 14))}) Tj ET`,
    `BT /F2 6 Tf 1 1 1 rg 1 0 0 1 12 ${ph - 110} Tm (${escPdf(d.returnInstructions)}) Tj ET`,
    `BT /F1 5.5 Tf 0.72 0.74 0.70 rg 1 0 0 1 12 ${ph - 122} Tm (${escPdf(d.officeAddress.slice(0, 36))}) Tj ET`,
    `BT /F1 5.5 Tf 0.72 0.74 0.70 rg 1 0 0 1 12 ${ph - 131} Tm (${escPdf(d.officeAddress.slice(36, 72))}) Tj ET`,
    `BT /F1 5 Tf 0.6 0.62 0.58 rg 1 0 0 1 12 28 Tm (${escPdf(d.disclaimerText.slice(0, 48))}) Tj ET`,
    `BT /F1 6 Tf 0.9 0.9 0.88 rg 1 0 0 1 12 14 Tm (${escPdf(d.officialEmail)}) Tj ET`,
    `BT /F1 6 Tf ${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 1 0 0 1 ${pw - 64} 14 Tm (${escPdf(d.website)}) Tj ET`,
    `${pr.toFixed(3)} ${pg.toFixed(3)} ${pb.toFixed(3)} rg 12 6 ${pw - 24} 1.8 re f`
  ];

  if (qr) {
    const qBox = 44;
    const qx = pw - qBox - 12;
    const qy = 48;
    backCmds.push(`1 1 1 rg ${qx} ${qy} ${qBox} ${qBox} re f`);
    const pad = 3;
    const cell = (qBox - pad * 2) / qr.length;
    backCmds.push("0.07 0.07 0.05 rg");
    for (let r = 0; r < qr.length; r += 1) {
      for (let c = 0; c < qr.length; c += 1) {
        if (qr[r]![c]) {
          const rx = qx + pad + c * cell;
          const ry = qy + qBox - pad - (r + 1) * cell;
          backCmds.push(`${rx.toFixed(2)} ${ry.toFixed(2)} ${(cell + 0.05).toFixed(2)} ${(cell + 0.05).toFixed(2)} re f`);
        }
      }
    }
  }

  const s1 = frontCmds.join("\n");
  const s2 = backCmds.join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [5 0 R 7 0 R] /Count 2 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>`,
    `<< /Length ${Buffer.byteLength(s1, "latin1")} >>\nstream\n${s1}\nendstream`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 8 0 R >>`,
    `<< /Length ${Buffer.byteLength(s2, "latin1")} >>\nstream\n${s2}\nendstream`
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objs.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(Buffer.from(pdf, "latin1"));
}
