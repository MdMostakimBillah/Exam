"use client";

import type { BrandingSettings } from "@/lib/storage/branding";
import {
  ADMIT_CARD_H_MM,
  ADMIT_CARD_W_MM,
  buildCandidateGridRows,
  buildInstructionItems,
  formatGenerated,
  formatStamp,
  isWashoutColor,
  listNumber,
  type CardSubject,
  type CardView,
} from "@/components/admit-card/admit-card-template";
import { waitForFonts } from "@/lib/pdf/admit-card-pdf";

const PX_PER_MM = 96 / 25.4;
const PAGE_W_MM = ADMIT_CARD_W_MM; // 210
const PAGE_H_MM = 297;
const SLOT_H_MM = ADMIT_CARD_H_MM; // 148.5
const CARD_W = PAGE_W_MM * PX_PER_MM; // ~793.7
const CARD_H = SLOT_H_MM * PX_PER_MM; // ~561.26
const SCALE = 1.75; // ~1389 × 982 px (~168 DPI — crisp print, fast export, smaller PDF)

const INK = "#111111";
const BLACK = "#000000";
const SHADE = "#f1f1f1";
const MUTE = "#333333";

const FONT_STACK =
  "'Inter', system-ui, -apple-system, 'Segoe UI', 'Hind Siliguri', 'Noto Sans Bengali', 'Kalpurush', sans-serif";

function fontStr(weight: number, sizePx: number): string {
  return `${weight} ${sizePx}px ${FONT_STACK}`;
}

/** Word-wraps text cleanly within `maxWidth`, breaking oversized tokens char-by-char. */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  font: string
): string[] {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  ctx.font = font;
  if (maxWidth <= 4 || ctx.measureText(clean).width <= maxWidth) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else if (!line) {
      // Single long word — split character by character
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
    } else {
      lines.push(line);
      if (ctx.measureText(word).width <= maxWidth) {
        line = word;
      } else {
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
      }
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** Loads and caches decoded images without CORS tainting the PDF canvas. */
async function loadImageCached(
  src: string | null | undefined,
  cache: Map<string, Promise<HTMLImageElement | null>>
): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const existing = cache.get(src);
  if (existing) return existing;

  const promise = (async (): Promise<HTMLImageElement | null> => {
    const tryDecode = (imgSrc: string): Promise<HTMLImageElement | null> =>
      new Promise((resolve) => {
        const img = new Image();
        if (!imgSrc.startsWith("data:") && !imgSrc.startsWith("blob:")) {
          img.crossOrigin = "anonymous";
        }
        img.onload = async () => {
          try {
            if (img.decode) await img.decode().catch(() => {});
          } catch {}
          resolve(img.naturalWidth > 0 ? img : null);
        };
        img.onerror = () => resolve(null);
        img.src = imgSrc;
      });

    if (src.startsWith("data:") || src.startsWith("blob:")) {
      return tryDecode(src);
    }

    // Remote image: prefer CORS img decode, fallback to fetch -> data URL
    const direct = await tryDecode(src);
    if (direct) return direct;

    try {
      const res = await fetch(src, { mode: "cors" });
      if (!res.ok) return null;
      const blob = await res.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error("read"));
        fr.readAsDataURL(blob);
      });
      return tryDecode(dataUrl);
    } catch {
      return null;
    }
  })();

  cache.set(src, promise);
  return promise;
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  w: number,
  h: number,
  strokeColor: string
) {
  const r = h / 2;
  const x = cx - w / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const targetAspect = dw / dh;
  const srcAspect = img.naturalWidth / img.naturalHeight;
  let sx = 0,
    sy = 0,
    sw = img.naturalWidth,
    sh = img.naturalHeight;
  if (srcAspect > targetAspect) {
    sw = sh * targetAspect;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = sw / targetAspect;
    // Top-biased center crop (matches objectPosition: "center top")
    sy = 0;
  }
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawContainImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  bx: number,
  by: number,
  bw: number,
  bh: number,
  alignBottom = false
) {
  const scale = Math.min(bw / img.naturalWidth, bh / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  const x = bx + (bw - w) / 2;
  const y = alignBottom ? by + (bh - h) : by + (bh - h) / 2;
  ctx.drawImage(img, x, y, w, h);
}

function drawQrModules(
  ctx: CanvasRenderingContext2D,
  QRCodeMod: { create: (text: string, opts?: any) => any },
  qrText: string,
  x: number,
  y: number,
  innerSize: number
) {
  // Outer 1px border + 3px white padding + innerSize QR
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, innerSize + 8, innerSize + 8);
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK;
  ctx.strokeRect(x + 0.5, y + 0.5, innerSize + 7, innerSize + 7);

  try {
    const qr = QRCodeMod.create(qrText, { errorCorrectionLevel: "M" });
    const n: number = qr.modules.size;
    const margin = 1;
    const total = n + margin * 2;
    const cell = innerSize / total;
    ctx.fillStyle = "#000000";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.modules.get(r, c)) {
          ctx.fillRect(
            x + 4 + (c + margin) * cell,
            y + 4 + (r + margin) * cell,
            Math.ceil(cell * 1.02),
            Math.ceil(cell * 1.02)
          );
        }
      }
    }
  } catch {
    ctx.font = fontStr(500, 10);
    ctx.fillStyle = MUTE;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("QR", x + (innerSize + 8) / 2, y + (innerSize + 8) / 2);
  }
}

interface MeasuredCard {
  mastheadH: number;
  assocLines: string[];
  instLines: string[];
  examLineText: string;
  examLines: string[];
  gridRowHeights: number[];
  gridPairLines: Array<Array<{ labelLines: string[]; valLines: string[] }>>;
  gridH: number;
  subjectRows: Array<[CardSubject | undefined, CardSubject | undefined]>;
  subjectDense: boolean;
  subjectRowHeights: number[];
  subjectNameLines: Array<[string[], string[]]>;
  subjectsH: number;
  sigH: number;
  sigLeftSubLines: string[];
  sigRightSubLines: string[];
  leftInstr: string[];
  rightInstr: string[];
  leftInstrWrapped: Array<{ num: string; lines: string[] }>;
  rightInstrWrapped: Array<{ num: string; lines: string[] }>;
  instrDense: boolean;
  instrH: number;
  footerH: number;
}

function measureCardLayout(
  ctx: CanvasRenderingContext2D,
  view: CardView,
  brand: BrandingSettings,
  bn: boolean
): MeasuredCard {
  const L = (en: string, b: string) => (bn ? b : en);
  const padX = 10 * PX_PER_MM; // ~37.8
  const innerW = CARD_W - 2 * padX; // ~718.1

  // 1. Masthead center column (between 69px photo and 82px QR, with 10px side padding)
  const photoW = 66 + 3; // box + 1.5px border each side
  const qrBoxW = 74 + 8;
  const centerW = innerW - photoW - qrBoxW - 20;

  const assocText = L(
    brand.brandName || "Bangladesh Madrasah Association",
    brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন"
  ).toUpperCase();
  const assocLines = wrapText(ctx, assocText, centerW, fontStr(700, 9));
  const instLines = wrapText(ctx, view.institutionName || "—", centerW, fontStr(800, 16));
  const examLineText = view.examPeriod
    ? `${view.examName} (${view.examPeriod})`
    : view.examName;
  const examLines = wrapText(ctx, examLineText, centerW, fontStr(700, 11));

  const centerH =
    assocLines.length * 11 +
    instLines.length * 18.5 +
    2 +
    examLines.length * 13.5 +
    4 +
    20; // pill height
  const photoH = 84 + 3;
  const mastheadContentH = Math.max(photoH, qrBoxW, centerH);
  const mastheadH = mastheadContentH + 5 + 1.5; // + marginTop + accent rule

  // 2. Candidate grid
  const gridRows = buildCandidateGridRows(view, bn);
  const labelW = 122;
  const gridRowHeights: number[] = [];
  const gridPairLines: Array<Array<{ labelLines: string[]; valLines: string[] }>> = [];

  for (const pairs of gridRows) {
    const pairW = pairs.length === 1 ? innerW : innerW / 2;
    const valW = pairW - labelW - 14;
    let maxLines = 1;
    const rowWrapped: Array<{ labelLines: string[]; valLines: string[] }> = [];
    for (const p of pairs) {
      const lLines = wrapText(ctx, p.label, labelW - 14, fontStr(700, 10));
      const vLines = wrapText(ctx, p.value, valW, fontStr(600, 10.5));
      maxLines = Math.max(maxLines, lLines.length, vLines.length);
      rowWrapped.push({ labelLines: lLines, valLines: vLines });
    }
    gridPairLines.push(rowWrapped);
    gridRowHeights.push(Math.max(18.5, maxLines * 13 + 5));
  }
  const gridH = gridRowHeights.reduce((a, b) => a + b, 0) + 3; // 1.5px top+bot frame

  // 3. Subjects table
  const subjectRows: Array<[CardSubject | undefined, CardSubject | undefined]> = [];
  for (let i = 0; i < view.subjects.length; i += 2) {
    subjectRows.push([view.subjects[i], view.subjects[i + 1]]);
  }
  const subjectDense = subjectRows.length > 4;
  const subLineH = subjectDense ? 12 : 13;
  const subMinH = subjectDense ? 17 : 19;
  const codeW = 52;
  const pairCellW = innerW / 2;
  const subjectRowHeights: number[] = [];
  const subjectNameLines: Array<[string[], string[]]> = [];

  for (const [a, b] of subjectRows) {
    const linesFor = (s?: CardSubject) => {
      if (!s) return [""];
      const time =
        s.startTime && s.endTime
          ? `${s.startTime}–${s.endTime}`
          : s.startTime || s.endTime || "";
      ctx.font = fontStr(400, 9);
      const timeW = time ? ctx.measureText(time).width + 8 : 0;
      return wrapText(ctx, s.name, pairCellW - codeW - 16 - timeW, fontStr(400, 10));
    };
    const lA = linesFor(a);
    const lB = linesFor(b);
    subjectNameLines.push([lA, lB]);
    const linesCount = Math.max(lA.length, lB.length);
    subjectRowHeights.push(Math.max(subMinH, linesCount * subLineH + (subjectDense ? 4 : 5)));
  }
  const subHeaderH = 19;
  const subjectsBodyH =
    subjectRows.length === 0 ? 28 : subjectRowHeights.reduce((a, b) => a + b, 0);
  const subjectsH = subHeaderH + subjectsBodyH + 3;

  // 4. Signature box
  const sigColW = innerW / 2 - 20;
  const sigLeftSubLines = wrapText(ctx, view.institutionName || "", sigColW, fontStr(400, 8.5));
  const assocBn = brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন";
  const brandShort = brand.brandShort || "BMA";
  const sigRightSubLines = wrapText(
    ctx,
    L(`Managing Director, ${brandShort} Association`, `নির্বাহী পরিচালক, ${assocBn}`),
    sigColW,
    fontStr(400, 8.5)
  );
  const maxSubLines = Math.max(sigLeftSubLines.length, sigRightSubLines.length);
  const sigH = 4 + 24 + 2 + 1 + 3 + 13 + maxSubLines * 10.5 + 5 + 3; // ~57px

  // 5. Instructions (2-column)
  const instructionItems = buildInstructionItems(view, bn);
  const instrDense = instructionItems.length > 10;
  const splitAt = Math.ceil(instructionItems.length / 2);
  const leftInstr = instructionItems.slice(0, splitAt);
  const rightInstr = instructionItems.slice(splitAt);
  const instrColW = innerW / 2 - 10 - 16;
  const instrLineH = instrDense ? 10.2 : 11;

  const wrapCol = (items: string[], offset: number) =>
    items.map((text, idx) => ({
      num: listNumber(offset + idx, bn),
      lines: wrapText(ctx, text, instrColW, fontStr(400, 8.5)),
    }));
  const leftInstrWrapped = wrapCol(leftInstr, 0);
  const rightInstrWrapped = wrapCol(rightInstr, splitAt);

  const colHeight = (col: Array<{ num: string; lines: string[] }>) =>
    col.reduce((acc, item) => acc + item.lines.length * instrLineH + 1, 0);
  const instrBodyH = Math.max(colHeight(leftInstrWrapped), colHeight(rightInstrWrapped));
  const instrH = 14 + instrBodyH;

  // 6. Footer
  const footerH = 30;

  return {
    mastheadH,
    assocLines,
    instLines,
    examLineText,
    examLines,
    gridRowHeights,
    gridPairLines,
    gridH,
    subjectRows,
    subjectDense,
    subjectRowHeights,
    subjectNameLines,
    subjectsH,
    sigH,
    sigLeftSubLines,
    sigRightSubLines,
    leftInstr,
    rightInstr,
    leftInstrWrapped,
    rightInstrWrapped,
    instrDense,
    instrH,
    footerH,
  };
}

/** Paints ONE Admit Card onto `ctx` (inside logical 793.7 × 561.26 px space). */
export async function renderCardOnCanvas(
  ctx: CanvasRenderingContext2D,
  view: CardView,
  brand: BrandingSettings,
  QRCodeMod: { create: (text: string, opts?: any) => any },
  imageCache: Map<string, Promise<HTMLImageElement | null>>
) {
  const bn = view.lang === "bn";
  const L = (en: string, b: string) => (bn ? b : en);

  const accentHex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test((brand.accentColor || "").trim())
    ? brand.accentColor.trim()
    : "#18181b";
  const accentInk = isWashoutColor(accentHex) ? INK : accentHex;
  const numInk = isWashoutColor(accentHex, 120) ? INK : accentHex;

  // Preload all images needed for this card (cached across cards)
  const [watermarkImg, photoImg, principalSigImg, mdSigImg, qrFallbackImg] = await Promise.all([
    loadImageCached(brand.brandWatermark, imageCache),
    loadImageCached(view.photo, imageCache),
    loadImageCached(view.principalSignature, imageCache),
    loadImageCached(brand.mdSignature, imageCache),
    !view.qrText && view.qrDataUrl ? loadImageCached(view.qrDataUrl, imageCache) : Promise.resolve(null),
  ]);

  // Clear white card background
  ctx.save();
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Measure layout
  const m = measureCardLayout(ctx, view, brand, bn);
  const topPad = 3.5 * PX_PER_MM;
  const botPad = 3.5 * PX_PER_MM;
  const minGap = 1.5 * PX_PER_MM;
  const contentSum =
    topPad + m.mastheadH + m.gridH + m.subjectsH + m.sigH + m.instrH + m.footerH + botPad;
  const free = CARD_H - contentSum;
  const gap = free >= minGap * 5 ? free / 5 : minGap;
  const totalUsed = contentSum + gap * 5;
  const fit = totalUsed > CARD_H ? CARD_H / totalUsed : 1;

  if (fit < 1) {
    const offsetX = (CARD_W * (1 - fit)) / 2;
    ctx.translate(offsetX, 0);
    ctx.scale(fit, fit);
  }

  // Watermark behind card content
  ctx.save();
  ctx.globalAlpha = 0.11;
  if (watermarkImg) {
    const wmW = 82 * PX_PER_MM;
    const wmH = (watermarkImg.naturalHeight / watermarkImg.naturalWidth) * wmW;
    ctx.drawImage(watermarkImg, (CARD_W - wmW) / 2, (CARD_H - wmH) / 2, wmW, wmH);
  } else {
    const wmCy = CARD_H / 2;
    const short = brand.brandShort || "BMA";
    ctx.font = fontStr(700, 54);
    const boxW = ctx.measureText(short).width + 44;
    const boxH = 66;
    ctx.strokeStyle = BLACK;
    ctx.lineWidth = 4;
    ctx.strokeRect((CARD_W - boxW) / 2, wmCy - 48, boxW, boxH);
    ctx.fillStyle = BLACK;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(short, CARD_W / 2, wmCy - 14);
    ctx.font = fontStr(700, 12);
    ctx.fillText(
      (brand.brandName || "Bangladesh Madrasah Association").toUpperCase(),
      CARD_W / 2,
      wmCy + 28
    );
    ctx.font = fontStr(400, 10);
    ctx.fillText(brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন", CARD_W / 2, wmCy + 43);
  }
  ctx.restore();

  const padX = 10 * PX_PER_MM;
  const innerW = CARD_W - 2 * padX;
  let y = topPad;

  // ── 1. Masthead ────────────────────────────────────────────────────────
  const photoW = 66;
  const photoH = 84;
  const photoFrameH = photoH + 3;
  const qrInner = 74;
  const qrFrame = qrInner + 8;
  const mastheadTopH = Math.max(photoFrameH, qrFrame);

  // Left: Student Photo
  const photoY = y + (mastheadTopH - photoFrameH) / 2;
  ctx.fillStyle = "#f4f4f5";
  ctx.fillRect(padX + 1.5, photoY + 1.5, photoW, photoH);
  if (photoImg) {
    drawCoverImage(ctx, photoImg, padX + 1.5, photoY + 1.5, photoW, photoH);
  } else {
    ctx.fillStyle = MUTE;
    ctx.font = fontStr(400, 10);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(L("Photo", "ছবি"), padX + 1.5 + photoW / 2, photoY + 1.5 + photoH / 2);
  }
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = INK;
  ctx.strokeRect(padX + 0.75, photoY + 0.75, photoW + 1.5, photoH + 1.5);

  // Right: QR Code
  const qrX = padX + innerW - qrFrame;
  const qrY = y + (mastheadTopH - qrFrame) / 2;
  if (view.qrText) {
    drawQrModules(ctx, QRCodeMod, view.qrText, qrX, qrY, qrInner);
  } else if (qrFallbackImg) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(qrX, qrY, qrFrame, qrFrame);
    ctx.lineWidth = 1;
    ctx.strokeStyle = INK;
    ctx.strokeRect(qrX + 0.5, qrY + 0.5, qrFrame - 1, qrFrame - 1);
    ctx.drawImage(qrFallbackImg, qrX + 4, qrY + 4, qrInner, qrInner);
  } else {
    drawQrModules(
      ctx,
      QRCodeMod,
      `${typeof window !== "undefined" ? window.location.origin : ""}/result?reg=${view.registrationNumber}`,
      qrX,
      qrY,
      qrInner
    );
  }

  // Center text stack (centered cleanly in space between photo and QR)
  const centerLeft = padX + photoW + 3 + 10;
  const centerRight = padX + innerW - qrFrame - 10;
  const cx = (centerLeft + centerRight) / 2;
  let cy = y + 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = MUTE;
  ctx.font = fontStr(700, 9);
  for (const line of m.assocLines) {
    ctx.fillText(line, cx, cy);
    cy += 11;
  }
  ctx.fillStyle = BLACK;
  ctx.font = fontStr(800, 16);
  for (const line of m.instLines) {
    ctx.fillText(line, cx, cy);
    cy += 18.5;
  }
  cy += 2;
  ctx.fillStyle = INK;
  ctx.font = fontStr(700, 11);
  for (const line of m.examLines) {
    ctx.fillText(line, cx, cy);
    cy += 13.5;
  }
  cy += 4;
  const pillLabel = L("ADMIT CARD", "প্রবেশপত্র");
  ctx.font = fontStr(800, 9.5);
  const pillW = Math.max(96, ctx.measureText(pillLabel).width + 32);
  drawRoundedPill(ctx, cx, cy, pillW, 18, accentInk);
  ctx.fillStyle = BLACK;
  ctx.textBaseline = "middle";
  ctx.fillText(pillLabel, cx, cy + 9.2);

  // Accent divider rule
  y += m.mastheadH - 1.5;
  ctx.fillStyle = accentInk;
  ctx.fillRect(padX, y, innerW, 1.5);
  y += 1.5 + gap;

  // ── 2. Candidate Details Grid ──────────────────────────────────────────
  const gridTop = y;
  const labelW = 122;
  let ry = y + 1.5;
  for (let rIdx = 0; rIdx < m.gridPairLines.length; rIdx++) {
    const pairs = m.gridPairLines[rIdx];
    const rowH = m.gridRowHeights[rIdx];
    const pairW = pairs.length === 1 ? innerW : innerW / 2;

    for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
      const px = padX + pIdx * pairW;
      const cell = pairs[pIdx];

      // Label text
      ctx.fillStyle = INK;
      ctx.font = fontStr(700, 10);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const lStart = ry + rowH / 2 - ((cell.labelLines.length - 1) * 12) / 2;
      cell.labelLines.forEach((ln, k) => ctx.fillText(ln, px + 7, lStart + k * 12));

      // Value text
      ctx.fillStyle = BLACK;
      ctx.font = fontStr(600, 10.5);
      const vStart = ry + rowH / 2 - ((cell.valLines.length - 1) * 13) / 2;
      cell.valLines.forEach((ln, k) => ctx.fillText(ln, px + labelW + 7, vStart + k * 13));

      // Vertical borders
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(px + labelW, ry);
      ctx.lineTo(px + labelW, ry + rowH);
      if (pIdx < pairs.length - 1) {
        ctx.moveTo(px + pairW, ry);
        ctx.lineTo(px + pairW, ry + rowH);
      }
      ctx.stroke();
    }

    if (rIdx < m.gridPairLines.length - 1) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padX, ry + rowH);
      ctx.lineTo(padX + innerW, ry + rowH);
      ctx.stroke();
    }
    ry += rowH;
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX + 0.75, gridTop + 0.75, innerW - 1.5, m.gridH - 1.5);
  y += m.gridH + gap;

  // ── 3. Subjects Table ──────────────────────────────────────────────────
  const subTop = y;
  const subHeaderH = 19;
  ctx.fillStyle = SHADE;
  ctx.fillRect(padX + 1.5, subTop + 1.5, innerW - 3, subHeaderH);
  ctx.fillStyle = BLACK;
  ctx.font = fontStr(800, 10);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(L("Subject Code & name", "বিষয় কোড ও নাম"), CARD_W / 2, subTop + 1.5 + subHeaderH / 2);

  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(padX, subTop + 1.5 + subHeaderH);
  ctx.lineTo(padX + innerW, subTop + 1.5 + subHeaderH);
  ctx.stroke();

  let sy = subTop + 1.5 + subHeaderH;
  if (m.subjectRows.length === 0) {
    ctx.fillStyle = MUTE;
    ctx.font = fontStr(400, 10);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      L("No subjects scheduled for this class.", "এই শ্রেণির জন্য কোনো বিষয় নির্ধারিত হয়নি।"),
      CARD_W / 2,
      sy + 14
    );
  } else {
    const pairW = innerW / 2;
    const codeW = 52;
    for (let rIdx = 0; rIdx < m.subjectRows.length; rIdx++) {
      const [a, b] = m.subjectRows[rIdx];
      const [lA, lB] = m.subjectNameLines[rIdx];
      const rowH = m.subjectRowHeights[rIdx];
      const cells = [
        { sub: a, lines: lA },
        { sub: b, lines: lB },
      ];

      for (let cIdx = 0; cIdx < 2; cIdx++) {
        const cxCell = padX + cIdx * pairW;
        const { sub, lines } = cells[cIdx];

        if (sub) {
          // Code
          ctx.fillStyle = BLACK;
          ctx.font = fontStr(700, 10.5);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(sub.code, cxCell + codeW / 2, sy + rowH / 2);

          // Time (right)
          const time =
            sub.startTime && sub.endTime
              ? `${sub.startTime}–${sub.endTime}`
              : sub.startTime || sub.endTime || "";
          if (time) {
            ctx.fillStyle = MUTE;
            ctx.font = fontStr(400, 9);
            ctx.textAlign = "right";
            ctx.fillText(time, cxCell + pairW - 8, sy + rowH / 2);
          }

          // Name (left)
          ctx.fillStyle = BLACK;
          ctx.font = fontStr(400, 10);
          ctx.textAlign = "left";
          const lineStep = m.subjectDense ? 12 : 13;
          const nStart = sy + rowH / 2 - ((lines.length - 1) * lineStep) / 2;
          lines.forEach((ln, k) => ctx.fillText(ln, cxCell + codeW + 8, nStart + k * lineStep));
        }

        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(cxCell + codeW, sy);
        ctx.lineTo(cxCell + codeW, sy + rowH);
        if (cIdx === 0) {
          ctx.moveTo(cxCell + pairW, sy);
          ctx.lineTo(cxCell + pairW, sy + rowH);
        }
        ctx.stroke();
      }

      if (rIdx < m.subjectRows.length - 1) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(padX, sy + rowH);
        ctx.lineTo(padX + innerW, sy + rowH);
        ctx.stroke();
      }
      sy += rowH;
    }
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX + 0.75, subTop + 0.75, innerW - 1.5, m.subjectsH - 1.5);
  y += m.subjectsH + gap;

  // ── 4. Signature Box ───────────────────────────────────────────────────
  const sigTop = y;
  const sigHalfW = innerW / 2;
  const slots = [
    {
      img: principalSigImg,
      title: L("Seal & Signature of Principal", "অধ্যক্ষের সিল ও স্বাক্ষর"),
      subLines: m.sigLeftSubLines,
    },
    {
      img: mdSigImg,
      title: L("Controller of Examinations", "পরীক্ষা নিয়ন্ত্রক"),
      subLines: m.sigRightSubLines,
    },
  ];
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const sx = padX + sIdx * sigHalfW;
    const scx = sx + sigHalfW / 2;
    const slot = slots[sIdx];
    if (slot.img) {
      drawContainImage(ctx, slot.img, scx - 72.5, sigTop + 5, 145, 24, true);
    }
    const lineY = sigTop + 5 + 24 + 2;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(scx - 72.5, lineY);
    ctx.lineTo(scx + 72.5, lineY);
    ctx.stroke();

    ctx.fillStyle = BLACK;
    ctx.font = fontStr(700, 10);
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(slot.title, scx, lineY + 3);

    ctx.fillStyle = MUTE;
    ctx.font = fontStr(400, 8.5);
    let subY = lineY + 16;
    for (const ln of slot.subLines) {
      ctx.fillText(ln, scx, subY);
      subY += 10.5;
    }
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(padX + sigHalfW, sigTop + 1.5);
  ctx.lineTo(padX + sigHalfW, sigTop + m.sigH - 1.5);
  ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX + 0.75, sigTop + 0.75, innerW - 1.5, m.sigH - 1.5);
  y += m.sigH + gap;

  // ── 5. Instructions (2-column) ─────────────────────────────────────────
  ctx.fillStyle = BLACK;
  ctx.font = fontStr(800, 10);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(L("Instructions to Candidates", "পরীক্ষার্থীদের জন্য নির্দেশনা"), padX, y);

  const instrBodyY = y + 14;
  const instrStep = m.instrDense ? 10.2 : 11;
  const drawInstrCol = (
    items: Array<{ num: string; lines: string[] }>,
    colX: number
  ) => {
    let iy = instrBodyY;
    for (const item of items) {
      ctx.fillStyle = numInk;
      ctx.font = fontStr(700, 8.5);
      ctx.fillText(item.num, colX, iy);

      ctx.fillStyle = INK;
      ctx.font = fontStr(400, 8.5);
      for (const ln of item.lines) {
        ctx.fillText(ln, colX + 16, iy);
        iy += instrStep;
      }
      iy += 1;
    }
  };
  drawInstrCol(m.leftInstrWrapped, padX);
  if (m.rightInstrWrapped.length > 0) {
    drawInstrCol(m.rightInstrWrapped, padX + innerW / 2 + 10);
  }
  y += m.instrH + gap;

  // ── 6. Footer ──────────────────────────────────────────────────────────
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(padX + innerW, y);
  ctx.stroke();

  const fY1 = y + 4;
  const idLabel = `${L("ID No", "আইডি নং")}: ${view.registrationNumber || view.key.slice(0, 8)}`;
  ctx.fillStyle = BLACK;
  ctx.font = fontStr(800, 10);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(idLabel, padX, fY1);
  const idW = ctx.measureText(idLabel).width;

  ctx.fillStyle = INK;
  ctx.font = fontStr(400, 8.5);
  ctx.fillText(
    L(
      "Note: Digital signature of the Controller of Examinations.",
      "নোট: পরীক্ষা নিয়ন্ত্রকের ডিজিটাল স্বাক্ষর অন্তর্ভুক্ত।"
    ),
    padX + idW + 10,
    fY1 + 1
  );

  ctx.fillStyle = MUTE;
  ctx.textAlign = "right";
  ctx.fillText(formatStamp(view.createdAt, bn), padX + innerW, fY1 + 1);

  const fY2 = fY1 + 14;
  ctx.textAlign = "left";
  ctx.fillText(
    `${L("Generated On", "তৈরি হয়েছে")}: ${formatGenerated(view.createdAt, bn)}`,
    padX,
    fY2
  );
  ctx.textAlign = "right";
  ctx.fillText(
    L("This is a computer-generated admit card.", "এটি কম্পিউটার-উৎপন্ন প্রবেশপত্র।"),
    padX + innerW,
    fY2
  );

  ctx.restore();
}

export interface FastPdfExportOptions {
  onProgress?: (completed: number, total: number, currentPage: number, totalPages: number) => void;
  signal?: AbortSignal;
}

/**
 * Ultra-fast direct Canvas 2D admit card PDF exporter.
 * Eliminates DOM mounting and html2canvas cloning so 200+ admit cards export
 * in a few seconds with zero UI freezing (2 cards per A4 portrait page + double cut line).
 */
export async function exportAdmitCardViewsPdf(
  views: CardView[],
  brand: BrandingSettings,
  filename: string,
  options?: FastPdfExportOptions
): Promise<void> {
  if (views.length === 0) return;

  const [{ jsPDF }, QRCodeMod] = await Promise.all([
    import("jspdf"),
    import("qrcode"),
  ]);
  await waitForFonts(document);

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(CARD_W * SCALE);
  canvas.height = Math.round(CARD_H * SCALE);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const imageCache = new Map<string, Promise<HTMLImageElement | null>>();
  // Preload shared brand/MD assets in parallel once before the loop
  await Promise.all([
    loadImageCached(brand.brandWatermark, imageCache),
    loadImageCached(brand.mdSignature, imageCache),
    ...Array.from(new Set(views.map((v) => v.principalSignature).filter(Boolean))).map((sig) =>
      loadImageCached(sig, imageCache)
    ),
  ]);

  const pdf = new jsPDF({ unit: "mm", format: [PAGE_W_MM, PAGE_H_MM], orientation: "portrait" });
  const total = views.length;
  const totalPages = Math.ceil(total / 2);

  // Yield every card for small batches, every 4 cards for bulk batches so progress
  // animates smoothly at 60fps without spending excessive vsync frames.
  const yieldStep = total > 20 ? 4 : 1;

  try {
    const PRELOAD_CHUNK = 8;
    for (let chunkStart = 0; chunkStart < total; chunkStart += PRELOAD_CHUNK) {
      if (options?.signal?.aborted) {
        throw new DOMException("Export cancelled", "AbortError");
      }
      const chunkEnd = Math.min(total, chunkStart + PRELOAD_CHUNK);
      // Warm student photos for the next 8 cards in parallel
      await Promise.all(
        views.slice(chunkStart, chunkEnd).map((v) => loadImageCached(v.photo, imageCache))
      );

      for (let i = chunkStart; i < chunkEnd; i++) {
        if (options?.signal?.aborted) {
          throw new DOMException("Export cancelled", "AbortError");
        }
        const slot = i % 2;
        if (i > 0 && slot === 0) {
          pdf.addPage([PAGE_W_MM, PAGE_H_MM], "portrait");
        }

        await renderCardOnCanvas(ctx, views[i], brand, QRCodeMod, imageCache);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        pdf.addImage(
          dataUrl,
          "JPEG",
          0,
          slot * SLOT_H_MM,
          PAGE_W_MM,
          SLOT_H_MM,
          undefined,
          "FAST"
        );

        if (slot === 0) {
          pdf.setDrawColor(40, 40, 40);
          pdf.setLineWidth(0.35);
          pdf.setLineDashPattern([2.5, 1.8], 0);
          pdf.line(5, SLOT_H_MM - 0.55, PAGE_W_MM - 5, SLOT_H_MM - 0.55);
          pdf.line(5, SLOT_H_MM + 0.55, PAGE_W_MM - 5, SLOT_H_MM + 0.55);
          pdf.setLineDashPattern([], 0);
        }

        const done = i + 1;
        const currentPage = Math.ceil(done / 2);
        options?.onProgress?.(done, total, currentPage, totalPages);

        if (done % yieldStep === 0 || done === total) {
          // Use setTimeout(0) so generation keeps running even if the tab is backgrounded
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
    }

    if (options?.signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
    pdf.save(filename);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    imageCache.clear();
  }
}
