// jspdf + html2canvas are ~600 KB combined and are only needed when the user
// actually exports a PDF — both are imported on demand inside
// exportAdmitCardsPdf() so they stay out of the initial page bundle.

/**
 * Admit-card export — deterministic, visually identical to preview.
 *
 * Single source of truth: the same <AdmitCardTemplate> HTML/CSS rendered
 * in the preview is rasterized for the PDF. No duplicate PDF layout is
 * maintained. Fixes ensure fonts, images, dimensions and scaling are
 * deterministic so the downloaded PDF matches the browser preview.
 *
 * - 210×297mm portrait A4 (exact)
 * - content taller than the page is shrunk-to-fit as a whole (never cropped)
 * - explicit px dimensions at 96dpi + controlled scale
 * - document.fonts.ready before capture + cloned-doc font injection
 * - all <img> preloaded and remote sources inlined to data URLs to avoid
 *   CORS taint and dimension recalculation
 * - html2canvas width/height/windowWidth locked to card size so viewport
 *   does not affect the PDF
 */

const PX_PER_MM = 96 / 25.4;
const PAGE_W_MM = 210;
const PAGE_H_MM = 297;
const PAGE_W_PX = Math.round(PAGE_W_MM * PX_PER_MM); // 794
const PAGE_H_PX = Math.round(PAGE_H_MM * PX_PER_MM); // 1123
const CAPTURE_SCALE = 2; // sharp, bounded memory — 2× at 96dpi = ~192dpi, JPEG keeps size sane

export async function waitForFonts(target: Document = document): Promise<void> {
  const fonts: FontFaceSet | undefined = (target as any).fonts;
  if (!fonts) return;
  try {
    await fonts.ready;
    const checks = [
      '700 14px Inter',
      '600 13px Inter',
      '400 11px Inter',
      '400 14px "Hind Siliguri"',
      '700 14px "Hind Siliguri"',
      '400 14px "Noto Sans Bengali"',
      '700 14px "Noto Sans Bengali"',
      '400 14px Kalpurush',
      '400 28px Certificate', // marksheet heading face (html2canvas must not rasterise a fallback)
      '700 15px "Dancing Script"', // marksheet fill-in face — same reason
      '700 14px Quantico',
      '600 14px "Fira Code"',
    ];
    await Promise.race([
      Promise.all(
        checks.map((c) => {
          try { return fonts.load(c); } catch { return Promise.resolve([] as any); }
        })
      ),
      new Promise<void>((res) => setTimeout(res, 1500)),
    ]);
    await new Promise<void>((res) => setTimeout(res, 0));
  } catch {}
}

export async function waitForImages(roots: Array<ParentNode>): Promise<void> {
  const imgs: HTMLImageElement[] = [];
  for (const root of roots) imgs.push(...Array.from(root.querySelectorAll("img")));
  await Promise.all(
    imgs.map(async (img) => {
      try {
        if ((img as any).decode) await (img as any).decode().catch(() => {});
      } catch {}
    })
  );
  await Promise.race([
    Promise.all(
      imgs.map((img) =>
        img.complete && img.naturalWidth > 0
          ? Promise.resolve()
          : new Promise<void>((res) => {
              const done = () => res();
              img.addEventListener("load", done, { once: true });
              img.addEventListener("error", done, { once: true });
            })
      )
    ),
    new Promise<void>((res) => setTimeout(res, 15000)),
  ]);
}

/**
 * Ensure student photos render pixel-identical in PDF by center-cropping
 * to the exact container size (88×112, the portrait-card photo box) before
 * capture. html2canvas's object-fit:cover has subtle DPI/scale differences
 * vs the browser; a pre-cropped data URL guarantees the PDF photo matches
 * the preview.
 */
async function prepareStudentPhotos(root: HTMLElement): Promise<void> {
  const PHOTO_W = 88;
  const PHOTO_H = 112;
  const imgs = Array.from(root.querySelectorAll('img[alt="Photo"], img[alt="ছবি"]')) as HTMLImageElement[];
  for (const img of imgs) {
    const src = img.getAttribute("src") || img.src;
    if (!src || src.startsWith("data:")) continue;
    const rect = img.getBoundingClientRect();
    // Portrait photo box is 88px wide — guard lowered so it still matches.
    if (rect.width < 60 || rect.height < 60) continue;
    try {
      const image = new Image();
      image.crossOrigin = "anonymous";
      await new Promise<void>((res, rej) => {
        image.onload = () => res();
        image.onerror = () => rej(new Error("load"));
        image.src = src;
      });
      const targetAspect = PHOTO_W / PHOTO_H;
      const srcAspect = image.naturalWidth / image.naturalHeight;
      let sw = image.naturalWidth, sh = image.naturalHeight, sx = 0, sy = 0;
      if (srcAspect > targetAspect) {
        sw = sh * targetAspect;
        sx = (image.naturalWidth - sw) / 2;
      } else {
        sh = sw / targetAspect;
        sy = (image.naturalHeight - sh) / 2;
      }
      const canvas = document.createElement("canvas");
      const hires = 2;
      canvas.width = PHOTO_W * hires;
      canvas.height = PHOTO_H * hires;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const cropped = canvas.toDataURL("image/jpeg", 0.92);
      if (cropped.length < src.length * 4) img.src = cropped;
      img.style.width = "100%";
      img.style.height = "100%";
      (img.style as any).objectFit = "cover";
      (img.style as any).objectPosition = "center top";
    } catch {}
  }
  await waitForImages([root]);
}

/**
 * Inline remote images to data URLs so html2canvas does not hit CORS taint
 * and does not recalculate dimensions. Already-data URLs, blob URLs and
 * same-origin are left untouched.
 */
async function inlineRemoteImages(
  root: HTMLElement,
  sharedCache: Map<string, string> = new Map()
): Promise<Map<string, string>> {
  const imgs = Array.from(root.querySelectorAll("img")) as HTMLImageElement[];
  const conversions: Promise<void>[] = [];

  for (const img of imgs) {
    const src = img.getAttribute("src") || img.src;
    if (!src || src.startsWith("data:") || src.startsWith("blob:")) continue;
    try {
      const url = new URL(src, window.location.href);
      if (url.origin === window.location.origin && !src.includes("supabase")) continue;
    } catch {}
    if (sharedCache.has(src)) {
      img.src = sharedCache.get(src)!;
      continue;
    }
    conversions.push(
      (async () => {
        try {
          const res = await fetch(src, { mode: "cors" });
          if (!res.ok) return;
          const blob = await res.blob();
          const dataUrl: string = await new Promise((res2, rej2) => {
            const fr = new FileReader();
            fr.onload = () => res2(String(fr.result));
            fr.onerror = () => rej2(new Error("read"));
            fr.readAsDataURL(blob);
          });
          sharedCache.set(src, dataUrl);
          img.src = dataUrl;
        } catch {}
      })()
    );
  }
  if (conversions.length) {
    await Promise.all(conversions);
    await waitForImages([root]);
  }
  return sharedCache;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}
function timestamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** Clone font-related styles into the html2canvas cloned document so text metrics match preview. */
function injectFontsIntoClone(clonedDoc: Document) {
  const seen = new Set<string>();
  // 1) Copy external <link> stylesheets that contain Inter / Hind Siliguri /
  //    Noto Sans Bengali (Bangla for the PDF) — deduped.
  const addLink = (href: string) => {
    if (!href || seen.has(href)) return;
    seen.add(href);
    const link = clonedDoc.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    clonedDoc.head.appendChild(link);
  };
  Array.from(document.querySelectorAll('link[rel="stylesheet"]')).forEach((orig) => {
    const href = (orig as HTMLLinkElement).href;
    if (href && href.includes("fonts.googleapis")) addLink(href);
  });
  // The app loads its Google fonts through globals.css @import (no <link> in
  // <head>), so always request the card's families explicitly — otherwise the
  // clone can rasterise Bangla with a fallback font.
  addLink(
    "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Hind+Siliguri:wght@400;600;700&family=Noto+Sans+Bengali:wght@100..900&display=swap"
  );
  // Marksheet dynamic-value faces (Dancing Script / Quantico / Fira Code) —
  // globals.css loads them via @import, which the clone never sees (above).
  addLink(
    "https://fonts.googleapis.com/css2?family=Dancing+Script:wght@400..700&family=Fira+Code:wght@300..700&family=Quantico:wght@400;700&display=swap"
  );
  // 2) Ensure Kalpurush @font-face (offline Bangla fallback) is present in clone
  const style = clonedDoc.createElement("style");
  style.textContent =
    "@font-face{font-family:Kalpurush;src:url('/fonts/kalpurush.ttf') format('truetype');font-weight:400 700;font-display:swap}" +
    "@page{size:210mm 297mm;margin:0}" +
    ".admit-card-page{page-break-after:avoid;break-after:avoid}" +
    // Force html2canvas to respect border-box and avoid viewport scaling quirks
    "html,body{margin:0;padding:0;background:#fff}";
  clonedDoc.head.appendChild(style);
}

/**
 * html2canvas derives every glyph's baseline from a 1×1 <img> probe it
 * appends to *this* document (`img.offsetTop - span.offsetTop + 2`).
 *
 * Tailwind's preflight forces `img, svg, … { display: block }`, so that probe
 * drops onto its own line and the formula returns a **line-box offset**
 * (~1.5 × font-size) instead of the font ascent. Every text run is then
 * painted ~6–14px lower than the browser preview puts it — which is exactly
 * why the "Admit Card" ribbon (flex-centred in a 32px band) looked off-centre
 * in the downloaded PDF while the preview was perfect.
 *
 * Measured on the real card: baseline metric 21px instead of 15px → ribbon
 * text 6.7px low; with this shim → 0.7px (sub-pixel). Re-inlining the probe
 * restores html2canvas's intended measurement. Plain CSS on purpose —
 * html2canvas creates and destroys the probe synchronously, so a
 * MutationObserver would always run too late. Selector is scoped to the
 * probe's own inline styles so app markup can never match it.
 */
const FONT_METRICS_SHIM_ID = "h2c-font-metrics-shim";
const FONT_METRICS_SHIM_CSS =
  'body > div[style*="visibility: hidden"] img[style*="vertical-align: baseline"] { display: inline !important; }';

/** Install the shim for the duration of a capture; returns a disposer. */
function applyFontMetricsShim(): () => void {
  if (typeof document === "undefined" || document.getElementById(FONT_METRICS_SHIM_ID)) {
    return () => undefined;
  }
  const style = document.createElement("style");
  style.id = FONT_METRICS_SHIM_ID;
  style.textContent = FONT_METRICS_SHIM_CSS;
  document.head.appendChild(style);
  return () => {
    style.remove();
  };
}

export interface ExportPdfOptions {
  /** Number of cards stacked vertically per A4 portrait page (default 1; admit cards use 2). */
  cardsPerPage?: 1 | 2;
  /** Optional progress callback fired after each captured card. */
  onProgress?: (completed: number, total: number) => void;
  /** Optional abort signal to cancel a long-running export cleanly. */
  signal?: AbortSignal;
}

/** Yield control back to the browser event loop + paint cycle so UI animations
 *  and progress indicators remain responsive during large PDF exports (e.g. 200+ cards). */
export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface AdmitCardPdfSession {
  appendElements: (
    elements: HTMLElement[],
    hooks?: { onCardCaptured?: (doneInBatch: number) => void; signal?: AbortSignal }
  ) => Promise<void>;
  save: (filename: string) => Promise<void>;
  destroy: () => void;
}

/**
 * Incremental PDF session: processes cards in small DOM batches while sharing
 * one jsPDF document and one remote-image cache across all batches.
 * Keeps browser memory flat and the UI responsive even for 200+ students.
 */
export async function createAdmitCardPdfSession(
  options?: ExportPdfOptions
): Promise<AdmitCardPdfSession> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);
  await waitForFonts(document);

  const cardsPerPage = options?.cardsPerPage ?? 1;
  const slotHMm = PAGE_H_MM / cardsPerPage;
  const slotHPx = Math.round(slotHMm * PX_PER_MM);

  const pdf = new jsPDF({ unit: "mm", format: [PAGE_W_MM, PAGE_H_MM], orientation: "portrait" });
  const sharedImageCache = new Map<string, string>();
  const releaseFontMetricsShim = applyFontMetricsShim();
  let cardIndex = 0;
  let destroyed = false;

  return {
    async appendElements(elements, hooks) {
      if (destroyed || elements.length === 0) return;

      for (const el of elements) {
        if (hooks?.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
        await prepareStudentPhotos(el);
        await inlineRemoteImages(el, sharedImageCache);
      }
      await waitForImages(elements);

      for (let b = 0; b < elements.length; b++) {
        if (destroyed || hooks?.signal?.aborted) {
          throw new DOMException("Export cancelled", "AbortError");
        }
        const el = elements[b];
        const slot = cardIndex % cardsPerPage;
        if (cardIndex > 0 && slot === 0) pdf.addPage([PAGE_W_MM, PAGE_H_MM], "portrait");

        const widthPx = el.offsetWidth || PAGE_W_PX;
        const contentPx = Math.max(el.offsetHeight || slotHPx, el.scrollHeight || 0);
        const contentMm = contentPx / PX_PER_MM;
        const fit = Math.min(1, slotHMm / contentMm);
        const drawW = PAGE_W_MM * fit;
        const heightMm = contentMm * fit;
        const x = Math.max((PAGE_W_MM - drawW) / 2, 0);
        const slotTopMm = slot * slotHMm;
        const y = slotTopMm + Math.max((slotHMm - heightMm) / 2, 0);

        const canvas = await html2canvas(el, {
          scale: CAPTURE_SCALE,
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          logging: false,
          width: widthPx,
          height: contentPx,
          windowWidth: widthPx,
          windowHeight: contentPx,
          scrollX: 0,
          scrollY: 0,
          imageTimeout: 15000,
          onclone: (clonedDoc) => {
            const doc = clonedDoc as unknown as Document;
            injectFontsIntoClone(doc);
            if (fit < 1) {
              doc.querySelectorAll<HTMLElement>(".admit-card-page").forEach((card) => {
                card.style.overflow = "visible";
              });
            }
          },
        });
        const dataUrl = canvas.toDataURL("image/jpeg", 0.94);
        pdf.addImage(dataUrl, "JPEG", x, y, drawW, heightMm, undefined, "FAST");
        // Drop canvas backing store immediately to avoid memory spikes on 200+ cards
        canvas.width = 0;
        canvas.height = 0;

        if (cardsPerPage === 2 && slot === 0) {
          pdf.setDrawColor(40, 40, 40);
          pdf.setLineWidth(0.35);
          pdf.setLineDashPattern([2.5, 1.8], 0);
          pdf.line(5, slotHMm - 0.55, PAGE_W_MM - 5, slotHMm - 0.55);
          pdf.line(5, slotHMm + 0.55, PAGE_W_MM - 5, slotHMm + 0.55);
          pdf.setLineDashPattern([], 0);
        }

        cardIndex++;
        hooks?.onCardCaptured?.(b + 1);
        await yieldToBrowser();
      }
    },
    async save(filename: string) {
      if (destroyed) return;
      try {
        await yieldToBrowser();
        pdf.save(filename || `admit-cards-${timestamp()}.pdf`);
      } finally {
        releaseFontMetricsShim();
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      sharedImageCache.clear();
      releaseFontMetricsShim();
    },
  };
}

/** Capture each element and download a single multi-page PDF.
 *  With `cardsPerPage: 2`, every A4 portrait page holds up to two admit cards
 *  (top half + bottom half) separated by two dashed cut lines. */
export async function exportAdmitCardsPdf(
  elements: HTMLElement[],
  filename: string,
  options?: ExportPdfOptions
): Promise<void> {
  if (elements.length === 0) return;
  const session = await createAdmitCardPdfSession(options);
  try {
    await session.appendElements(elements, {
      onCardCaptured: (done) => options?.onProgress?.(done, elements.length),
      signal: options?.signal,
    });
    await session.save(filename);
  } catch (err) {
    session.destroy();
    throw err;
  }
}

export function openPrintWindow(): Window | null {
  return window.open("", "_blank");
}

/** Write the card clones into the pre-opened window, then print (A4 portrait, no margin).
 *  Pairs two admit cards per A4 page (top half + bottom half) separated by a cut line. */
export async function printAdmitCards(
  win: Window,
  elements: HTMLElement[],
  options?: ExportPdfOptions
): Promise<void> {
  const cardsPerPage = options?.cardsPerPage ?? 2;
  const slotHMm = PAGE_H_MM / cardsPerPage;
  const slotHPx = Math.round(slotHMm * PX_PER_MM);

  const sheets: string[] = [];
  for (let i = 0; i < elements.length; i += cardsPerPage) {
    const chunk = elements.slice(i, i + cardsPerPage);
    const slotsHtml = chunk
      .map((el) => {
        const contentPx = Math.max(el.offsetHeight || 0, el.scrollHeight || 0);
        const fit = contentPx > 0 ? Math.min(1, slotHPx / contentPx) : 1;
        const html = el.outerHTML;
        const inner = fit < 0.999 ? `<div style="zoom:${fit.toFixed(4)}">${html}</div>` : html;
        return `<div style="width:${PAGE_W_MM}mm;height:${slotHMm}mm;overflow:hidden;display:flex;align-items:center;justify-content:center;flex-shrink:0;box-sizing:border-box">${inner}</div>`;
      })
      .join("");
    const cutLine =
      cardsPerPage === 2
        ? `<div style="position:absolute;top:calc(${slotHMm}mm - 2px);left:5mm;right:5mm;height:4px;border-top:1.25px dashed #27272a;border-bottom:1.25px dashed #27272a;pointer-events:none;z-index:10;box-sizing:border-box"></div>`
        : "";
    sheets.push(
      `<div class="admit-card-sheet" style="position:relative;width:${PAGE_W_MM}mm;height:${PAGE_H_MM}mm;display:flex;flex-direction:column;overflow:hidden;box-sizing:border-box">${slotsHtml}${cutLine}</div>`
    );
  }
  const body = sheets.join("");

  const cardEl = elements[0]?.querySelector(".admit-card-page");
  const lang = cardEl?.getAttribute("lang") || "en";
  await waitForFonts(document);
  win.document.write(
    '<!DOCTYPE html><html lang="' +
      lang +
      '"><head><meta charset="utf-8" />' +
      "<title>Admit Card</title>" +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Hind+Siliguri:wght@400;600;700&family=Noto+Sans+Bengali:wght@100..900&display=swap" />' +
      "<style>" +
      "@font-face{font-family:'Hind Siliguri';src:url('/fonts/HindSiliguri-Regular.ttf') format('truetype');font-weight:400;font-display:swap}" +
      "@font-face{font-family:'Hind Siliguri';src:url('/fonts/HindSiliguri-Bold.ttf') format('truetype');font-weight:700;font-display:swap}" +
      "@font-face{font-family:Kalpurush;src:url('/fonts/kalpurush.ttf') format('truetype');font-weight:400 700;font-display:swap}" +
      "@page{size:210mm 297mm;margin:0}" +
      "html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
      ".admit-card-sheet{page-break-after:always;break-after:page}" +
      ".admit-card-sheet:last-child{page-break-after:auto;break-after:auto}" +
      ".admit-card-page,.admit-card-page *{font-family:'Inter',system-ui,-apple-system,'Segoe UI','Hind Siliguri','Noto Sans Bengali','Kalpurush',sans-serif!important}" +
      "</style></head><body>" +
      body +
      "</body></html>"
  );
  win.document.close();
  await waitForImages([win.document.body]);
  await waitForFonts(win.document);
  win.focus();
  win.print();
}
