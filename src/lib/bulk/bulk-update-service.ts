import { createClient } from "@/lib/supabase/client";
import { STUDENT_LIST_COLUMNS, invalidateStudentPhotoCache } from "@/lib/storage/students";
import { capitalizeWords } from "@/lib/utils/helpers";
import { downloadExcel, type ExcelColumn } from "@/lib/utils/export-excel";
import type { Institution, Student } from "@/lib/types";
import {
  normalizeDateOfBirth,
  normalizeGender,
  resolveClassName,
  resolveInstitution,
} from "./bulk-student-import";

export type BulkUpdateStatus = Student["status"];

export interface BulkStudentOriginal {
  studentName: string;
  studentNameBn: string;
  className: string;
  section: string;
  roll: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: string;
  fatherName: string;
  motherName: string;
  phone: string;
  address: string;
  institutionId: string;
  status: BulkUpdateStatus;
}

export interface BulkUpdateDraft {
  rowKey: string;
  studentUuid: string;
  studentCode: string;
  registrationNumber: string;
  examRoll: string;
  studentName: string;
  studentNameBn: string;
  className: string;
  section: string;
  roll: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: string;
  fatherName: string;
  motherName: string;
  phone: string;
  address: string;
  institutionId: string;
  institutionHint: string;
  status: BulkUpdateStatus;
  /** Newly picked WebP photo data URL (set when photoAction === 'set'). */
  newPhoto?: string;
  photoAction: "keep" | "set" | "clear";
  /** All registration numbers for this student in the session (for matching). */
  regNumbers: string[];
  /** True when at least one registration row has a stale class_name != students.class. */
  classOutOfSync: boolean;
  original: BulkStudentOriginal;
}

export interface BulkUpdateValidation {
  valid: boolean;
  dirty: boolean;
  errors: string[];
  resolvedInstitutionId: string;
  resolvedInstitutionName: string;
  resolvedClassName: string;
  normalizedGender: "MALE" | "FEMALE" | "OTHER";
  normalizedDob: string;
  normalizedStatus: BulkUpdateStatus;
}

export interface BulkUpdatedRecord {
  rowNumber: number;
  studentUuid: string;
  studentCode: string;
  registrationNumber: string;
  studentName: string;
  institutionName: string;
  className: string;
  roll: string;
  status: BulkUpdateStatus;
}

export interface BulkUpdateFailedRecord {
  rowNumber: number;
  studentCode: string;
  studentName: string;
  reason: string;
}

export interface BulkUpdateResult {
  updated: BulkUpdatedRecord[];
  failed: BulkUpdateFailedRecord[];
}

export interface SessionStudentLookupRow {
  id: string;
  institutionId: string;
  studentCode: string;
  registrationNumber: string;
  regNumbers: string[];
  classOutOfSync: boolean;
  examRoll: string;
  studentName: string;
  studentNameBn: string;
  className: string;
  section: string;
  roll: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: string;
  fatherName: string;
  motherName: string;
  phone: string;
  address: string;
  status: BulkUpdateStatus;
}

const VALID_STATUSES: BulkUpdateStatus[] = ["ACTIVE", "INACTIVE", "PENDING", "SUSPENDED"];

export function normalizeStudentStatus(raw?: string | null): BulkUpdateStatus {
  const up = String(raw || "").trim().toUpperCase();
  if (VALID_STATUSES.includes(up as BulkUpdateStatus)) {
    return up as BulkUpdateStatus;
  }
  return "ACTIVE";
}

/**
 * Fetch students for a session (optionally filtered by institution/class) along
 * with their earliest registration number in the session for matching & display.
 */
export async function fetchSessionStudentsForBulkUpdate(params: {
  sessionId: string;
  institutionId?: string;
  className?: string;
}): Promise<SessionStudentLookupRow[]> {
  const { sessionId, institutionId, className } = params;
  const supabase = createClient();
  const PAGE = 1000;
  const rawStudents: any[] = [];

  for (let page = 0; page < 50; page += 1) {
    const from = page * PAGE;
    let query = supabase
      .from("students")
      .select(STUDENT_LIST_COLUMNS)
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true });
    if (institutionId) query = query.eq("institution_id", institutionId);
    if (className) query = query.eq("class", className);
    const { data, error } = await query.range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data) break;
    rawStudents.push(...data);
    if (data.length < PAGE) break;
  }

  // Fetch registration numbers and class copies for this session so matching works
  // across every registration number and out-of-sync class_name rows are detected.
  const regByStudent = new Map<string, string>();
  const regNumsByStudent = new Map<string, string[]>();
  const regClassesByStudent = new Map<string, string[]>();
  for (let page = 0; page < 50; page += 1) {
    const from = page * PAGE;
    let regQuery = supabase
      .from("registrations")
      .select("student_id,registration_number,class_name,created_at")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true });
    if (institutionId) regQuery = regQuery.eq("institution_id", institutionId);
    const { data: regData, error: regErr } = await regQuery.range(from, from + PAGE - 1);
    if (regErr || !regData) break;
    for (const r of regData as { student_id?: string; registration_number?: string; class_name?: string }[]) {
      if (!r.student_id) continue;
      if (r.registration_number) {
        if (!regByStudent.has(r.student_id)) regByStudent.set(r.student_id, r.registration_number);
        const list = regNumsByStudent.get(r.student_id) ?? [];
        list.push(r.registration_number);
        regNumsByStudent.set(r.student_id, list);
      }
      if (r.class_name !== undefined && r.class_name !== null) {
        const clsList = regClassesByStudent.get(r.student_id) ?? [];
        clsList.push(String(r.class_name).trim());
        regClassesByStudent.set(r.student_id, clsList);
      }
    }
    if (regData.length < PAGE) break;
  }

  return rawStudents.map((s) => {
    const stuClass = String(s.class || "").trim();
    const regClasses = regClassesByStudent.get(s.id) ?? [];
    const classOutOfSync = regClasses.some((c) => c !== stuClass);
    return {
      id: s.id,
      institutionId: s.institution_id || "",
      studentCode: s.student_id || "",
      registrationNumber: regByStudent.get(s.id) || "",
      regNumbers: regNumsByStudent.get(s.id) ?? [],
      classOutOfSync,
      examRoll: s.exam_roll || "",
      studentName: `${s.first_name || ""} ${s.last_name || ""}`.trim().toUpperCase(),
      studentNameBn: `${s.first_name_bn || ""} ${s.last_name_bn || ""}`.trim(),
      className: stuClass,
      section: s.section || "",
      roll: s.roll || "",
      gender: normalizeGender(s.gender),
      dateOfBirth: s.date_of_birth || "",
      fatherName: (s.father_name || "").trim().toUpperCase(),
      motherName: (s.mother_name || "").trim().toUpperCase(),
      phone: s.phone || "",
      address: s.address || "",
      status: normalizeStudentStatus(s.status),
    };
  });
}

/** Convert a DB student lookup record into an editable BulkUpdateDraft. */
export function studentToBulkUpdateDraft(s: SessionStudentLookupRow): BulkUpdateDraft {
  const original: BulkStudentOriginal = {
    studentName: s.studentName,
    studentNameBn: s.studentNameBn,
    className: s.className,
    section: s.section,
    roll: s.roll,
    gender: s.gender,
    dateOfBirth: s.dateOfBirth,
    fatherName: s.fatherName,
    motherName: s.motherName,
    phone: s.phone,
    address: s.address,
    institutionId: s.institutionId,
    status: s.status,
  };
  return {
    rowKey: `upd-${s.id}`,
    studentUuid: s.id,
    studentCode: s.studentCode,
    registrationNumber: s.registrationNumber,
    examRoll: s.examRoll,
    studentName: original.studentName,
    studentNameBn: original.studentNameBn,
    className: original.className,
    section: original.section,
    roll: original.roll,
    gender: original.gender,
    dateOfBirth: original.dateOfBirth,
    fatherName: original.fatherName,
    motherName: original.motherName,
    phone: original.phone,
    address: original.address,
    institutionId: original.institutionId,
    institutionHint: "",
    status: original.status,
    photoAction: "keep",
    regNumbers: s.regNumbers,
    classOutOfSync: s.classOutOfSync,
    original,
  };
}

/** Revert an edited draft row back to its original DB values. */
export function revertBulkUpdateDraft(draft: BulkUpdateDraft): BulkUpdateDraft {
  return {
    ...draft,
    ...draft.original,
    institutionHint: "",
    newPhoto: undefined,
    photoAction: "keep",
  };
}

type UpdateColKey =
  | "studentUuid"
  | "studentCode"
  | "registrationNumber"
  | "examRoll"
  | "studentName"
  | "studentNameBn"
  | "className"
  | "section"
  | "roll"
  | "gender"
  | "dateOfBirth"
  | "fatherName"
  | "motherName"
  | "phone"
  | "address"
  | "institutionHint"
  | "status";

const UPDATE_HEADER_ALIASES: Array<[RegExp, UpdateColKey]> = [
  [/^(studentuuid|uuid|id|recordid)$/i, "studentUuid"],
  [/^(studentid|studentcode|stucode|code|শিক্ষার্থীআইডি)$/i, "studentCode"],
  [/^(regno|regnumber|registrationno|registrationnumber|রেজিনং|রেজিস্ট্রেশননম্বর)$/i, "registrationNumber"],
  [/^(examroll|পরীক্ষাররোল)$/i, "examRoll"],
  [/^(studentnamebn|namebn|banglaname|bengaliname|firstnamebn|বাংলায়নাম|বাংলা)$/i, "studentNameBn"],
  [/^(studentname|studentnameen|englishname|name|fullname|firstname|শিক্ষার্থীরনাম|নাম)$/i, "studentName"],
  [/^(class|classname|grade|শ্রেণী|শ্রেণি)$/i, "className"],
  [/^(section|sec|শাখা|সেকশন)$/i, "section"],
  [/^(roll|classroll|rollno|rollnumber|রোল|রোলনম্বর)$/i, "roll"],
  [/^(gender|sex|লিঙ্গ)$/i, "gender"],
  [/^(dob|dateofbirth|birthdate|জন্মতারিখ)$/i, "dateOfBirth"],
  [/^(father|fathername|fathersname|পিতারনাম|পিতা)$/i, "fatherName"],
  [/^(mother|mothername|mothersname|মাতারনাম|মাতা)$/i, "motherName"],
  [/^(phone|mobile|mobileno|phonenumber|contact|ফোন|মোবাইল)$/i, "phone"],
  [/^(address|village|ঠিকানা)$/i, "address"],
  [/^(institution|institutionname|school|madrasah|institute|প্রতিষ্ঠান|প্রতিষ্ঠানেরনাম)$/i, "institutionHint"],
  [/^(status|স্ট্যাটাস|অবস্থা)$/i, "status"],
];

function matchUpdateHeader(header: string): UpdateColKey | null {
  const cleaned = header.replace(/[*()\s_\-:.]/g, "").toLowerCase();
  if (!cleaned) return null;
  for (const [pattern, field] of UPDATE_HEADER_ALIASES) {
    if (pattern.test(cleaned)) return field;
  }
  if (cleaned.includes("uuid")) return "studentUuid";
  if (cleaned.includes("studentid") || cleaned.includes("studentcode")) return "studentCode";
  if (cleaned.includes("reg")) return "registrationNumber";
  if (cleaned.includes("examroll")) return "examRoll";
  if (cleaned.includes("bangla") || cleaned.includes("বাংলা")) return "studentNameBn";
  if (cleaned.includes("father") || cleaned.includes("পিতা")) return "fatherName";
  if (cleaned.includes("mother") || cleaned.includes("মাতা")) return "motherName";
  if (cleaned.includes("institution") || cleaned.includes("school") || cleaned.includes("প্রতিষ্ঠান")) return "institutionHint";
  if (cleaned.includes("student") || cleaned.includes("নাম")) return "studentName";
  if (cleaned.includes("class") || cleaned.includes("শ্রেণ")) return "className";
  if (cleaned.includes("section") || cleaned.includes("সেকশন")) return "section";
  if (cleaned.includes("birth") || cleaned.includes("dob") || cleaned.includes("জন্ম")) return "dateOfBirth";
  if (cleaned.includes("phone") || cleaned.includes("mobile") || cleaned.includes("ফোন")) return "phone";
  if (cleaned.includes("address") || cleaned.includes("ঠিকানা")) return "address";
  if (cleaned.includes("gender") || cleaned.includes("লিঙ্গ")) return "gender";
  if (cleaned.includes("roll") || cleaned.includes("রোল")) return "roll";
  if (cleaned.includes("status") || cleaned.includes("স্ট্যাটাস")) return "status";
  return null;
}

const POSITIONAL_UPDATE_ORDER: UpdateColKey[] = [
  "studentCode",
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
  "status",
];

export interface ParsedBulkUpdateImport {
  matched: BulkUpdateDraft[];
  unmatched: Array<{ rowNumber: number; identifier: string; name: string }>;
}

/**
 * Map a parsed 2D table (CSV/XLSX/Paste) onto existing session students.
 * Only columns present in the sheet overwrite fields; omitted columns keep
 * the student's current database values.
 */
export function matchMatrixToBulkUpdateDrafts(params: {
  matrix: string[][];
  sessionStudents: SessionStudentLookupRow[];
  institutions: Institution[];
}): ParsedBulkUpdateImport {
  const { matrix, sessionStudents, institutions } = params;
  if (matrix.length === 0) return { matched: [], unmatched: [] };

  const headerFields = matrix[0].map((c) => matchUpdateHeader(c));
  const hasHeader = headerFields.filter(Boolean).length >= 2;
  const colMap: Array<UpdateColKey | null> = hasHeader
    ? headerFields
    : POSITIONAL_UPDATE_ORDER.slice(0, matrix[0].length);
  const dataRows = hasHeader ? matrix.slice(1) : matrix;

  const byUuid = new Map<string, SessionStudentLookupRow>();
  const byCode = new Map<string, SessionStudentLookupRow>();
  const byReg = new Map<string, SessionStudentLookupRow>();
  const byExamRoll = new Map<string, SessionStudentLookupRow>();

  for (const s of sessionStudents) {
    if (s.id) byUuid.set(s.id.toLowerCase(), s);
    if (s.studentCode) byCode.set(s.studentCode.trim().toUpperCase(), s);
    if (s.registrationNumber) byReg.set(s.registrationNumber.trim().toUpperCase(), s);
    for (const rn of s.regNumbers || []) {
      if (rn) byReg.set(rn.trim().toUpperCase(), s);
    }
    if (s.examRoll) byExamRoll.set(s.examRoll.trim().toUpperCase(), s);
  }

  const matchedMap = new Map<string, BulkUpdateDraft>();
  const unmatched: Array<{ rowNumber: number; identifier: string; name: string }> = [];

  dataRows.forEach((row, idx) => {
    if (!row.some((v) => v.trim() !== "")) return;
    const rowNumber = hasHeader ? idx + 2 : idx + 1;
    const record: Partial<Record<UpdateColKey, string>> = {};
    colMap.forEach((field, cIdx) => {
      if (!field) return;
      record[field] = (row[cIdx] ?? "").trim();
    });

    const uuidKey = (record.studentUuid || "").toLowerCase();
    const codeKey = (record.studentCode || "").toUpperCase();
    const regKey = (record.registrationNumber || "").toUpperCase();
    const examRollKey = (record.examRoll || "").toUpperCase();

    const found =
      (uuidKey ? byUuid.get(uuidKey) : undefined) ||
      (codeKey ? byCode.get(codeKey) : undefined) ||
      (regKey ? byReg.get(regKey) : undefined) ||
      (examRollKey ? byExamRoll.get(examRollKey) : undefined);

    if (!found) {
      unmatched.push({
        rowNumber,
        identifier: record.studentCode || record.registrationNumber || record.examRoll || record.studentUuid || "-",
        name: record.studentName || "-",
      });
      return;
    }

    const draft = matchedMap.get(found.id) ?? studentToBulkUpdateDraft(found);
    if (record.studentName !== undefined && record.studentName !== "") {
      draft.studentName = record.studentName.toUpperCase();
    }
    if (record.studentNameBn !== undefined) {
      draft.studentNameBn = record.studentNameBn;
    }
    if (record.className !== undefined && record.className !== "") {
      draft.className = record.className;
    }
    if (record.section !== undefined) {
      draft.section = record.section;
    }
    if (record.roll !== undefined) {
      draft.roll = record.roll;
    }
    if (record.gender !== undefined && record.gender !== "") {
      draft.gender = normalizeGender(record.gender);
    }
    if (record.dateOfBirth !== undefined) {
      draft.dateOfBirth = record.dateOfBirth ? normalizeDateOfBirth(record.dateOfBirth).value : "";
    }
    if (record.fatherName !== undefined && record.fatherName !== "") {
      draft.fatherName = record.fatherName.toUpperCase();
    }
    if (record.motherName !== undefined) {
      draft.motherName = record.motherName.toUpperCase();
    }
    if (record.phone !== undefined) {
      draft.phone = record.phone;
    }
    if (record.address !== undefined) {
      draft.address = record.address;
    }
    if (record.institutionHint !== undefined && record.institutionHint !== "") {
      const inst = resolveInstitution(record.institutionHint, institutions, "");
      if (inst) {
        draft.institutionId = inst.id;
        draft.institutionHint = "";
      } else {
        draft.institutionHint = record.institutionHint;
      }
    }
    if (record.status !== undefined && record.status !== "") {
      draft.status = normalizeStudentStatus(record.status);
    }

    matchedMap.set(found.id, draft);
  });

  return {
    matched: Array.from(matchedMap.values()),
    unmatched,
  };
}

/** Validate an edited BulkUpdateDraft and compute whether any field changed vs DB. */
export function validateBulkUpdateDraft(
  draft: BulkUpdateDraft,
  ctx: {
    institutions: Institution[];
    knownClasses: string[];
    isBn?: boolean;
  }
): BulkUpdateValidation {
  const errors: string[] = [];
  const bn = !!ctx.isBn;

  if (!draft.studentUuid) {
    errors.push(bn ? "শিক্ষার্থী মেলেনি" : "Student record missing");
  }
  if (!draft.studentName.trim()) {
    errors.push(bn ? "শিক্ষার্থীর নাম প্রয়োজন" : "Student name required");
  }
  const resolvedClass = resolveClassName(draft.className, ctx.knownClasses, "");
  if (!resolvedClass) {
    errors.push(bn ? "শ্রেণী প্রয়োজন" : "Class required");
  }
  const orig = draft.original;
  // Don't block unrelated edits (like switching class) if father_name was already blank in DB
  if (orig.fatherName.trim() !== "" && !draft.fatherName.trim()) {
    errors.push(bn ? "পিতার নাম প্রয়োজন" : "Father name required");
  }

  const inst = draft.institutionHint.trim()
    ? resolveInstitution(draft.institutionHint, ctx.institutions, "")
    : ctx.institutions.find((i) => i.id === draft.institutionId);
  if (!inst) {
    errors.push(bn ? "প্রতিষ্ঠান মেলেনি" : "Institution not found");
  }

  const dob = normalizeDateOfBirth(draft.dateOfBirth);
  if (!dob.valid && dob.value !== (orig.dateOfBirth || "")) {
    errors.push(bn ? "জন্ম তারিখ সঠিক নয় (YYYY-MM-DD)" : "Invalid DOB (use YYYY-MM-DD)");
  }

  const normalizedGender = normalizeGender(draft.gender);
  const normalizedStatus = normalizeStudentStatus(draft.status);

  const dirty =
    draft.classOutOfSync ||
    draft.studentName.trim().toUpperCase() !== orig.studentName.trim().toUpperCase() ||
    draft.studentNameBn.trim() !== orig.studentNameBn.trim() ||
    resolvedClass !== orig.className.trim() ||
    draft.section.trim() !== orig.section.trim() ||
    draft.roll.trim() !== orig.roll.trim() ||
    normalizedGender !== orig.gender ||
    dob.value !== (orig.dateOfBirth || "") ||
    draft.fatherName.trim().toUpperCase() !== orig.fatherName.trim().toUpperCase() ||
    draft.motherName.trim().toUpperCase() !== orig.motherName.trim().toUpperCase() ||
    draft.phone.trim() !== orig.phone.trim() ||
    draft.address.trim() !== orig.address.trim() ||
    (inst?.id || "") !== orig.institutionId ||
    normalizedStatus !== orig.status ||
    draft.photoAction !== "keep";

  return {
    valid: errors.length === 0,
    dirty,
    errors,
    resolvedInstitutionId: inst?.id || "",
    resolvedInstitutionName: inst ? (inst.nameEn || inst.name).toUpperCase() : "",
    resolvedClassName: resolvedClass,
    normalizedGender,
    normalizedDob: dob.value,
    normalizedStatus,
  };
}

export interface PreparedBulkUpdateItem {
  rowNumber: number;
  draft: BulkUpdateDraft;
  validation: BulkUpdateValidation;
}

const NAME_COPY_TABLES = ["registrations", "payments", "results", "certificates", "admit_cards"] as const;
const CLASS_COPY_TABLES = ["registrations", "results", "certificates", "admit_cards"] as const;

/**
 * Bulk-update existing students in batches and keep mirrored student name,
 * class name, and institution copies in sync across related tables.
 */
export async function bulkUpdateStudents(params: {
  items: PreparedBulkUpdateItem[];
  institutions: Institution[];
  onProgress?: (completed: number, total: number) => void;
}): Promise<BulkUpdateResult> {
  const { items, institutions, onProgress } = params;
  const supabase = createClient();
  const instMap = new Map(institutions.map((i) => [i.id, i]));
  const updated: BulkUpdatedRecord[] = [];
  const failed: BulkUpdateFailedRecord[] = [];
  let completed = 0;

  const CONCURRENCY = items.some((i) => i.draft.photoAction === "set") ? 5 : 10;

  const updateOne = async (item: PreparedBulkUpdateItem) => {
    const { rowNumber, draft, validation } = item;
    const orig = draft.original;
    const nextName = draft.studentName.trim().toUpperCase();
    const nextNameBn = draft.studentNameBn.trim();
    const nextClass = validation.resolvedClassName;
    const nextInstId = validation.resolvedInstitutionId;
    const nextFather = draft.fatherName.trim().toUpperCase();
    const nextMother = draft.motherName.trim().toUpperCase();
    const nextAddress = draft.address.trim() ? capitalizeWords(draft.address.trim()) : "";

    const now = new Date().toISOString();
    const payload: Record<string, any> = {
      updated_at: now,
    };

    const nameChanged = nextName !== orig.studentName.trim().toUpperCase();
    const nameBnChanged = nextNameBn !== orig.studentNameBn.trim();
    const classChanged = nextClass !== orig.className.trim();
    const shouldSyncClass = classChanged || draft.classOutOfSync;
    const instChanged = nextInstId !== orig.institutionId;

    if (nameChanged) {
      payload.first_name = nextName;
      payload.last_name = "";
    }
    if (nameBnChanged) {
      payload.first_name_bn = nextNameBn || null;
      payload.last_name_bn = null;
    }
    if (classChanged) payload.class = nextClass;
    if (draft.section.trim() !== orig.section.trim()) payload.section = draft.section.trim();
    if (draft.roll.trim() !== orig.roll.trim()) payload.roll = draft.roll.trim();
    if (validation.normalizedGender !== orig.gender) payload.gender = validation.normalizedGender;
    if (validation.normalizedDob !== (orig.dateOfBirth || "")) {
      payload.date_of_birth = validation.normalizedDob || null;
    }
    if (nextFather !== orig.fatherName.trim().toUpperCase()) payload.father_name = nextFather;
    if (nextMother !== orig.motherName.trim().toUpperCase()) payload.mother_name = nextMother;
    if (draft.phone.trim() !== orig.phone.trim()) payload.phone = draft.phone.trim();
    if (draft.address.trim() !== orig.address.trim()) payload.address = nextAddress;
    if (instChanged) payload.institution_id = nextInstId;
    if (validation.normalizedStatus !== orig.status) payload.status = validation.normalizedStatus;
    if (draft.photoAction === "set" && draft.newPhoto) {
      payload.photo_url = draft.newPhoto;
    } else if (draft.photoAction === "clear") {
      payload.photo_url = null;
    }

    if (Object.keys(payload).length > 1) {
      const { error } = await supabase
        .from("students")
        .update(payload)
        .eq("id", draft.studentUuid);

      if (error) {
        failed.push({
          rowNumber,
          studentCode: draft.studentCode,
          studentName: nextName || "-",
          reason: error.message,
        });
        return;
      }
    }

    if (draft.photoAction !== "keep") {
      invalidateStudentPhotoCache(draft.studentUuid);
    }

    // Keep mirrored columns in related tables consistent and surface registration sync errors
    const syncTasks: Array<Promise<{ table: string; error: { message: string } | null }>> = [];
    const runSync = async (table: string, patch: Record<string, unknown>) => {
      const { error: syncErr } = await supabase.from(table).update(patch).eq("student_id", draft.studentUuid);
      return { table, error: syncErr ? { message: syncErr.message } : null };
    };

    if (nameChanged) {
      for (const table of NAME_COPY_TABLES) {
        syncTasks.push(runSync(table, { student_name: nextName, updated_at: now }));
      }
    }
    if (shouldSyncClass) {
      for (const table of CLASS_COPY_TABLES) {
        syncTasks.push(runSync(table, { class_name: nextClass, updated_at: now }));
      }
    }
    if (instChanged) {
      const nextInst = instMap.get(nextInstId);
      const instLabel = (nextInst?.nameEn || nextInst?.name || "").trim().toUpperCase();
      for (const table of NAME_COPY_TABLES) {
        syncTasks.push(
          runSync(table, { institution_id: nextInstId, institution_name: instLabel, updated_at: now })
        );
      }
    }
    if (syncTasks.length > 0) {
      const syncResults = await Promise.all(syncTasks);
      const regFailure = syncResults.find((r) => r.table === "registrations" && r.error);
      if (regFailure?.error) {
        failed.push({
          rowNumber,
          studentCode: draft.studentCode,
          studentName: nextName || "-",
          reason: `Registration sync failed: ${regFailure.error.message}`,
        });
        return;
      }
      for (const res of syncResults) {
        if (res.error) {
          console.warn(`[bulk-update] could not sync ${res.table}:`, res.error.message);
        }
      }
    }

    updated.push({
      rowNumber,
      studentUuid: draft.studentUuid,
      studentCode: draft.studentCode,
      registrationNumber: draft.registrationNumber,
      studentName: nextName,
      institutionName: validation.resolvedInstitutionName,
      className: nextClass,
      roll: draft.roll.trim(),
      status: validation.normalizedStatus,
    });
  };

  for (let i = 0; i < items.length; i += CONCURRENCY) {
    const batch = items.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(updateOne));
    completed += batch.length;
    onProgress?.(completed, items.length);
  }

  return { updated, failed };
}

const UPDATE_EXPORT_COLUMNS: ExcelColumn[] = [
  { header: "Student ID", key: "studentCode", width: 16 },
  { header: "Reg No", key: "registrationNumber", width: 16 },
  { header: "Exam Roll", key: "examRoll", width: 12 },
  { header: "Student Name*", key: "studentName", width: 24 },
  { header: "Name (Bangla)", key: "studentNameBn", width: 22 },
  { header: "Class*", key: "className", width: 12 },
  { header: "Section", key: "section", width: 10 },
  { header: "Roll", key: "roll", width: 10 },
  { header: "Gender", key: "gender", width: 10 },
  { header: "Date of Birth", key: "dateOfBirth", width: 14 },
  { header: "Father Name*", key: "fatherName", width: 22 },
  { header: "Mother Name", key: "motherName", width: 22 },
  { header: "Phone", key: "phone", width: 15 },
  { header: "Address", key: "address", width: 24 },
  { header: "Institution", key: "institution", width: 26 },
  { header: "Status", key: "status", width: 12 },
];

/** Export loaded student rows as an editable .xlsx sheet for offline Excel editing. */
export function exportBulkUpdateExcel(
  drafts: BulkUpdateDraft[],
  institutions: Institution[],
  getInstName: (name?: string | null, id?: string) => string
): void {
  const instMap = new Map(institutions.map((i) => [i.id, i]));
  downloadExcel({
    filename: `bulk-student-update-${new Date().toISOString().slice(0, 10)}.xlsx`,
    sheetName: "Students",
    columns: UPDATE_EXPORT_COLUMNS,
    rows: drafts.map((d) => {
      const inst = instMap.get(d.institutionId);
      return {
        studentCode: d.studentCode,
        registrationNumber: d.registrationNumber,
        examRoll: d.examRoll,
        studentName: d.studentName,
        studentNameBn: d.studentNameBn,
        className: d.className,
        section: d.section,
        roll: d.roll,
        gender: d.gender,
        dateOfBirth: d.dateOfBirth,
        fatherName: d.fatherName,
        motherName: d.motherName,
        phone: d.phone,
        address: d.address,
        institution: inst ? getInstName(inst.name, inst.id) : "",
        status: d.status,
      };
    }),
  });
}

/** Download a sample .xlsx template showing how to match & update students by Student ID / Reg No. */
export function downloadBulkUpdateTemplate(): void {
  downloadExcel({
    filename: "bulk-student-update-template.xlsx",
    sheetName: "Update Students",
    columns: UPDATE_EXPORT_COLUMNS,
    rows: [
      {
        studentCode: "STU-2026-0001",
        registrationNumber: "2026000001",
        examRoll: "",
        studentName: "MD. ABDUR RAHMAN",
        studentNameBn: "মো. আব্দুর রহমান",
        className: "Five",
        section: "",
        roll: "1",
        gender: "MALE",
        dateOfBirth: "2014-05-12",
        fatherName: "MD. KARIM UDDIN",
        motherName: "FATEMA BEGUM",
        phone: "01711000001",
        address: "Pirgachha, Rangpur",
        institution: "",
        status: "ACTIVE",
      },
    ],
  });
}
