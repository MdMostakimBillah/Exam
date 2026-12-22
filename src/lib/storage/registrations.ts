import { Registration } from '../types';
import { createClient } from '@/lib/supabase/client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchCurrentSession } from './sessions';
import { deleteStudent, invalidateStudentRelatedQueries } from './students';

const SUPABASE_TABLE = 'registrations';

const REGISTRATION_COLUMNS = 'id,session_id,application_id,registration_number,student_id,student_name,institution_id,institution_name,exam_id,exam_name,class_name,status,payment_status,student_payment_status,payment_amount,transaction_id,created_at,updated_at';

/**
 * Read select: the registration columns plus the linked student row.
 *
 * `registrations.student_name` is a snapshot written when the registration was
 * created, so editing a student on the Students page never reached this table.
 * Reads therefore prefer the live student name and only fall back to the
 * stored copy when the student row is not visible (or missing).
 */
const REGISTRATION_SELECT = `${REGISTRATION_COLUMNS},student:students(first_name,last_name,class,photo_url)`;
// Lightweight list select: includes live student name & class without multi-KB photo_url
const REGISTRATION_LIST_SELECT = `${REGISTRATION_COLUMNS},student:students(first_name,last_name,class)`;

const DEFAULT_PAGE_SIZE = 20;

function mapRegistration(data: any): Registration {
  const student = Array.isArray(data.student) ? data.student[0] : data.student;
  const liveName = student
    ? `${student.first_name ?? ''} ${student.last_name ?? ''}`.trim()
    : '';
  const liveClass = student?.class ? String(student.class).trim() : '';
  return {
    id: data.id,
    sessionId: data.session_id,
    applicationId: data.application_id,
    registrationNumber: data.registration_number || '',
    studentId: data.student_id,
    studentName: (liveName || data.student_name) ? String(liveName || data.student_name).toUpperCase() : (liveName || data.student_name),
    studentPhoto: student?.photo_url || undefined,
    institutionId: data.institution_id,
    institutionName: data.institution_name ? String(data.institution_name).toUpperCase() : data.institution_name,
    examId: data.exam_id,
    examName: data.exam_name,
    className: liveClass || data.class_name,
    status: data.status,
    paymentStatus: data.payment_status,
    studentPaymentStatus: data.student_payment_status || 'NOT_SUBMITTED',
    paymentAmount: data.payment_amount,
    transactionId: data.transaction_id,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

export async function fetchRegistrations(sessionId?: string, page?: number, pageSize?: number): Promise<Registration[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  if (page !== undefined && pageSize !== undefined) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select(REGISTRATION_SELECT)
      .eq('session_id', sid)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error || !data) return [];
    return data.map(mapRegistration);
  }
  return fetchAllRegistrations(sessionId);
}

export async function fetchRegistrationsByInstitution(institutionId: string, sessionId?: string, page?: number, pageSize?: number): Promise<Registration[]> {
  const supabase = createClient();
  if (!institutionId) return [];
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  if (page !== undefined && pageSize !== undefined) {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select(REGISTRATION_SELECT)
      .eq('session_id', sid)
      .eq('institution_id', institutionId)
      .order('created_at', { ascending: false })
      .range(from, to);
    if (error || !data) return [];
    return data.map(mapRegistration);
  }
  return fetchAllRegistrationsByInstitution(institutionId, sessionId);
}

export async function fetchRegistrationsByExam(examId: string, sessionId?: string, page: number = 1, pageSize: number = DEFAULT_PAGE_SIZE): Promise<Registration[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select(REGISTRATION_SELECT)
    .eq('session_id', sid)
    .eq('exam_id', examId)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error || !data) return [];
  return data.map(mapRegistration);
}

/**
 * Distinct class names among APPROVED registrations for an exam, sorted.
 *
 * The Process Results panel uses this to offer class-wise processing. Only
 * `class_name` is selected and rows are read in pages, so a large exam never
 * hides a class behind PostgREST's response row cap.
 */
export async function fetchExamClassNames(examId: string): Promise<string[]> {
  const supabase = createClient();
  const names = new Set<string>();
  const pageSize = 1000;
  for (let page = 0; page < 10; page += 1) {
    const from = page * pageSize;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select('class_name')
      .eq('exam_id', examId)
      .eq('status', 'APPROVED')
      .order('class_name', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error || !data) break;
    for (const row of data) {
      const name = typeof row.class_name === 'string' ? row.class_name.trim() : '';
      if (name) names.add(name);
    }
    if (data.length < pageSize) break;
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

export function useExamClassNames(examId: string) {
  return useQuery({
    queryKey: ['registration-class-names', examId],
    queryFn: () => fetchExamClassNames(examId),
    enabled: !!examId,
    staleTime: 30 * 1000,
  });
}

/**
 * Normalize a registration status for filtering/counting.
 * APPROVED and VERIFIED both count as APPROVED; returns '' when unknown.
 */
export function normalizeRegistrationStatus(status?: string): string {
  if (!status) return '';
  const u = status.toUpperCase();
  if (u === 'APPROVED' || u === 'VERIFIED') return 'APPROVED';
  if (u === 'PENDING') return 'PENDING';
  if (u === 'REJECTED') return 'REJECTED';
  return u;
}

/**
 * Fetch ALL registrations for an institution + session (pages past the 1000-row
 * per-request cap), newest first. Used to map students to their latest
 * registration number & status on the Students page.
 */
export async function fetchAllRegistrationsByInstitution(institutionId: string, sessionId?: string): Promise<Registration[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const PAGE = 1000;
  const all: any[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select(REGISTRATION_LIST_SELECT)
      .eq('session_id', sid)
      .eq('institution_id', institutionId)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error || !data) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all.map(mapRegistration);
}

/**
 * Fetch ALL registrations across every institution for a session (pages past the
 * 1000-row per-request cap), newest first.
 * Uses REGISTRATION_COLUMNS (without heavy student photo joins) for high performance.
 */
export async function fetchAllRegistrations(sessionId?: string): Promise<Registration[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const PAGE = 1000;
  const all: any[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select(REGISTRATION_LIST_SELECT)
      .eq('session_id', sid)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error || !data) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all.map(mapRegistration);
}

export function useAllRegistrationsByInstitution(institutionId: string, sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'all', 'institution', institutionId, sessionId],
    queryFn: () => fetchAllRegistrationsByInstitution(institutionId, sessionId),
    enabled: !!institutionId,
    staleTime: 30 * 1000,
  });
}

export function useAllRegistrations(sessionId?: string, enabled = true) {
  return useQuery({
    queryKey: ['registrations', 'all', sessionId],
    queryFn: () => fetchAllRegistrations(sessionId),
    enabled,
    staleTime: 30 * 1000,
  });
}

export interface StudentRegistrationMeta {
  studentId: string;
  registrationNumber: string;
  status: string;
  createdAt: string;
}

/**
 * Ultra-lightweight query returning ONLY (studentId, registrationNumber, status, createdAt)
 * without full registration objects or student table joins.
 * Replaces massive downloads on student list and roll number views.
 */
export async function fetchStudentRegistrationMeta(sessionId?: string): Promise<StudentRegistrationMeta[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const PAGE = 1000;
  const all: any[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select('student_id, registration_number, status, created_at')
      .eq('session_id', sid)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error('[registrations] fetchStudentRegistrationMeta error:', error);
      break;
    }
    if (!data) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all.map((d: any) => ({
    studentId: d.student_id,
    registrationNumber: d.registration_number || '',
    status: d.status || '',
    createdAt: d.created_at || '',
  }));
}

export function useStudentRegistrationMeta(sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'student-meta', sessionId],
    queryFn: () => fetchStudentRegistrationMeta(sessionId),
    staleTime: 30 * 1000,
  });
}

export async function fetchInstitutionStudentRegistrationMeta(institutionId: string, sessionId?: string): Promise<StudentRegistrationMeta[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid || !institutionId) return [];
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('student_id, registration_number, status, created_at')
    .eq('session_id', sid)
    .eq('institution_id', institutionId)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[registrations] fetchInstitutionStudentRegistrationMeta error:', error);
    return [];
  }
  if (!data) return [];
  return data.map((d: any) => ({
    studentId: d.student_id,
    registrationNumber: d.registration_number || '',
    status: d.status || '',
    createdAt: d.created_at || '',
  }));
}

export function useInstitutionStudentRegistrationMeta(institutionId: string, sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'student-meta', institutionId, sessionId],
    queryFn: () => fetchInstitutionStudentRegistrationMeta(institutionId, sessionId),
    enabled: !!institutionId,
    staleTime: 30 * 1000,
  });
}

/**
 * Lightweight fee sum query for payments calculation without fetching entire registrations table.
 */
export async function fetchRegistrationFeeSummary(sessionId?: string): Promise<{ paymentAmount: number }[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('payment_amount')
    .eq('session_id', sid);
  if (error || !data) return [];
  return data.map((d: any) => ({ paymentAmount: Number(d.payment_amount || 0) }));
}

export function useRegistrationFeeSummary(sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'fee-summary', sessionId],
    queryFn: () => fetchRegistrationFeeSummary(sessionId),
    staleTime: 30 * 1000,
  });
}

export interface RegistrationClassCountRow {
  institutionId: string;
  examId: string;
  className: string;
  status: string;
}

/**
 * Lightweight query returning only (institutionId, examId, className, status)
 * for all registrations in a session, paged past PostgREST's 1000-row cap.
 * Used by Super Admin reports to render the institution × class application matrix.
 */
export async function fetchRegistrationClassCounts(sessionId?: string): Promise<RegistrationClassCountRow[]> {
  const supabase = createClient();
  const sid = sessionId || (await fetchCurrentSession())?.id;
  if (!sid) return [];
  const PAGE = 1000;
  const all: any[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from(SUPABASE_TABLE)
      .select('institution_id, exam_id, class_name, status')
      .eq('session_id', sid)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error('[registrations] fetchRegistrationClassCounts error:', error);
      break;
    }
    if (!data) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  return all.map((d: any) => ({
    institutionId: d.institution_id || '',
    examId: d.exam_id || '',
    className: (d.class_name || '').trim(),
    status: d.status || '',
  }));
}

export function useRegistrationClassCounts(sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'class-counts', sessionId],
    queryFn: () => fetchRegistrationClassCounts(sessionId),
    enabled: !!sessionId,
    staleTime: 30 * 1000,
  });
}

/**
 * Fetches ALL application_ids globally (no institution filter, no pagination).
 * Used by generateAppId to find the next available number.
 */
export async function fetchAllApplicationIds(): Promise<string[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('application_id');
  if (error || !data) return [];
  return data.map((row: { application_id: string }) => row.application_id);
}

/**
 * Fetches ALL registration_numbers globally (no institution filter, no pagination).
 * Used by generateRegistrationNumber to find the next available number.
 */
export async function fetchAllRegistrationNumbers(): Promise<string[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('registration_number');
  if (error || !data) return [];
  return data.map((row: { registration_number: string }) => row.registration_number).filter(Boolean);
}

/**
 * Generate the next GLOBAL registration number using a database function.
 * The function is SECURITY DEFINER so it bypasses RLS and returns a number that
 * is sequential across ALL institutions (institution B continues from where
 * institution A left off).
 * Format: YYYYNNNNNN (e.g., 2026000001, 2026000002, ...)
 *
 * Throws if the database function is unavailable. We must NEVER fall back to a
 * client-side computation here: RLS only exposes this institution's rows, so a
 * client-side max+1 would hand out a duplicate (e.g. 2026000001 again).
 * A BEFORE INSERT trigger (migration 0006) is the final safety net — it assigns
 * the authoritative next number inside the database on every insert.
 */
export async function generateGlobalRegistrationNumber(): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('get_next_registration_number');
  if (error || !data) {
    const message = error?.message || 'get_next_registration_number() is unavailable';
    console.error('[registration-number] RPC get_next_registration_number failed:', message, error);
    throw new Error(message);
  }
  return data as string;
}

export async function fetchRegistrationById(id: string): Promise<Registration | undefined> {
  const { data, error } = await createClient().from(SUPABASE_TABLE).select(REGISTRATION_SELECT).eq('id', id).single();
  if (error || !data) return undefined;
  return mapRegistration(data);
}

export async function createRegistration(data: Omit<Registration, 'id' | 'createdAt' | 'updatedAt'>): Promise<Registration> {
  const supabase = createClient();
  const { data: result, error } = await supabase
    .from(SUPABASE_TABLE)
    .insert({
      session_id: data.sessionId,
      application_id: data.applicationId,
      registration_number: data.registrationNumber,
      student_id: data.studentId,
      student_name: data.studentName ? String(data.studentName).trim().toUpperCase() : data.studentName,
      institution_id: data.institutionId,
      institution_name: data.institutionName ? String(data.institutionName).trim().toUpperCase() : data.institutionName,
      exam_id: data.examId,
      exam_name: data.examName,
      class_name: data.className,
      status: data.status,
      payment_status: data.paymentStatus,
      student_payment_status: data.studentPaymentStatus,
      payment_amount: data.paymentAmount,
      transaction_id: data.transactionId,
    })
    .select(REGISTRATION_SELECT)
    .single();
  if (error) throw error;
  return mapRegistration(result);
}

export async function updateRegistration(id: string, data: Partial<Registration>): Promise<Registration | undefined> {
  const supabase = createClient();
  const u: any = { updated_at: new Date().toISOString() };
  if (data.sessionId !== undefined) u.session_id = data.sessionId;
  if (data.applicationId !== undefined) u.application_id = data.applicationId;
  if (data.registrationNumber !== undefined) u.registration_number = data.registrationNumber;
  if (data.studentId !== undefined) u.student_id = data.studentId;
  if (data.studentName !== undefined) u.student_name = data.studentName ? String(data.studentName).trim().toUpperCase() : data.studentName;
  if (data.institutionId !== undefined) u.institution_id = data.institutionId;
  if (data.institutionName !== undefined) u.institution_name = data.institutionName ? String(data.institutionName).trim().toUpperCase() : data.institutionName;
  if (data.examId !== undefined) u.exam_id = data.examId;
  if (data.examName !== undefined) u.exam_name = data.examName;
  if (data.className !== undefined) u.class_name = data.className;
  if (data.status !== undefined) u.status = data.status;
  if (data.paymentStatus !== undefined) u.payment_status = data.paymentStatus;
  if (data.studentPaymentStatus !== undefined) u.student_payment_status = data.studentPaymentStatus;
  if (data.paymentAmount !== undefined) u.payment_amount = data.paymentAmount;
  if (data.transactionId !== undefined) u.transaction_id = data.transactionId;
  const { data: result, error } = await supabase.from(SUPABASE_TABLE).update(u).eq('id', id).select(REGISTRATION_SELECT).single();
  if (error) throw error;
  return mapRegistration(result);
}

export async function deleteRegistration(id: string): Promise<boolean> {
  const supabase = createClient();

  // Look up the owning student before deleting so we can remove the student
  // record if this was their only registration (prevents orphan students
  // appearing in Super Admin / Institution views without a registration number).
  const { data: reg, error: fetchError } = await supabase
    .from(SUPABASE_TABLE)
    .select('id, student_id')
    .eq('id', id)
    .maybeSingle();
  if (fetchError) throw fetchError;

  // Clean up registration-scoped child rows before deleting the registration
  // (payments.registration_id is ON DELETE SET NULL; marks/admit_cards RLS
  // checks ownership through registrations).
  await Promise.all([
    supabase.from('marks').delete().eq('registration_id', id),
    supabase.from('admit_cards').delete().eq('registration_id', id),
    supabase.from('payments').delete().eq('registration_id', id),
  ]);

  const { error } = await supabase.from(SUPABASE_TABLE).delete().eq('id', id);
  if (error) throw error;

  if (reg?.student_id) {
    const { count, error: countError } = await supabase
      .from(SUPABASE_TABLE)
      .select('id', { count: 'exact', head: true })
      .eq('student_id', reg.student_id);
    if (countError) throw countError;
    if ((count ?? 0) === 0) {
      await deleteStudent(reg.student_id);
    }
  }

  return true;
}

export function useRegistrations(sessionId?: string, page?: number, pageSize?: number) {
  return useQuery({
    queryKey: ['registrations', sessionId, page, pageSize],
    queryFn: () => fetchRegistrations(sessionId, page, pageSize),
    staleTime: 30 * 1000,
  });
}
export function useRegistrationsByInstitution(institutionId: string, sessionId?: string, page?: number, pageSize?: number) {
  return useQuery({
    queryKey: ['registrations', 'institution', institutionId, sessionId, page, pageSize],
    queryFn: () => fetchRegistrationsByInstitution(institutionId, sessionId, page, pageSize),
    enabled: !!institutionId,
    staleTime: 30 * 1000,
  });
}
export function useRegistrationsByExam(examId: string, sessionId?: string) {
  return useQuery({
    queryKey: ['registrations', 'exam', examId, sessionId],
    queryFn: () => fetchRegistrationsByExam(examId, sessionId),
    enabled: !!examId,
    staleTime: 30 * 1000,
  });
}
export async function fetchRegistrationsByStudent(studentId: string): Promise<Registration[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select(REGISTRATION_COLUMNS)
    .eq('student_id', studentId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map(mapRegistration);
}

export function useRegistrationsByStudent(studentId: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ['registrations', 'student', studentId],
    queryFn: () => fetchRegistrationsByStudent(studentId),
    enabled: !!studentId && (options?.enabled ?? true),
    staleTime: 30 * 1000,
  });
}

export function useRegistrationById(id: string) {
  return useQuery({
    queryKey: ['registrations', id],
    queryFn: () => fetchRegistrationById(id),
    enabled: !!id,
  });
}

export function useCreateRegistration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<Registration, 'id' | 'createdAt' | 'updatedAt'>) => createRegistration(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['registrations'] }),
  });
}

export function useUpdateRegistration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Registration> }) => updateRegistration(id, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['registrations'] }),
  });
}

export function useDeleteRegistration() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteRegistration(id),
    onSuccess: () => invalidateStudentRelatedQueries(qc),
  });
}

/**
 * Fetches all registration numbers for a specific institution.
 * Used by the fallback path in generateRegistrationNumber when the RPC is unavailable.
 */
export async function fetchRegistrationNumbersByInstitution(institutionId: string): Promise<string[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(SUPABASE_TABLE)
    .select('registration_number')
    .eq('institution_id', institutionId);
  if (error || !data) return [];
  return data.map((row: { registration_number: string }) => row.registration_number).filter(Boolean);
}
