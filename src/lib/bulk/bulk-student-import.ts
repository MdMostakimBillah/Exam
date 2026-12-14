import { unzipSync, strFromU8 } from "fflate";
import type { Institution } from "@/lib/types";
import { downloadExcel, type ExcelColumn } from "@/lib/utils/export-excel";

export interface BulkStudentDraft {
  rowKey: string;
  studentName: string;
  studentNameBn: string;
  className: string;
  roll: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: string;
  fatherName: string;
  motherName: string;
  phone: string;
  address: string;
  institutionHint: string;
  /** Optional compressed WebP base64 data URL (<= 60 KB) */
  photo?: string;
}

export interface BulkRowValidation {
  valid: boolean;
  errors: string[];
  resolvedInstitutionId: string;
  resolvedInstitutionName: string;
  resolvedClassName: string;
  normalizedGender: "MALE" | "FEMALE" | "OTHER";
  normalizedDob: string;
}

let draftSeq = 0;

/** Create an empty editable row draft with optional defaults. */
export function createEmptyBulkDraft(defaults?: Partial<BulkStudentDraft>): BulkStudentDraft {
  draftSeq += 1;
  return {
    rowKey: `bulk-row-${Date.now()}-${draftSeq}`,
    studentName: "",
    studentNameBn: "",
    className: defaults?.className ?? "",
    roll: "",
    gender: defaults?.gender ?? "MALE",
    dateOfBirth: "",
    fatherName: "",
    motherName: "",
    phone: "",
    address: "",
    institutionHint: defaults?.institutionHint ?? "",
    photo: defaults?.photo ?? "",
    ...defaults,
  };
}

/** Normalize free-form gender labels (English/Bangla/shorthand). */
export function normalizeGender(raw?: string | null): "MALE" | "FEMALE" | "OTHER" {
  const v = String(raw || "").trim().toUpperCase();
  if (!v || v === "MALE" || v === "M" || v === "BOY" || v === "পুরুষ" || v === "ছেলে" || v === "বালক") {
    return "MALE";
  }
  if (v === "FEMALE" || v === "F" || v === "GIRL" || v === "মহিলা" || v === "মেয়ে" || v === "মেয়ে" || v === "বালিকা") {
    return "FEMALE";
  }
  if (v === "OTHER" || v === "O" || v === "অন্যান্য") {
    return "OTHER";
  }
  return "MALE";
}

function isValidIsoCalendarDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const dt = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso) return false;
  const year = dt.getUTCFullYear();
  return year >= 1995 && year <= new Date().getUTCFullYear() + 1;
}

/**
 * Parse YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, or Excel serial numbers into ISO YYYY-MM-DD.
 * Empty input stays valid & blank (date_of_birth is nullable in DB).
 */
export function normalizeDateOfBirth(raw?: string | null): { value: string; valid: boolean } {
  const s = String(raw || "").trim();
  if (!s) return { value: "", valid: true };

  // Excel serial date (days since 1899-12-30)
  if (/^\d{4,6}(\.\d+)?$/.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 25000 && serial <= 65000) {
      const utcMs = Date.UTC(1899, 11, 30) + serial * 86400_000;
      const iso = new Date(utcMs).toISOString().slice(0, 10);
      return { value: iso, valid: isValidIsoCalendarDate(iso) };
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const ymd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (ymd) {
    const iso = `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`;
    return { value: iso, valid: isValidIsoCalendarDate(iso) };
  }

  // DD-MM-YYYY or DD/MM/YYYY or DD.MM.YYYY
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const iso = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    return { value: iso, valid: isValidIsoCalendarDate(iso) };
  }

  return { value: s, valid: false };
}

/** Match an institution hint (ID, code, name, or English name) or fall back cleanly when blank. */
export function resolveInstitution(
  hint: string,
  institutions: Institution[],
  fallbackInstitutionId: string
): Institution | undefined {
  const trimmed = String(hint || "").trim();
  if (!trimmed) {
    return institutions.find((i) => i.id === fallbackInstitutionId);
  }
  const needle = trimmed.toUpperCase();
  return institutions.find((i) => {
    return (
      i.id.toUpperCase() === needle ||
      (i.code && i.code.trim().toUpperCase() === needle) ||
      (i.name && i.name.trim().toUpperCase() === needle) ||
      (i.nameEn && i.nameEn.trim().toUpperCase() === needle) ||
      (i.slug && i.slug.trim().toUpperCase() === needle)
    );
  });
}

/** Match class name case-insensitively against known classes or keep clean user input / fallback. */
export function resolveClassName(rawClass: string, knownClasses: string[], fallbackClass: string): string {
  const candidate = String(rawClass || "").trim() || String(fallbackClass || "").trim();
  if (!candidate) return "";
  const lower = candidate.toLowerCase();
  const matched = knownClasses.find((c) => c.trim().toLowerCase() === lower);
  return matched || candidate;
}

/** Validate a single bulk student draft row against batch defaults and loaded institutions. */
export function validateBulkRow(
  draft: BulkStudentDraft,
  ctx: {
    institutions: Institution[];
    defaultInstitutionId: string;
    knownClasses: string[];
    defaultClassName: string;
    isBn?: boolean;
  }
): BulkRowValidation {
  const errors: string[] = [];
  const bn = !!ctx.isBn;

  if (!draft.studentName.trim()) {
    errors.push(bn ? "শিক্ষার্থীর নাম প্রয়োজন" : "Student name required");
  }

  const resolvedClass = resolveClassName(draft.className, ctx.knownClasses, ctx.defaultClassName);
  if (!resolvedClass) {
    errors.push(bn ? "শ্রেণী প্রয়োজন" : "Class required");
  }

  if (!draft.fatherName.trim()) {
    errors.push(bn ? "পিতার নাম প্রয়োজন" : "Father name required");
  }

  const inst = resolveInstitution(draft.institutionHint, ctx.institutions, ctx.defaultInstitutionId);
  if (!inst) {
    errors.push(
      draft.institutionHint.trim()
        ? bn
          ? "প্রতিষ্ঠান মেলেনি"
          : "Institution not found"
        : bn
        ? "প্রতিষ্ঠান নির্বাচন করুন"
        : "Institution required"
    );
  }

  const dob = normalizeDateOfBirth(draft.dateOfBirth);
  if (!dob.valid) {
    errors.push(bn ? "জন্ম তারিখ সঠিক নয় (YYYY-MM-DD)" : "Invalid DOB (use YYYY-MM-DD)");
  }

  return {
    valid: errors.length === 0,
    errors,
    resolvedInstitutionId: inst?.id || "",
    resolvedInstitutionName: inst ? (inst.nameEn || inst.name).toUpperCase() : "",
    resolvedClassName: resolvedClass,
    normalizedGender: normalizeGender(draft.gender),
    normalizedDob: dob.value,
  };
}

/** Parse CSV or TSV text into a clean 2D matrix (auto-detects tab vs comma delimiter, handles quotes & BOM). */
export function parseDelimitedText(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = tabCount > commaCount ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  return rows;
}

/** Convert Excel column letters (e.g. "A", "AA") to 0-based index. */
function excelColToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, "").toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

/** Parse first worksheet of an .xlsx file using fflate (no external xlsx package needed). */
export function parseXlsxBuffer(buffer: ArrayBuffer): string[][] {
  const files = unzipSync(new Uint8Array(buffer));
  const parser = new DOMParser();

  // Read sharedStrings.xml when present
  const sharedStrings: string[] = [];
  const ssKey = Object.keys(files).find((k) => k.toLowerCase() === "xl/sharedstrings.xml");
  if (ssKey) {
    const doc = parser.parseFromString(strFromU8(files[ssKey]), "application/xml");
    const siList = doc.getElementsByTagName("si");
    for (let i = 0; i < siList.length; i += 1) {
      const tNodes = siList[i].getElementsByTagName("t");
      let value = "";
      for (let j = 0; j < tNodes.length; j += 1) {
        value += tNodes[j].textContent ?? "";
      }
      sharedStrings.push(value.trim());
    }
  }

  const sheetKey = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0];
  if (!sheetKey) return [];

  const sheetDoc = parser.parseFromString(strFromU8(files[sheetKey]), "application/xml");
  const rowNodes = sheetDoc.getElementsByTagName("row");
  const matrix: string[][] = [];

  for (let r = 0; r < rowNodes.length; r += 1) {
    const cells = rowNodes[r].getElementsByTagName("c");
    const rowArr: string[] = [];
    for (let c = 0; c < cells.length; c += 1) {
      const cell = cells[c];
      const ref = cell.getAttribute("r") || "";
      const colIdx = ref ? excelColToIndex(ref) : c;
      const cellType = cell.getAttribute("t") || "";

      let textVal = "";
      if (cellType === "inlineStr") {
        const isNodes = cell.getElementsByTagName("t");
        for (let k = 0; k < isNodes.length; k += 1) textVal += isNodes[k].textContent ?? "";
      } else {
        const vNode = cell.getElementsByTagName("v")[0];
        const rawVal = vNode?.textContent ?? "";
        if (cellType === "s") {
          const idx = Number(rawVal);
          textVal = Number.isInteger(idx) && sharedStrings[idx] !== undefined ? sharedStrings[idx] : rawVal;
        } else {
          textVal = rawVal;
        }
      }
      rowArr[colIdx] = textVal.trim();
    }
    const normalized = Array.from({ length: rowArr.length }, (_, idx) => rowArr[idx] ?? "");
    if (normalized.some((v) => v !== "")) matrix.push(normalized);
  }
  return matrix;
}

type DraftField = keyof Omit<BulkStudentDraft, "rowKey" | "gender"> | "gender";

const HEADER_ALIASES: Array<[RegExp, DraftField]> = [
  [/^(institution|institutionname|school|madrasah|institute|প্রতিষ্ঠান|প্রতিষ্ঠানেরনাম|code)$/i, "institutionHint"],
  [/^(studentnamebn|namebn|banglaname|bengaliname|firstnamebn|শিক্ষার্থীরনামবাংলা|বাংলা)$/i, "studentNameBn"],
  [/^(studentname|studentnameen|englishname|name|fullname|firstname|শিক্ষার্থীরনাম|নাম)$/i, "studentName"],
  [/^(class|classname|grade|শ্রেণী|শ্রেণি)$/i, "className"],
  [/^(roll|classroll|rollno|rollnumber|রোল|রোলনম্বর)$/i, "roll"],
  [/^(gender|sex|লিঙ্গ)$/i, "gender"],
  [/^(dob|dateofbirth|birthdate|জন্মতারিখ)$/i, "dateOfBirth"],
  [/^(father|fathername|fathersname|পিতারনাম|পিতা)$/i, "fatherName"],
  [/^(mother|mothername|mothersname|মাতারনাম|মাতা)$/i, "motherName"],
  [/^(phone|mobile|mobileno|phonenumber|contact|ফোন|মোবাইল)$/i, "phone"],
  [/^(address|village|ঠিকানা)$/i, "address"],
];

function matchHeaderField(header: string): DraftField | null {
  const cleaned = header.replace(/[*()\s_\-:.]/g, "").toLowerCase();
  if (!cleaned) return null;
  for (const [pattern, field] of HEADER_ALIASES) {
    if (pattern.test(cleaned)) return field;
  }
  // Exact column names containing bengali/english hints
  if (cleaned.includes("bangla") || cleaned.includes("বাংলা")) return "studentNameBn";
  if (cleaned.includes("father") || cleaned.includes("পিতা")) return "fatherName";
  if (cleaned.includes("mother") || cleaned.includes("মাতা")) return "motherName";
  if (cleaned.includes("institution") || cleaned.includes("school") || cleaned.includes("প্রতিষ্ঠান")) {
    return "institutionHint";
  }
  if (cleaned.includes("student") || cleaned.includes("নাম")) return "studentName";
  if (cleaned.includes("class") || cleaned.includes("শ্রেণ")) return "className";
  if (cleaned.includes("birth") || cleaned.includes("dob") || cleaned.includes("জন্ম")) return "dateOfBirth";
  if (cleaned.includes("phone") || cleaned.includes("mobile") || cleaned.includes("ফোন")) return "phone";
  if (cleaned.includes("address") || cleaned.includes("ঠিকানা")) return "address";
  if (cleaned.includes("gender") || cleaned.includes("লিঙ্গ")) return "gender";
  if (cleaned.includes("roll") || cleaned.includes("রোল")) return "roll";
  return null;
}

const POSITIONAL_ORDER: DraftField[] = [
  "studentName",
  "studentNameBn",
  "className",
  "roll",
  "gender",
  "dateOfBirth",
  "fatherName",
  "motherName",
  "phone",
  "address",
  "institutionHint",
];

/** Map parsed 2D table rows (with optional header row) into BulkStudentDraft[]. */
export function rowsToBulkDrafts(
  matrix: string[][],
  defaults?: { className?: string; institutionHint?: string }
): BulkStudentDraft[] {
  if (matrix.length === 0) return [];

  const firstRowFields = matrix[0].map((cell) => matchHeaderField(cell));
  const matchedHeadersCount = firstRowFields.filter(Boolean).length;
  const hasHeader = matchedHeadersCount >= 2;

  const colMap: Array<DraftField | null> = hasHeader
    ? firstRowFields
    : POSITIONAL_ORDER.slice(0, matrix[0].length);
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const drafts: BulkStudentDraft[] = [];
  for (const row of dataRows) {
    if (!row.some((v) => v.trim() !== "")) continue;
    const draft = createEmptyBulkDraft(defaults);
    colMap.forEach((field, idx) => {
      if (!field) return;
      const val = (row[idx] ?? "").trim();
      if (!val) return;
      if (field === "gender") {
        draft.gender = normalizeGender(val);
      } else if (field === "dateOfBirth") {
        draft.dateOfBirth = normalizeDateOfBirth(val).value;
      } else {
        draft[field] = val;
      }
    });
    drafts.push(draft);
  }
  return drafts;
}

const TEMPLATE_COLUMNS: ExcelColumn[] = [
  { header: "Student Name*", key: "studentName", width: 24 },
  { header: "Name (Bangla)", key: "studentNameBn", width: 22 },
  { header: "Class*", key: "className", width: 12 },
  { header: "Roll", key: "roll", width: 10 },
  { header: "Gender", key: "gender", width: 10 },
  { header: "Date of Birth", key: "dateOfBirth", width: 15 },
  { header: "Father Name*", key: "fatherName", width: 22 },
  { header: "Mother Name", key: "motherName", width: 22 },
  { header: "Phone", key: "phone", width: 16 },
  { header: "Address", key: "address", width: 24 },
  { header: "Institution", key: "institution", width: 24 },
];

const TEMPLATE_SAMPLE_ROWS = [
  {
    studentName: "MD. ABDUR RAHMAN",
    studentNameBn: "মো. আব্দুর রহমান",
    className: "Five",
    roll: "1",
    gender: "MALE",
    dateOfBirth: "2014-05-12",
    fatherName: "MD. KARIM UDDIN",
    motherName: "FATEMA BEGUM",
    phone: "01711000001",
    address: "Pirgachha, Rangpur",
    institution: "",
  },
  {
    studentName: "AYESHA SIDDIKA",
    studentNameBn: "আয়েশা সিদ্দিকা",
    className: "Five",
    roll: "2",
    gender: "FEMALE",
    dateOfBirth: "2014-08-20",
    fatherName: "MD. SALIM MIA",
    motherName: "ROKEYA KHATUN",
    phone: "01711000002",
    address: "Kaunia, Rangpur",
    institution: "",
  },
];

/** Download a ready-to-fill .xlsx bulk student template. */
export function downloadBulkExcelTemplate(): void {
  downloadExcel({
    filename: "bulk-student-registration-template.xlsx",
    sheetName: "Students",
    columns: TEMPLATE_COLUMNS,
    rows: TEMPLATE_SAMPLE_ROWS,
  });
}

/** Download a ready-to-fill UTF-8 BOM CSV template. */
export function downloadBulkCsvTemplate(): void {
  const escapeCsv = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const headerLine = TEMPLATE_COLUMNS.map((c) => escapeCsv(c.header)).join(",");
  const dataLines = TEMPLATE_SAMPLE_ROWS.map((r) =>
    TEMPLATE_COLUMNS.map((c) => escapeCsv(String(r[c.key as keyof typeof r] ?? ""))).join(",")
  );
  const csv = "\uFEFF" + [headerLine, ...dataLines].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "bulk-student-registration-template.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
