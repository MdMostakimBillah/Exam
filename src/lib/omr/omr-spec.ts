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

// Original reference coordinate space: outer frame is (73..1200, 92..1572) = 1127 × 1480
export const OMR_REF_W = 1275;
export const OMR_REF_H = 1650;
export const OMR_FRAME_CX = (73 + 1200) / 2; // 636.5
export const OMR_FRAME_CY = (92 + 1572) / 2; // 832

// Uniform scale keeps every OMR circle perfectly round inside A4 portrait
export const OMR_UNIFORM_SCALE = 0.665;
export const OMR_OFFSET_X = OMR_A4_W_PX / 2 - OMR_FRAME_CX * OMR_UNIFORM_SCALE; // ~-26.4
export const OMR_OFFSET_Y = OMR_A4_H_PX / 2 - OMR_FRAME_CY * OMR_UNIFORM_SCALE; // ~7.95

export const OMR_RED = "#e02020";
export const OMR_PINK = "#f3a3a3";
export const OMR_INK = "#000000";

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
export const OMR_SECTION2_INFO_Y1 = 676;
export const OMR_SECTION2_INFO_Y2 = 718;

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

function isComplexSerial(s: string): boolean {
  if (new Set(s).size < 4) return false;
  if (/(\d)\1\1/.test(s)) return false;
  for (let i = 0; i <= s.length - 4; i++) {
    const d0 = s.charCodeAt(i);
    const d1 = s.charCodeAt(i + 1);
    const d2 = s.charCodeAt(i + 2);
    const d3 = s.charCodeAt(i + 3);
    if (
      (d1 === d0 + 1 && d2 === d1 + 1 && d3 === d2 + 1) ||
      (d1 === d0 - 1 && d2 === d1 - 1 && d3 === d2 - 1)
    ) {
      return false;
    }
  }
  return true;
}

/** Generate `count` unique, high-entropy random 7-digit OMR serial numbers. */
export function generateComplexUniqueSerials(count: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let attempts = 0;
  const maxAttempts = Math.max(200, count * 30);

  while (out.length < count && attempts < maxAttempts) {
    attempts += 1;
    const candidate = String(randomIntInRange(1000000, 9999999));
    if (seen.has(candidate) || !isComplexSerial(candidate)) continue;
    seen.add(candidate);
    out.push(candidate);
  }

  while (out.length < count) {
    const candidate = String(randomIntInRange(1000000, 9999999));
    if (!seen.has(candidate)) {
      seen.add(candidate);
      out.push(candidate);
    }
  }
  return out;
}
