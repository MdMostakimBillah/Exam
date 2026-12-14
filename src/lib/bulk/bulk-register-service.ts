import { createClient } from "@/lib/supabase/client";
import { fetchStudentIdsByInstitution } from "@/lib/storage/students";
import { generateGlobalRegistrationNumber } from "@/lib/storage/registrations";
import { capitalizeWords } from "@/lib/utils/helpers";
import type { Exam, Institution } from "@/lib/types";
import type { BulkStudentDraft, BulkRowValidation } from "./bulk-student-import";

export interface PreparedBulkItem {
  rowNumber: number;
  draft: BulkStudentDraft;
  validation: BulkRowValidation;
}

export interface BulkCreatedRecord {
  rowNumber: number;
  studentUuid: string;
  studentCode: string;
  registrationId: string;
  registrationNumber: string;
  studentName: string;
  institutionName: string;
  className: string;
  roll: string;
  status: "APPROVED" | "PENDING";
}

export interface BulkFailedRecord {
  rowNumber: number;
  studentName: string;
  reason: string;
}

export interface BulkRegisterResult {
  created: BulkCreatedRecord[];
  failed: BulkFailedRecord[];
}

const CHUNK_SIZE = 25;

/**
 * Fetch the next global sequential number for the current year (YYYYNNNNNN).
 * Tries the SECURITY DEFINER RPC first, then falls back to querying the
 * current year's max registration_number directly (Super Admin RLS sees all).
 */
export async function fetchNextGlobalRegSeq(currentYear: string): Promise<number> {
  try {
    const nextRegStr = await generateGlobalRegistrationNumber();
    if (nextRegStr.startsWith(currentYear) && nextRegStr.length === 10) {
      const parsed = parseInt(nextRegStr.slice(4), 10);
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Fall through to table max lookup
  }

  try {
    const supabase = createClient();
    const { data } = await supabase
      .from("registrations")
      .select("registration_number")
      .like("registration_number", `${currentYear}%`)
      .order("registration_number", { ascending: false })
      .limit(20);
    const maxNum = ((data as { registration_number?: string }[] | null) ?? [])
      .map((r) => String(r.registration_number || ""))
      .filter((n) => n.startsWith(currentYear) && n.length === 10)
      .map((n) => parseInt(n.slice(4), 10))
      .filter((n) => !Number.isNaN(n))
      .reduce((a, b) => Math.max(a, b), 0);
    return maxNum + 1;
  } catch {
    return 1;
  }
}

export function formatGlobalRegNumber(year: string, seq: number): string {
  return `${year}${String(seq).padStart(6, "0")}`;
}

/**
 * Bulk-create student records and linked exam registrations in chunks.
 * Uses PostgreSQL's trg_assign_registration_number BEFORE INSERT trigger to
 * atomically issue sequential YYYYNNNNNN global registration numbers without
 * collisions, and cleans up inserted students if registration creation fails.
 */
export async function bulkRegisterStudents(params: {
  items: PreparedBulkItem[];
  sessionId: string;
  exam: Exam;
  institutions: Institution[];
  initialStatus: "APPROVED" | "PENDING";
  onProgress?: (completed: number, total: number) => void;
}): Promise<BulkRegisterResult> {
  const { items, sessionId, exam, institutions, initialStatus, onProgress } = params;
  const supabase = createClient();
  const institutionMap = new Map(institutions.map((i) => [i.id, i]));

  // Pre-compute next sequential STU-YYYY-NNNN per distinct institution in the batch
  const year = new Date().getFullYear();
  const prefix = `STU-${year}-`;
  const nextSeqByInst = new Map<string, number>();

  const distinctInstIds = Array.from(
    new Set(items.map((i) => i.validation.resolvedInstitutionId).filter(Boolean))
  );
  await Promise.all(
    distinctInstIds.map(async (instId) => {
      const existing = await fetchStudentIdsByInstitution(instId, sessionId);
      const maxNum = existing
        .filter((code) => code.startsWith(prefix))
        .map((code) => parseInt(code.slice(prefix.length), 10))
        .filter((n) => !Number.isNaN(n))
        .reduce((a, b) => Math.max(a, b), 0);
      nextSeqByInst.set(instId, maxNum + 1);
    })
  );

  // Query the starting global registration number once so multi-row inserts
  // get distinct sequential YYYYNNNNNN numbers inside each chunk.
  const currentYear = String(year);
  let nextRegSeq = await fetchNextGlobalRegSeq(currentYear);

  const created: BulkCreatedRecord[] = [];
  const failed: BulkFailedRecord[] = [];
  let processed = 0;

  const chunkSize = items.some((i) => i.draft.photo) ? 12 : CHUNK_SIZE;
  for (let start = 0; start < items.length; start += chunkSize) {
    const chunk = items.slice(start, start + chunkSize);

    const studentPayloads = chunk.map(({ draft, validation }) => {
      const instId = validation.resolvedInstitutionId;
      const seq = nextSeqByInst.get(instId) ?? 1;
      nextSeqByInst.set(instId, seq + 1);
      const studentCode = `${prefix}${String(seq).padStart(4, "0")}`;

      return {
        institution_id: instId,
        session_id: sessionId,
        first_name: draft.studentName.trim().toUpperCase(),
        last_name: "",
        first_name_bn: draft.studentNameBn.trim() || null,
        last_name_bn: null,
        student_id: studentCode,
        class: validation.resolvedClassName,
        section: "",
        roll: draft.roll.trim(),
        date_of_birth: validation.normalizedDob || null,
        gender: validation.normalizedGender,
        father_name: draft.fatherName.trim().toUpperCase(),
        mother_name: draft.motherName.trim().toUpperCase(),
        phone: draft.phone.trim(),
        address: draft.address.trim() ? capitalizeWords(draft.address.trim()) : "",
        photo_url: draft.photo?.trim() || null,
        status: "ACTIVE",
      };
    });

    const { data: insertedStudents, error: studentErr } = await supabase
      .from("students")
      .insert(studentPayloads)
      .select("id, student_id, first_name, class, institution_id, roll");

    if (studentErr || !insertedStudents || insertedStudents.length === 0) {
      const reason = studentErr?.message || "Failed to insert student records";
      for (const item of chunk) {
        failed.push({
          rowNumber: item.rowNumber,
          studentName: item.draft.studentName.trim().toUpperCase() || "-",
          reason,
        });
      }
      processed += chunk.length;
      onProgress?.(processed, items.length);
      continue;
    }

    const regPayloads = insertedStudents.map((stu: any) => {
      const inst = institutionMap.get(stu.institution_id);
      const instLabel = (inst?.nameEn || inst?.name || "").trim().toUpperCase();
      const regNum = formatGlobalRegNumber(currentYear, nextRegSeq);
      nextRegSeq += 1;
      return {
        session_id: sessionId,
        application_id: regNum,
        registration_number: regNum,
        student_id: stu.id,
        student_name: String(stu.first_name || "").trim().toUpperCase(),
        institution_id: stu.institution_id,
        institution_name: instLabel,
        exam_id: exam.id,
        exam_name: exam.name,
        class_name: stu.class,
        status: initialStatus,
        payment_status: initialStatus === "APPROVED" ? "PAID" : "PENDING",
        student_payment_status: "NOT_SUBMITTED",
        payment_amount: exam.registrationFee || 0,
      };
    });

    let insertedRegs: any[] | null = null;
    let regErr: any = null;
    const batchRes = await supabase
      .from("registrations")
      .insert(regPayloads)
      .select("id, student_id, registration_number, student_name, institution_name, class_name, status");
    insertedRegs = batchRes.data;
    regErr = batchRes.error;

    // Concurrent-insert safety net: if precomputed numbers collided, insert rows one-by-one letting DB trigger assign each
    if (regErr) {
      const fallbackRows: any[] = [];
      let fallbackFailedErr: any = null;
      for (const payload of regPayloads) {
        const single = await supabase
          .from("registrations")
          .insert({ ...payload, application_id: "", registration_number: "" })
          .select("id, student_id, registration_number, student_name, institution_name, class_name, status")
          .single();
        if (single.error || !single.data) {
          fallbackFailedErr = single.error;
          break;
        }
        fallbackRows.push(single.data);
      }
      if (!fallbackFailedErr && fallbackRows.length === regPayloads.length) {
        insertedRegs = fallbackRows;
        regErr = null;
        // Re-sync local sequence after concurrent offset
        const lastNum = fallbackRows[fallbackRows.length - 1]?.registration_number || "";
        if (lastNum.startsWith(currentYear) && lastNum.length === 10) {
          const parsed = parseInt(lastNum.slice(4), 10);
          if (!Number.isNaN(parsed)) nextRegSeq = parsed + 1;
        }
      } else {
        // Delete any partially inserted fallback registrations before rolling back students
        if (fallbackRows.length > 0) {
          await supabase.from("registrations").delete().in("id", fallbackRows.map((r) => r.id));
        }
        regErr = fallbackFailedErr || regErr;
      }
    }

    if (regErr || !insertedRegs) {
      // Roll back the newly inserted students for this chunk so no orphan rows stay behind
      const rollbackIds = insertedStudents.map((s: any) => s.id);
      await supabase.from("students").delete().in("id", rollbackIds);
      const reason = regErr?.message || "Failed to create registration records";
      for (const item of chunk) {
        failed.push({
          rowNumber: item.rowNumber,
          studentName: item.draft.studentName.trim().toUpperCase() || "-",
          reason,
        });
      }
      processed += chunk.length;
      onProgress?.(processed, items.length);
      continue;
    }

    const regByStudentId = new Map<string, any>(insertedRegs.map((r: any) => [r.student_id, r]));
    chunk.forEach((item, idx) => {
      const stu = insertedStudents[idx];
      const reg = stu ? regByStudentId.get(stu.id) : undefined;
      if (stu && reg) {
        created.push({
          rowNumber: item.rowNumber,
          studentUuid: stu.id,
          studentCode: stu.student_id,
          registrationId: reg.id,
          registrationNumber: reg.registration_number || "",
          studentName: reg.student_name,
          institutionName: reg.institution_name,
          className: reg.class_name,
          roll: stu.roll || "",
          status: initialStatus,
        });
      } else {
        failed.push({
          rowNumber: item.rowNumber,
          studentName: item.draft.studentName.trim().toUpperCase(),
          reason: "Registration link mismatch",
        });
      }
    });

    processed += chunk.length;
    onProgress?.(processed, items.length);
  }

  return { created, failed };
}
