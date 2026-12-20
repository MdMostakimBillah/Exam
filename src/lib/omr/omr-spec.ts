/**
 * Shared OMR Answer Script Front Page specification & coordinate geometry
 * derived from the reference OMR layout (`omr_sheet(4).html`), mapped uniformly
 * onto standard A4 Portrait (210 × 297 mm) with customizable institution/exam titles
 * and optional pre-filled student Roll / Registration / Subject bubbles.
 */

export const OMR_A4_W_MM = 210;
export const OMR_A4_H_MM = 297;
export const OMR_PX_PER_MM = 96 / 25.4;
export const OMR_A4_W_PX = OMR_A4_W_MM * OMR_PX_PER_MM; // ~793.7
export const OMR_A4_H_PX = OMR_A4_H_MM * OMR_PX_PER_MM; // ~1122.5

// Reference coordinate space mapped onto A4 Portrait (210 × 297 mm):
// Outer black frame spans x = 73..1200 (width 1127), y = 92..1777 (height 1685).
// Left gets a 12mm paper binding margin; Top, Right, and Bottom stay tight (2mm).
export const OMR_REF_W = 1275;
export const OMR_REF_H = 1860;
export const OMR_FRAME_X1 = 73;
export const OMR_FRAME_X2 = 1200;
export const OMR_FRAME_Y1 = 92;
export const OMR_FRAME_Y2 = 1777;
export const OMR_FRAME_CX = (OMR_FRAME_X1 + OMR_FRAME_X2) / 2; // 636.5
export const OMR_FRAME_CY = (OMR_FRAME_Y1 + OMR_FRAME_Y2) / 2; // 934.5

export const OMR_BIND_LEFT_MM = 12;
export const OMR_EDGE_MARGIN_MM = 2;

const OMR_LEFT_PX = OMR_BIND_LEFT_MM * OMR_PX_PER_MM;
const OMR_EDGE_PX = OMR_EDGE_MARGIN_MM * OMR_PX_PER_MM;

// Uniform scale keeps every OMR circle round & QR square while filling A4 height cleanly
export const OMR_UNIFORM_SCALE =
  (OMR_A4_W_PX - OMR_LEFT_PX - OMR_EDGE_PX) / (OMR_FRAME_X2 - OMR_FRAME_X1); // ~0.6573
export const OMR_OFFSET_X = OMR_LEFT_PX - OMR_FRAME_X1 * OMR_UNIFORM_SCALE; // ~-2.63
export const OMR_OFFSET_Y = OMR_EDGE_PX - OMR_FRAME_Y1 * OMR_UNIFORM_SCALE; // ~-52.91

export const OMR_RED = "#e02020";
export const OMR_PINK = "#f3a3a3";
export const OMR_INK = "#000000";

/** OMR sheet Bengali font stack (`Tiro Bangla` from Google Fonts, local `Hind Siliguri` offline fallback). */
export const OMR_FONT_BN = "'Tiro Bangla', 'Hind Siliguri', serif";
export const OMR_FONT_NUM = "'Tiro Bangla', Arial, Helvetica, sans-serif";

/** Section 1 Roll / Registration / Extra Answer Sheet shared grid coordinates. */
export const OMR_SEC1_COL_W = 35;
export const OMR_SEC1_HEADER_Y1 = 277;
export const OMR_SEC1_HEADER_Y2 = 303;
export const OMR_SEC1_WRITE_Y1 = 303;
export const OMR_SEC1_WRITE_Y2 = 351; // 48px tall student digit-writing row
export const OMR_SEC1_BUBBLE_Y0 = 363;
export const OMR_SEC1_BUBBLE_STEP = 24;
export const OMR_SEC1_ROLL_X1 = 188;
export const OMR_SEC1_REG_X1 = 438;
export const OMR_SEC1_EXTRA_X1 = 835;
export const OMR_SEC1_EXTRA_X2 = 935;
export const OMR_SEC1_EXTRA_HEADER_Y2 = 317;

export interface OmrSheetView {
  key: string;
  /** Editable 3 header lines shown at top of all 3 sections */
  title1: string;
  title2: string;
  title3: string;
  /** 7-digit serial number printed top-right */
  serialNumber: string;
  /** Optional 3-digit subject code (e.g. "101") */
  subjectCode?: string;
  /** Optional subject name printed subtly if provided */
  subjectName?: string;
  /** Optional 6-digit exam roll */
  roll?: string;
  /** Optional 10-digit registration number */
  registrationNumber?: string;
  /** Student name for "পরীক্ষার্থীর নাম" / header info box */
  studentName?: string;
  /** Student class for "শ্রেণিঃ" header box */
  className?: string;
  /** Exam date for "তারিখঃ" header box (defaults to blank dotted line if unset) */
  examDate?: string;
  /** Class & institution helper line shown inside candidate box */
  studentMeta?: string;
  /** Whether to bubble subjectCode / roll / registrationNumber circles solidly */
  fillBubbles: boolean;
  /** QR payload URL/text */
  qrText: string;
}

export const OMR_SECTION1_INFO_Y1 = 216;
export const OMR_SECTION1_INFO_Y2 = 269;
export const OMR_SECTION2_INFO_Y1 = 744;
export const OMR_SECTION2_INFO_Y2 = 786;

export interface OmrInfoBoxSpec {
  x1: number;
  x2: number;
  label: string;
  field: "studentName" | "className" | "subjectName" | "examDate";
}

export const OMR_SECTION1_INFO_BOXES: readonly OmrInfoBoxSpec[] = [
  { x1: 188, x2: 608, label: "নামঃ", field: "studentName" },
  { x1: 608, x2: 768, label: "শ্রেণিঃ", field: "className" },
  { x1: 768, x2: 998, label: "বিষয়ঃ", field: "subjectName" },
  { x1: 998, x2: 1180, label: "তারিখঃ", field: "examDate" },
];

export const OMR_SECTION2_INFO_BOXES: readonly OmrInfoBoxSpec[] = [
  { x1: 188, x2: 468, label: "শ্রেণিঃ", field: "className" },
  { x1: 468, x2: 868, label: "বিষয়ঃ", field: "subjectName" },
  { x1: 868, x2: 1180, label: "তারিখঃ", field: "examDate" },
];

export const OMR_TIMING_GROUPS: Array<[number, string]> = [
  [196, "■■"],
  [277, "○○○"],
  [347, "■■■■"],
  [433, "○○ ○○"],
  [526, "■■■ ■■■"],
  [660, "○○"],
  [723, "■■■○○○○"],
  [868, "■■■"],
  [938, "○○"],
  [996, "■■■○○○○"],
];

export const OMR_BENGALI_QUESTION_NUMS = [
  "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯", "১০",
  "১১", "১২", "১৩", "১৪", "১৫", "১৬", "১৭", "১৮", "১৯", "২০",
];

/** Right-aligns a numeric code to `len` characters (spaces on left when shorter). */
export function fitCodeDigits(raw: string | undefined, len: number): string[] {
  const clean = (raw || "").replace(/\s+/g, "").slice(-len);
  if (!clean) return Array(len).fill("");
  const padded = clean.padStart(len, " ");
  return padded.split("");
}

/** Format 7-digit serial string into individual digit cells. */
export function formatSerialDigits(serial: string): string[] {
  const digits = (serial || "0000000").replace(/\D/g, "").slice(-7).padStart(7, "0");
  return digits.split("");
}

function randomIntInRange(min: number, max: number): number {
  const span = max - min + 1;
  if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    const limit = Math.floor(0x100000000 / span) * span;
    const arr = new Uint32Array(1);
    while (true) {
      globalThis.crypto.getRandomValues(arr);
      if (arr[0] < limit) return min + (arr[0] % span);
    }
  }
  return min + Math.floor(Math.random() * span);
}

function isComplexOuterFrame(outer4: string): boolean {
  // Require at least 3 distinct digits across AB+CD and forbid identical halves (e.g. 23 + 23)
  if (outer4.slice(0, 2) === outer4.slice(2, 4)) return false;
  return new Set(outer4).size >= 3;
}

const OMR_USED_BATCHES_KEY = "scholarx_omr_used_batches_v1";
const MAX_STORED_BATCH_FRAMES = 5000;

function readUsedOuterFrames(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(OMR_USED_BATCHES_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function saveUsedOuterFrame(frame: string, existing: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    const next = [...existing, frame];
    const trimmed = next.length > MAX_STORED_BATCH_FRAMES ? next.slice(-MAX_STORED_BATCH_FRAMES) : next;
    window.localStorage.setItem(OMR_USED_BATCHES_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

function pickUniqueOuterFrame(used: Set<string>): { prefix2: string; suffix2: string; frame: string } {
  for (let attempt = 0; attempt < 600; attempt++) {
    const prefix2 = String(randomIntInRange(10, 99));
    const suffix2 = String(randomIntInRange(0, 99)).padStart(2, "0");
    const frame = `${prefix2}${suffix2}`;
    if (!isComplexOuterFrame(frame) || used.has(frame)) continue;
    return { prefix2, suffix2, frame };
  }
  // Fallback scan if random picks collided with dense history
  for (let p = 10; p <= 99; p++) {
    for (let s = 0; s <= 99; s++) {
      const prefix2 = String(p);
      const suffix2 = String(s).padStart(2, "0");
      const frame = `${prefix2}${suffix2}`;
      if (isComplexOuterFrame(frame) && !used.has(frame)) {
        return { prefix2, suffix2, frame };
      }
    }
  }
  const prefix2 = String(randomIntInRange(10, 99));
  const suffix2 = String(randomIntInRange(0, 99)).padStart(2, "0");
  return { prefix2, suffix2, frame: `${prefix2}${suffix2}` };
}

/**
 * Generate a batch of 7-digit OMR serial numbers shaped `AB MMM CD`:
 * - `AB` (first 2 digits) + `CD` (last 2 digits): fresh random complex batch frame,
 *   tracked in localStorage so separate PDF/print downloads never reuse the same frame.
 * - `MMM` (middle 3 digits): sequentially increments (+1 per sheet, e.g. 2334043,
 *   2334143, 2334243) so cut top & bottom parts are easy to physically group and match.
 */
export function generateComplexUniqueSerials(
  count: number,
  options?: { reserveBatch?: boolean }
): string[] {
  if (count <= 0) return [];
  const reserveBatch = options?.reserveBatch ?? true;
  const used = readUsedOuterFrames();
  const { prefix2, suffix2, frame } = pickUniqueOuterFrame(used);
  if (reserveBatch) saveUsedOuterFrame(frame, used);

  const maxStartNoWrap = Math.max(0, 1000 - count);
  const minStart = count <= 899 ? Math.min(100, maxStartNoWrap) : 0;
  const middleStart = randomIntInRange(minStart, maxStartNoWrap);

  return Array.from({ length: count }, (_, i) => {
    const mid = String((middleStart + i) % 1000).padStart(3, "0");
    return `${prefix2}${mid}${suffix2}`;
  });
}
