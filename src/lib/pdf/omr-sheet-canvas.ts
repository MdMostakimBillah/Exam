"use client";

import {
  OMR_A4_H_MM,
  OMR_A4_W_MM,
  OMR_BENGALI_QUESTION_NUMS,
  OMR_FONT_BN,
  OMR_FONT_NUM,
  OMR_INK,
  OMR_OFFSET_X,
  OMR_OFFSET_Y,
  OMR_PINK,
  OMR_PX_PER_MM,
  OMR_RED,
  OMR_SEC1_BUBBLE_STEP,
  OMR_SEC1_BUBBLE_Y0,
  OMR_SEC1_COL_W,
  OMR_SEC1_EXTRA_HEADER_Y2,
  OMR_SEC1_EXTRA_X1,
  OMR_SEC1_EXTRA_X2,
  OMR_SEC1_HEADER_Y1,
  OMR_SEC1_HEADER_Y2,
  OMR_SEC1_REG_X1,
  OMR_SEC1_ROLL_X1,
  OMR_SEC1_WRITE_Y1,
  OMR_SEC1_WRITE_Y2,
  OMR_SECTION1_INFO_BOXES,
  OMR_SECTION1_INFO_Y1,
  OMR_SECTION1_INFO_Y2,
  OMR_SECTION2_INFO_BOXES,
  OMR_SECTION2_INFO_Y1,
  OMR_SECTION2_INFO_Y2,
  OMR_TIMING_GROUPS,
  OMR_UNIFORM_SCALE,
  fitCodeDigits,
  formatSerialDigits,
  type OmrInfoBoxSpec,
  type OmrSheetView,
} from "@/lib/omr/omr-spec";
import { waitForFonts, waitForImages } from "@/lib/pdf/admit-card-pdf";

const A4_W_PX = OMR_A4_W_MM * OMR_PX_PER_MM;
const A4_H_PX = OMR_A4_H_MM * OMR_PX_PER_MM;
const SCALE = 1.65; // ~1310 × 1852 px — sharp red/black OMR circles, fast multi-page PDF

const FONT_BN = OMR_FONT_BN;
const FONT_NUM = OMR_FONT_NUM;

const TIRO_BANGLA_STYLESHEET =
  "https://fonts.googleapis.com/css2?family=Tiro+Bangla:ital@0;1&display=swap";
const OMR_BN_SAMPLE =
  "বাংলাদেশ মাদ্রাসা এসোসিয়েশন পরীক্ষা নিয়ন্ত্রণ বিভাগ রোল নম্বর রেজিস্ট্রেশন নং ০১২৩৪৫৬৭৮৯ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function hasTiroBanglaLoaded(fontSet: FontFaceSet): boolean {
  const loaded = Array.from(fontSet).filter(
    (f) => f.family.replace(/['"]/g, "") === "Tiro Bangla" && f.status === "loaded"
  );
  // Google Fonts splits Tiro Bangla into bengali + latin-ext + latin subsets;
  // verify at least one Bengali-covering face (or >1 subset) is loaded, plus check().
  return loaded.length > 0 && fontSet.check('400 22px "Tiro Bangla"', "বাংলাদেশ");
}

/**
 * Loads Google Font `Tiro Bangla` (used exclusively by OMR sheets), passing a
 * Bengali + Latin sample string to `FontFaceSet.load()` so both the `bengali`
 * and `latin` unicode-range `.woff2` subsets are downloaded before Canvas 2D draws.
 */
export async function ensureOmrFontsLoaded(targetDoc: Document = document): Promise<void> {
  if (typeof window === "undefined") return;
  const fontSet = targetDoc.fonts;
  if (!fontSet) return;

  if (hasTiroBanglaLoaded(fontSet)) return;

  // Ensure the Tiro Bangla Google Fonts <link> is attached in head
  if (targetDoc.head && !targetDoc.head.querySelector(`link[href="${TIRO_BANGLA_STYLESHEET}"]`)) {
    const link = targetDoc.createElement("link");
    link.rel = "stylesheet";
    link.href = TIRO_BANGLA_STYLESHEET;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 6000);
      link.onload = () => { clearTimeout(timer); resolve(); };
      link.onerror = () => { clearTimeout(timer); resolve(); };
      targetDoc.head.appendChild(link);
    });
  }

  await fontSet.ready;

  // Passing OMR_BN_SAMPLE forces the browser to fetch the `bengali` unicode-range
  // subset (U+0980-09FE), which `fonts.load(font)` without text skips.
  await Promise.race([
    Promise.all([
      fontSet.load('400 22px "Tiro Bangla"', OMR_BN_SAMPLE).catch(() => []),
      fontSet.load('700 22px "Tiro Bangla"', OMR_BN_SAMPLE).catch(() => []),
      fontSet.load('italic 400 22px "Tiro Bangla"', OMR_BN_SAMPLE).catch(() => []),
    ]),
    new Promise<void>((resolve) => setTimeout(resolve, 6000)),
  ]);

  await fontSet.ready;
}

function bx(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  opts?: { fill?: string; stroke?: string; lineWidth?: number }
) {
  const w = x2 - x1;
  const h = y2 - y1;
  if (opts?.fill) {
    ctx.fillStyle = opts.fill;
    ctx.fillRect(x1, y1, w, h);
  }
  ctx.strokeStyle = opts?.stroke || OMR_RED;
  ctx.lineWidth = opts?.lineWidth ?? 1.5;
  ctx.strokeRect(x1, y1, w, h);
}

function tx(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  size = 17,
  opts?: { bold?: boolean; color?: string; underline?: boolean; align?: CanvasTextAlign; font?: string }
) {
  const weight = opts?.bold === false ? 400 : 700;
  ctx.font = `${weight} ${size}px ${opts?.font || FONT_BN}`;
  ctx.fillStyle = opts?.color || OMR_INK;
  ctx.textAlign = opts?.align || "center";
  ctx.textBaseline = "middle";
  const lines = text.split("\n");
  const lineH = size * 1.25;
  const startY = cy - ((lines.length - 1) * lineH) / 2;
  lines.forEach((line, idx) => {
    const ly = startY + idx * lineH;
    ctx.fillText(line, cx, ly);
    if (opts?.underline) {
      const m = ctx.measureText(line);
      const ux =
        ctx.textAlign === "center"
          ? cx - m.width / 2
          : ctx.textAlign === "right"
          ? cx - m.width
          : cx;
      ctx.strokeStyle = opts?.color || OMR_INK;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(ux, ly + size * 0.52);
      ctx.lineTo(ux + m.width, ly + size * 0.52);
      ctx.stroke();
    }
  });
}

/** Word-wraps text cleanly within `maxWidth`, breaking oversized tokens char-by-char. */
function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  ctx.font = font;
  if (maxWidth <= 4 || ctx.measureText(clean).width <= maxWidth) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let line = "";

  const pushWord = (word: string) => {
    if (ctx.measureText(word).width <= maxWidth) {
      line = word;
      return;
    }
    let part = "";
    for (const ch of word) {
      if (ctx.measureText(part + ch).width <= maxWidth) {
        part += ch;
      } else {
        if (part) lines.push(part);
        part = ch;
      }
    }
    line = part;
  };

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else if (!line) {
      pushWord(word);
    } else {
      lines.push(line);
      pushWord(word);
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawCandidateInfo(
  ctx: CanvasRenderingContext2D,
  studentName?: string,
  studentMeta?: string
) {
  const nameFont = `700 14px ${FONT_NUM}`;
  const metaFont = `400 11px ${FONT_NUM}`;
  const maxWidth = 214;
  const nameLines = studentName ? wrapCanvasText(ctx, studentName, maxWidth, nameFont).slice(0, 2) : [];
  const metaLines = studentMeta ? wrapCanvasText(ctx, studentMeta, maxWidth, metaFont).slice(0, 3) : [];
  const nameLineH = 17;
  const metaLineH = 14;
  const gap = nameLines.length > 0 && metaLines.length > 0 ? 4 : 0;
  const totalH = nameLines.length * nameLineH + metaLines.length * metaLineH + gap;
  // Center vertically inside (312..428)
  let y = 370 - totalH / 2;

  ctx.fillStyle = OMR_INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (nameLines.length > 0) {
    ctx.font = nameFont;
    for (const line of nameLines) {
      ctx.fillText(line, 1064, y + nameLineH / 2);
      y += nameLineH;
    }
  }
  y += gap;
  if (metaLines.length > 0) {
    ctx.font = metaFont;
    for (const line of metaLines) {
      ctx.fillText(line, 1064, y + metaLineH / 2);
      y += metaLineH;
    }
  }
}

function txVertical(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  size = 14,
  bold = true
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 2);
  tx(ctx, 0, 0, text, size, { bold });
  ctx.restore();
}

function bub(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  digit: string | number,
  isFilled: boolean
) {
  const r = 8.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isFilled ? OMR_INK : "#ffffff";
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = isFilled ? OMR_INK : OMR_RED;
  ctx.stroke();

  if (!isFilled) {
    ctx.font = `400 11px ${FONT_NUM}`;
    ctx.fillStyle = OMR_RED;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(digit), cx, cy + 0.5);
  }
}

function drawBubbleCol(
  ctx: CanvasRenderingContext2D,
  cx: number,
  w: number,
  p: number,
  rows: Array<{ digit: number; y: number; shade: boolean; marked?: boolean }>
) {
  for (const row of rows) {
    bx(ctx, cx - w / 2, row.y - p / 2, cx + w / 2, row.y + p / 2, {
      fill: row.shade ? OMR_PINK : undefined,
    });
    bub(ctx, cx, row.y, row.digit, Boolean(row.marked));
  }
}

function buildDigitRows(
  y0: number,
  p: number,
  from: number,
  to: number,
  shade: boolean,
  markedDigit?: string
) {
  const rows: Array<{ digit: number; y: number; shade: boolean; marked?: boolean }> = [];
  for (let d = from; d <= to; d++) {
    rows.push({
      digit: d,
      y: y0 + p * (d - from),
      shade,
      marked: markedDigit !== undefined && markedDigit !== "" && Number(markedDigit) === d,
    });
  }
  return rows;
}

function drawTimingMarks(ctx: CanvasRenderingContext2D, y1: number, y2: number, dx: number, my: number) {
  bx(ctx, 188, y1, 1180, y2);
  tx(ctx, 684, y1 + 12, "এই বক্সের মধ্যে কোনো দাগ দেয়া যাবে না", 14);
  for (const [x0, pattern] of OMR_TIMING_GROUPS) {
    let x = x0 + dx;
    for (const ch of pattern) {
      if (ch === "■") {
        ctx.fillStyle = OMR_INK;
        ctx.fillRect(x, my - 6, 17, 12);
        x += 18;
      } else if (ch === "○") {
        ctx.beginPath();
        ctx.arc(x + 7.5, my + 0.5, 7.5, 0, Math.PI * 2);
        ctx.strokeStyle = OMR_INK;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        x += 17;
      } else {
        x += 10;
      }
    }
  }
}

function drawInfoBoxesRow(
  ctx: CanvasRenderingContext2D,
  view: OmrSheetView,
  boxes: readonly OmrInfoBoxSpec[],
  y1: number,
  y2: number
) {
  const cy = (y1 + y2) / 2;
  const dotY = y2 - Math.round((y2 - y1) * 0.26);

  for (const spec of boxes) {
    bx(ctx, spec.x1, y1, spec.x2, y2);

    ctx.font = `700 16px ${FONT_BN}`;
    ctx.fillStyle = OMR_INK;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const labelX = spec.x1 + 10;
    ctx.fillText(spec.label, labelX, cy + 1);
    const labelW = ctx.measureText(spec.label).width;

    const lineStartX = labelX + labelW + 6;
    const lineEndX = spec.x2 - 10;
    if (lineEndX > lineStartX) {
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = "#333333";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(lineStartX, dotY);
      ctx.lineTo(lineEndX, dotY);
      ctx.stroke();
      ctx.restore();

      const val = (view[spec.field] || "").trim();
      if (val) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(lineStartX, y1 + 2, lineEndX - lineStartX, y2 - y1 - 4);
        ctx.clip();
        ctx.font = `700 14px ${FONT_BN}`;
        ctx.fillStyle = OMR_INK;
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.fillText(val, lineStartX + 3, dotY - 2);
        ctx.restore();
      }
    }
  }
}

function drawSerialBoxes(
  ctx: CanvasRenderingContext2D,
  digits: string[],
  y1: number,
  y2: number
) {
  const cy = (y1 + y2) / 2;
  digits.forEach((d, i) => {
    const x = 913 + i * 33.8;
    bx(ctx, x, y1, x + 33.8, y2, { stroke: "#dd3333" });
    tx(ctx, x + 17, cy + 0.5, d, 15, { bold: false, font: FONT_NUM });
  });
}

function drawTitles(ctx: CanvasRenderingContext2D, cx: number, y: number, view: OmrSheetView) {
  tx(ctx, cx, y, view.title1, 22);
  tx(ctx, cx, y + 34, view.title2, 20);
  tx(ctx, cx, y + 68, view.title3, 21);
}

const qrMatrixCache = new Map<string, any>();

function drawQrCode(
  ctx: CanvasRenderingContext2D,
  QRCodeMod: { create: (text: string, opts?: any) => any },
  x: number,
  y: number,
  sz: number,
  text: string
) {
  try {
    const key = text || "OMR";
    let qr = qrMatrixCache.get(key);
    if (!qr) {
      qr = QRCodeMod.create(key, { errorCorrectionLevel: "M" });
      if (qrMatrixCache.size > 256) qrMatrixCache.clear();
      qrMatrixCache.set(key, qr);
    }
    const n: number = qr.modules.size;
    const u = sz / n;
    ctx.fillStyle = OMR_INK;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) {
          ctx.fillRect(x + c * u, y + r * u, Math.ceil(u * 1.03), Math.ceil(u * 1.03));
        }
      }
    }
  } catch {
    bx(ctx, x, y, x + sz, y + sz, { stroke: OMR_INK });
  }
}

function drawFiducialX(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.beginPath();
  ctx.arc(cx, cy, 13, 0, Math.PI * 2);
  ctx.strokeStyle = OMR_INK;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.font = `700 20px ${FONT_NUM}`;
  ctx.fillStyle = OMR_INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("×", cx, cy + 1);
}

function drawDottedVLine(ctx: CanvasRenderingContext2D, x: number, y: number, h: number) {
  ctx.save();
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = "#333333";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + h);
  ctx.stroke();
  ctx.restore();
}

function drawScissorLine(ctx: CanvasRenderingContext2D, y: number) {
  ctx.save();
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = "#333333";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(168, y);
  ctx.lineTo(1180, y);
  ctx.stroke();
  ctx.restore();
  tx(ctx, 158, y - 1, "✂", 22, { bold: false });
}

/** Paints ONE complete OMR front page onto `ctx` (A4 Portrait scaled uniformly). */
export function renderOmrSheetOnCanvas(
  ctx: CanvasRenderingContext2D,
  view: OmrSheetView,
  QRCodeMod: { create: (text: string, opts?: any) => any }
) {
  ctx.save();
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, A4_W_PX, A4_H_PX);

  // Map 1275×1650 reference coordinates cleanly into A4 portrait
  ctx.translate(OMR_OFFSET_X, OMR_OFFSET_Y);
  ctx.scale(OMR_UNIFORM_SCALE, OMR_UNIFORM_SCALE);

  // Outer black frame + optical track lines + alignment fiducials
  bx(ctx, 73, 92, 1200, 1777, { stroke: OMR_INK });
  [100, 110, 168].forEach((x) => drawDottedVLine(ctx, x, 93, 1683));
  drawFiducialX(ctx, 137, 112);
  drawFiducialX(ctx, 1173, 112);
  drawFiducialX(ctx, 1173, 662);

  // 7-digit serial boxes (top-right of Section 1 and Section 2)
  const serialDigits = formatSerialDigits(view.serialNumber);
  drawSerialBoxes(ctx, serialDigits, 97, 120);

  // ── SECTION 1: Candidate & Invigilator OMR Part ────────────────────────
  drawQrCode(ctx, QRCodeMod, 190, 108, 100, view.qrText);
  drawTitles(ctx, 683, 131, view);
  drawInfoBoxesRow(ctx, view, OMR_SECTION1_INFO_BOXES, OMR_SECTION1_INFO_Y1, OMR_SECTION1_INFO_Y2);

  // Roll Number (6 digits) & Registration No (10 digits) — no Subject Code
  const drawSec1CodeBlock = (x1: number, title: string, digits: string[]) => {
    const x2 = x1 + digits.length * OMR_SEC1_COL_W;
    const headerCy = (OMR_SEC1_HEADER_Y1 + OMR_SEC1_HEADER_Y2) / 2;
    const writeCy = (OMR_SEC1_WRITE_Y1 + OMR_SEC1_WRITE_Y2) / 2;
    bx(ctx, x1, OMR_SEC1_HEADER_Y1, x2, OMR_SEC1_HEADER_Y2);
    tx(ctx, (x1 + x2) / 2, headerCy, title, 18);

    digits.forEach((rawDigit, c) => {
      const cx = x1 + OMR_SEC1_COL_W / 2 + OMR_SEC1_COL_W * c;
      const shade = c % 2 === 0;
      const d = rawDigit?.trim() || "";
      bx(
        ctx,
        cx - OMR_SEC1_COL_W / 2,
        OMR_SEC1_WRITE_Y1,
        cx + OMR_SEC1_COL_W / 2,
        OMR_SEC1_WRITE_Y2,
        { fill: shade ? OMR_PINK : undefined }
      );
      if (d) tx(ctx, cx, writeCy, d, 18, { font: FONT_NUM });
      drawBubbleCol(
        ctx,
        cx,
        OMR_SEC1_COL_W,
        OMR_SEC1_BUBBLE_STEP,
        buildDigitRows(
          OMR_SEC1_BUBBLE_Y0,
          OMR_SEC1_BUBBLE_STEP,
          0,
          9,
          shade,
          view.fillBubbles ? d : undefined
        )
      );
    });
  };

  drawSec1CodeBlock(OMR_SEC1_ROLL_X1, "রোল নম্বর", fitCodeDigits(view.roll, 6));
  drawSec1CodeBlock(
    OMR_SEC1_REG_X1,
    "রেজিস্ট্রেশন নং",
    fitCodeDigits(view.registrationNumber, 10)
  );

  // Extra answer sheet count (1-9)
  bx(ctx, OMR_SEC1_EXTRA_X1, OMR_SEC1_HEADER_Y1, OMR_SEC1_EXTRA_X2, OMR_SEC1_EXTRA_HEADER_Y2);
  tx(
    ctx,
    (OMR_SEC1_EXTRA_X1 + OMR_SEC1_EXTRA_X2) / 2,
    (OMR_SEC1_HEADER_Y1 + OMR_SEC1_EXTRA_HEADER_Y2) / 2,
    "অতিরিক্ত\nউত্তরপত্রের সংখ্যা",
    12
  );
  bx(ctx, OMR_SEC1_EXTRA_X1, OMR_SEC1_EXTRA_HEADER_Y2, OMR_SEC1_EXTRA_X2, OMR_SEC1_WRITE_Y2);
  drawBubbleCol(
    ctx,
    OMR_SEC1_EXTRA_X1 + OMR_SEC1_COL_W / 2,
    OMR_SEC1_COL_W,
    OMR_SEC1_BUBBLE_STEP,
    Array.from({ length: 9 }, (_, i) => ({
      digit: i + 1,
      y: OMR_SEC1_BUBBLE_Y0 + i * OMR_SEC1_BUBBLE_STEP,
      shade: i % 2 === 1,
    }))
  );

  // Candidate Name box
  bx(ctx, 948, 278, 1180, 435);
  tx(ctx, 1064, 293, "পরীক্ষার্থীর নাম", 18, { underline: true });
  if (view.studentName || view.studentMeta) {
    drawCandidateInfo(ctx, view.studentName, view.studentMeta);
  }

  // Invigilator signature box
  bx(ctx, 948, 473, 1180, 605);
  tx(ctx, 1064, 590, "ইনভিজিলেটরের স্বাক্ষর ও তারিখ", 13, { underline: true });

  // ── SCISSORS CUT 1 ────────────────────────────────────────────────────
  drawScissorLine(ctx, 637);
  tx(ctx, 318, 666, "পরীক্ষক/নিরীক্ষক/প্রধান পরীক্ষকের অংশ", 14, { bold: false });

  // ── SECTION 2: Examiner / Scrutinizer / Head Examiner Part ────────────
  drawSerialBoxes(ctx, serialDigits, 650, 673);
  drawTitles(ctx, 683, 665, view);
  drawInfoBoxesRow(ctx, view, OMR_SECTION2_INFO_BOXES, OMR_SECTION2_INFO_Y1, OMR_SECTION2_INFO_Y2);

  bx(ctx, 308, 793, 488, 874);
  tx(ctx, 398, 831, "পরীক্ষক কোড", 19);
  for (let c = 0; c < 6; c++) {
    const cx = 323 + 30 * c;
    const shade = c % 2 === 0;
    bx(ctx, cx - 15, 874, cx + 15, 895, { fill: shade ? OMR_PINK : undefined });
    drawBubbleCol(ctx, cx, 30, 26, buildDigitRows(909, 26, 0, 9, shade));
  }

  bx(ctx, 518, 793, 638, 874);
  tx(ctx, 578, 825, "উত্তরপত্রের\nক্রমিক নম্বর\n(পরীক্ষক কর্তৃক\nপ্রদত্ত)", 13);
  for (let c = 0; c < 3; c++) {
    const cx = 533 + 30 * c;
    const shade = c % 2 === 0;
    bx(ctx, cx - 15, 874, cx + 15, 895, { fill: shade ? OMR_PINK : undefined });
    drawBubbleCol(ctx, cx, 30, 26, buildDigitRows(909, 26, 0, 9, shade));
  }

  bx(ctx, 638, 793, 728, 874);
  tx(ctx, 683, 833, "অতিরিক্ত\nউত্তরপত্রের\nসংখ্যা", 14);
  bx(ctx, 668, 874, 698, 895, { fill: OMR_PINK });
  drawBubbleCol(
    ctx,
    683,
    30,
    26,
    Array.from({ length: 9 }, (_, i) => ({
      digit: i + 1,
      y: 909 + i * 26,
      shade: i % 2 === 0,
    }))
  );

  bx(ctx, 758, 793, 848, 874);
  tx(ctx, 803, 833, "প্রাপ্ত মোট নম্বর", 13);
  bx(ctx, 758, 874, 848, 895);
  drawBubbleCol(ctx, 773, 30, 26, buildDigitRows(909, 26, 0, 1, true));
  bx(ctx, 758, 874, 788, 895, { fill: OMR_PINK });
  drawBubbleCol(ctx, 803, 30, 26, buildDigitRows(909, 26, 0, 9, false));
  drawBubbleCol(ctx, 833, 30, 26, buildDigitRows(909, 26, 0, 9, true));
  bx(ctx, 818, 874, 848, 895, { fill: OMR_PINK });

  bx(ctx, 878, 793, 983, 874);
  tx(ctx, 930, 833, "প্রধান পরীক্ষক কর্তৃক\nযাচাইয়ের পরে প্রাপ্ত\nনম্বর", 11.5);
  drawBubbleCol(ctx, 898, 34, 26, buildDigitRows(909, 26, 0, 1, true));
  bx(ctx, 881, 874, 915, 895, { fill: OMR_PINK });
  drawBubbleCol(ctx, 932, 34, 26, buildDigitRows(909, 26, 0, 9, false));
  drawBubbleCol(ctx, 966, 34, 26, buildDigitRows(909, 26, 0, 9, true));
  bx(ctx, 949, 874, 983, 895, { fill: OMR_PINK });

  bx(ctx, 1008, 793, 1180, 906);
  tx(ctx, 1088, 894, "পরীক্ষকের স্বাক্ষর", 13);

  const drawKodBox = (y1: number, y2: number, label: string) => {
    bx(ctx, 1008, y1, 1180, y2);
    tx(ctx, 1094, y2 - 35, label, 13);
    bx(ctx, 1008, y2 - 23, 1060, y2);
    tx(ctx, 1034, y2 - 12, "কোড", 12, { bold: false });
    for (let i = 0; i < 4; i++) bx(ctx, 1060 + i * 30, y2 - 23, 1090 + i * 30, y2);
  };
  drawKodBox(932, 1044, "নিরীক্ষকের স্বাক্ষর");
  drawKodBox(1070, 1192, "প্রধান পরীক্ষকের স্বাক্ষর");
  drawQrCode(ctx, QRCodeMod, 185, 1085, 100, view.qrText);

  // ── SCISSORS CUT 2 ────────────────────────────────────────────────────
  drawScissorLine(ctx, 1225);

  // ── SECTION 3: Answer Script Part ─────────────────────────────────────
  tx(ctx, 308, 1258, "উত্তরপত্রের অংশ", 14, { bold: false });
  drawTitles(ctx, 652, 1258, view);
  drawTimingMarks(ctx, 1339, 1389, 1, 1376);
  drawQrCode(ctx, QRCodeMod, 1040, 1241, 100, view.qrText);

  const drawSec3HeaderBox = (
    x1: number,
    x2: number,
    title: string,
    n: number,
    w: number,
    sz = 19,
    evenSplit = false,
    prefill?: string[]
  ) => {
    bx(ctx, x1, 1403, x2, 1487);
    tx(ctx, (x1 + x2) / 2, 1432, title, sz);
    const cellW = evenSplit ? (x2 - x1) / n : w;
    for (let i = 0; i < n; i++) {
      const a = x1 + i * cellW;
      bx(ctx, a, 1464, a + cellW, 1487);
      const val = prefill?.[i]?.trim();
      if (val) tx(ctx, a + cellW / 2, 1475.5, val, 14, { font: FONT_NUM });
    }
  };
  drawSec3HeaderBox(188, 368, "পরীক্ষক কোড", 6, 30);
  drawSec3HeaderBox(408, 528, "নিরীক্ষকের\nকোড", 4, 30, 17);
  drawSec3HeaderBox(568, 688, "প্রধান পরীক্ষকের\nকোড", 4, 30, 14);
  drawSec3HeaderBox(728, 983, "উত্তরপত্রের ক্রমিক নম্বর\n(পরীক্ষক কর্তৃক প্রদত্ত)", 3, 0, 13, true);

  bx(ctx, 1008, 1403, 1180, 1487);
  tx(ctx, 1088, 1475, "পরীক্ষকের স্বাক্ষর", 13);
  bx(ctx, 1008, 1503, 1180, 1623);
  tx(ctx, 1094, 1610, "নিরীক্ষকের স্বাক্ষর", 13);
  bx(ctx, 1008, 1643, 1180, 1765);
  tx(ctx, 1094, 1752, "প্রধান পরীক্ষকের স্বাক্ষর", 13);

  // Question marks grid (1..20)
  bx(ctx, 188, 1503, 218, 1634);
  txVertical(ctx, 203, 1568.5, "প্রাপ্ত নম্বর", 14);
  bx(ctx, 188, 1634, 218, 1765);
  txVertical(ctx, 203, 1699.5, "প্রশ্ন নম্বর", 14);

  OMR_BENGALI_QUESTION_NUMS.forEach((n, i) => {
    const x = 218 + i * 30;
    bx(ctx, x, 1503, x + 30, 1634);
    bx(ctx, x, 1634, x + 30, 1765);
    txVertical(ctx, x + 15, 1699.5, n, 15);
  });

  bx(ctx, 818, 1503, 848, 1634);
  bx(ctx, 818, 1634, 848, 1765);
  txVertical(ctx, 833, 1699.5, "প্রাপ্ত মোট", 14);

  bx(ctx, 848, 1503, 983, 1765);
  txVertical(ctx, 915, 1634, "প্রাপ্ত মোট নম্বর মার্কের অংশের\nঘরে ভুলে বৃত্ত ভরাট করতে হবে", 13);

  ctx.restore();
}

export interface OmrPdfExportOptions {
  onProgress?: (completed: number, total: number) => void;
  signal?: AbortSignal;
}

/**
 * High-speed direct Canvas 2D OMR PDF exporter supporting up to 200 sheets at a time.
 * One complete OMR front page per A4 portrait sheet.
 */
export async function exportOmrSheetsPdf(
  views: OmrSheetView[],
  filename: string,
  options?: OmrPdfExportOptions
): Promise<void> {
  if (views.length === 0) return;

  const [{ jsPDF }, QRCodeMod] = await Promise.all([
    import("jspdf"),
    import("qrcode"),
  ]);
  await Promise.all([ensureOmrFontsLoaded(document), waitForFonts(document)]);

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(A4_W_PX * SCALE);
  canvas.height = Math.round(A4_H_PX * SCALE);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const pdf = new jsPDF({
    unit: "mm",
    format: [OMR_A4_W_MM, OMR_A4_H_MM],
    orientation: "portrait",
    compress: true,
  });
  const total = views.length;
  const yieldStep = total > 20 ? 4 : 1;

  try {
    for (let i = 0; i < total; i++) {
      if (options?.signal?.aborted) {
        throw new DOMException("Export cancelled", "AbortError");
      }
      if (i > 0) pdf.addPage([OMR_A4_W_MM, OMR_A4_H_MM], "portrait");

      renderOmrSheetOnCanvas(ctx, views[i], QRCodeMod);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
      pdf.addImage(dataUrl, "JPEG", 0, 0, OMR_A4_W_MM, OMR_A4_H_MM, undefined, "FAST");

      const done = i + 1;
      options?.onProgress?.(done, total);

      if (done % yieldStep === 0 || done === total) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    if (options?.signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
    pdf.save(filename);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Write cloned <OmrSheetTemplate> pages into a pre-opened print window and print (A4 portrait, no margin). */
export async function printOmrSheets(win: Window, elements: HTMLElement[]): Promise<void> {
  const body = elements.map((el) => el.outerHTML).join("");
  await Promise.all([ensureOmrFontsLoaded(document), waitForFonts(document)]);
  const regFontUrl = new URL("/fonts/HindSiliguri-Regular.ttf", window.location.origin).href;
  const boldFontUrl = new URL("/fonts/HindSiliguri-Bold.ttf", window.location.origin).href;
  win.document.write(
    '<!DOCTYPE html><html lang="bn"><head><meta charset="utf-8" />' +
      "<title>Exam Paper OMR Front Sheet</title>" +
      `<link rel="stylesheet" href="${TIRO_BANGLA_STYLESHEET}" />` +
      "<style>" +
      `@font-face{font-family:'Hind Siliguri';src:url('${regFontUrl}') format('truetype');font-weight:400;font-style:normal;font-display:swap}` +
      `@font-face{font-family:'Hind Siliguri';src:url('${boldFontUrl}') format('truetype');font-weight:700;font-style:normal;font-display:swap}` +
      "@page{size:210mm 297mm;margin:0}" +
      "*,*::before,*::after{-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
      "html,body{margin:0;padding:0;background:#fff}" +
      ".omr-sheet-page{page-break-after:always;break-after:page}" +
      ".omr-sheet-page:last-child{page-break-after:auto;break-after:auto}" +
      "</style></head><body>" +
      body +
      "</body></html>"
  );
  win.document.close();
  await waitForImages([win.document.body]);
  await Promise.all([ensureOmrFontsLoaded(win.document), waitForFonts(win.document)]);
  win.focus();
  win.print();
}
