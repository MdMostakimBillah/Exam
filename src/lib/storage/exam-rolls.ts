import { createClient } from '@/lib/supabase/client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';

const STUDENTS_TABLE = 'students';

export interface ClassRollSummary {
  className: string;
  total: number;
  rolled: number;
}

export interface GenerateRollsResult {
  assigned: number;
  already: number;
  total: number;
  prefix: string;
  start: string | null;
  end: string | null;
}

const EN_WORD_NUM: Record<string, number> = {
  nursery: 0,
  one: 1, first: 1, two: 2, second: 2, three: 3, third: 3,
  four: 4, fourth: 4, five: 5, fifth: 5, six: 6, sixth: 6,
  seven: 7, seventh: 7, eight: 8, eighth: 8, nine: 9, ninth: 9,
  ten: 10, tenth: 10,
};
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const BN_WORD_NUM: [string, number][] = [
  ['নার্সারি', 0], ['নার্সারী', 0],
  ['এক', 1], ['দুই', 2], ['তিন', 3], ['চার', 4],
  ['পঞ্চম', 5], ['পাঁচ', 5], ['ছয়', 6], ['সাত', 7],
  ['আট', 8], ['নয়', 9], ['দশ', 10],
];

const NURSERY_PREFIX = '1010';
const NURSERY_BASE = 101000;
const NURSERY_MAX_SEQ = 8999; // 101001 .. 109999

/**
 * Class label -> class NUMBER (0 for Nursery, 1-10 for Classes 1-10).
 * Class names are free-form — values like 'Nursery', 'নার্সারি', '5',
 * 'Class 5', 'Five', 'Fifth', 'শ্রেণী ৫' all exist in real data.
 * Order: Nursery keywords -> digits (incl. Bangla) -> English words -> Bangla words -> class code.
 * Must mirror the resolution inside generate_class_exam_rolls() in SQL.
 */
export function getClassNumber(className: string, classCode?: string): number | null {
  if (!className) return null;
  const ascii = className.replace(/[০-৯]/g, d => String(BN_DIGITS.indexOf(d)));
  if (/\bnursery\b/i.test(ascii) || className.includes('নার্সারি') || className.includes('নার্সারী')) {
    return 0;
  }
  const digits = ascii.match(/\d+/);
  if (digits) return parseInt(digits[0], 10);
  const word = ascii.toLowerCase().match(
    /\b(nursery|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/
  );
  if (word) return EN_WORD_NUM[word[1]];
  for (const [w, n] of BN_WORD_NUM) {
    if (className.includes(w)) return n;
  }
  if (classCode) {
    const cleanCode = classCode.trim();
    if (/^(nursery|nur|n)$/i.test(cleanCode)) return 0;
    const codeDigits = cleanCode.match(/\d+/);
    if (codeDigits) return parseInt(codeDigits[0], 10);
  }
  return null;
}

/**
 * Class number -> roll prefix:
 *   Nursery -> '1010' (6-digit rolls starting at 101001)
 *   Class 1 -> '11', Class 2 -> '22', ... Class 9 -> '99', Class 10 -> '10'.
 * Returns null when no supported class (Nursery or 1-10) can be determined.
 */
export function getRollPrefix(className: string, classCode?: string): string | null {
  const n = getClassNumber(className, classCode);
  if (n === 0) return NURSERY_PREFIX;
  if (n !== null && n >= 1 && n <= 9) return `${n}${n}`;
  if (n === 10) return '10';
  return null;
}

function getRollSequenceBounds(prefix: string): { base: number; maxSeq: number } | null {
  if (prefix === NURSERY_PREFIX) {
    return { base: NURSERY_BASE, maxSeq: NURSERY_MAX_SEQ };
  }
  if (/^(10|[1-9]{2})$/.test(prefix)) {
    return { base: parseInt(prefix, 10) * 10000, maxSeq: 9999 };
  }
  return null;
}

/** Extract the 1-based sequence number of an existing roll belonging to `prefix`. */
export function parseRollSequence(prefix: string, roll?: string | null): number | null {
  if (!roll) return null;
  const trimmed = roll.trim();
  if (!/^\d{6}$/.test(trimmed)) return null;
  const bounds = getRollSequenceBounds(prefix);
  if (!bounds) return null;
  const num = parseInt(trimmed, 10);
  const seq = num - bounds.base;
  if (seq < 1 || seq > bounds.maxSeq) return null;
  return seq;
}

/** Format a 1-based sequence number into its 6-digit exam roll string. */
export function formatRollFromSequence(prefix: string, seq: number): string {
  const bounds = getRollSequenceBounds(prefix);
  if (!bounds) {
    throw new Error(`Unsupported roll prefix "${prefix}"`);
  }
  return String(bounds.base + seq);
}

/** Compute the next available 6-digit exam roll for `prefix` after `classRolls`. */
export function getNextRollNumber(
  prefix: string,
  classRolls: (string | null | undefined)[],
  takenRolls?: Set<string>
): string | null {
  const bounds = getRollSequenceBounds(prefix);
  if (!bounds) return null;
  let maxSeq = 0;
  for (const r of classRolls) {
    const seq = parseRollSequence(prefix, r);
    if (seq !== null && seq > maxSeq) maxSeq = seq;
  }
  let seq = maxSeq + 1;
  while (seq <= bounds.maxSeq) {
    const candidate = formatRollFromSequence(prefix, seq);
    if (!takenRolls || !takenRolls.has(candidate)) return candidate;
    seq += 1;
  }
  return null;
}

function classSortKey(className: string): number {
  return getClassNumber(className) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * Per-class student counts for the viewed session, straight from the
 * students table: how many students the class has and how many already
 * have an exam roll. Drives the class dropdown and the stats cards.
 */
export async function fetchClassRollSummaries(sessionId?: string): Promise<ClassRollSummary[]> {
  if (!sessionId) return [];
  const supabase = createClient();
  const PAGE = 1000;
  const all: { class: string | null; exam_roll: string | null }[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error } = await supabase
      .from(STUDENTS_TABLE)
      .select('class, exam_roll')
      .eq('session_id', sessionId)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    if (!data) break;
    all.push(...data);
    if (data.length < PAGE) break;
  }
  const map = new Map<string, ClassRollSummary>();
  for (const row of all) {
    const cls = row.class;
    if (!cls) continue;
    const summary = map.get(cls) || { className: cls, total: 0, rolled: 0 };
    summary.total += 1;
    if (row.exam_roll) summary.rolled += 1;
    map.set(cls, summary);
  }
  return [...map.values()].sort(
    (a, b) => classSortKey(a.className) - classSortKey(b.className) || a.className.localeCompare(b.className)
  );
}

export function useClassRollSummaries(sessionId?: string) {
  return useQuery({
    queryKey: ['students', 'class-summaries', sessionId],
    queryFn: () => fetchClassRollSummaries(sessionId),
    enabled: !!sessionId,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: true,
  });
}

interface StudentRollRow {
  id: string;
  class?: string | null;
  gender?: string | null;
  exam_roll?: string | null;
  created_at?: string | null;
}

function matchesGenderFilter(gender: string | null | undefined, cleanGender?: string): boolean {
  if (!cleanGender) return true;
  const up = (gender || '').trim().toUpperCase();
  if (cleanGender === 'UNASSIGNED') {
    return !up || !['MALE', 'FEMALE', 'OTHER'].includes(up);
  }
  return up === cleanGender;
}

/**
 * Client-side roll assignment fallback in case the database RPC
 * has not yet been updated with the latest migration.
 */
async function generateExamRollsClient(
  sessionId: string,
  className: string,
  cleanGender?: string
): Promise<GenerateRollsResult> {
  const supabase = createClient();

  const { data: allClassRows } = await supabase
    .from('classes')
    .select('name, code');
  const classCodeByName = new Map<string, string>();
  for (const row of (allClassRows || []) as { name: string; code: string }[]) {
    classCodeByName.set(row.name.toLowerCase().trim(), row.code);
  }

  const prefix = getRollPrefix(className, classCodeByName.get(className.toLowerCase().trim()));
  const bounds = prefix ? getRollSequenceBounds(prefix) : null;
  if (!prefix || !bounds) {
    throw new Error(`Cannot determine roll prefix for "${className}"`);
  }

  // Paginate session students so >1000-student sessions still know every taken roll
  const PAGE = 1000;
  const sessionStudents: StudentRollRow[] = [];
  for (let page = 0; page < 50; page++) {
    const from = page * PAGE;
    const { data, error: stuError } = await supabase
      .from(STUDENTS_TABLE)
      .select('id, class, gender, exam_roll, created_at')
      .eq('session_id', sessionId)
      .range(from, from + PAGE - 1);
    if (stuError) {
      throw new Error(stuError.message || 'Failed to fetch students');
    }
    if (!data) break;
    sessionStudents.push(...(data as StudentRollRow[]));
    if (data.length < PAGE) break;
  }

  const takenRolls = new Set<string>();
  const prefixRolls: string[] = [];
  const classStudents: StudentRollRow[] = [];

  for (const s of sessionStudents) {
    if (s.exam_roll && s.exam_roll.trim()) {
      takenRolls.add(s.exam_roll.trim());
    }
    const rowClass = (s.class || '').trim();
    const rowPrefix = rowClass
      ? getRollPrefix(rowClass, classCodeByName.get(rowClass.toLowerCase()))
      : null;
    if (rowPrefix === prefix && s.exam_roll) {
      prefixRolls.push(s.exam_roll);
    }
    if (s.class === className) {
      classStudents.push(s);
    }
  }

  // Calculate current max sequence across students of this prefix (Nursery 1010xx stays separate from Class 10 100xxx)
  let maxSeq = 0;
  for (const r of prefixRolls) {
    const seq = parseRollSequence(prefix, r);
    if (seq !== null && seq > maxSeq) maxSeq = seq;
  }

  const targetStudents = classStudents.filter((s) => matchesGenderFilter(s.gender, cleanGender));
  const total = targetStudents.length;
  const already = targetStudents.filter((s) => !!(s.exam_roll && s.exam_roll.trim())).length;

  if (total === 0) {
    throw new Error(cleanGender
      ? `No ${cleanGender} students found for "${className}" in this session`
      : `No students found for "${className}" in this session`);
  }

  const pending = targetStudents.filter((s) => !(s.exam_roll && s.exam_roll.trim()));
  if (pending.length === 0) {
    return {
      assigned: 0,
      already,
      total,
      prefix,
      start: null,
      end: null,
    };
  }

  // Fetch registrations for pending students in chunks to determine registration order
  const pendingIds = pending.map((p) => p.id);
  const firstRegMap = new Map<string, number>();
  const CHUNK = 200;
  for (let i = 0; i < pendingIds.length; i += CHUNK) {
    const batch = pendingIds.slice(i, i + CHUNK);
    const { data: regRows } = await supabase
      .from('registrations')
      .select('student_id, created_at')
      .eq('session_id', sessionId)
      .in('student_id', batch);

    for (const r of (regRows || []) as { student_id?: string; created_at?: string }[]) {
      if (!r.student_id) continue;
      const time = new Date(r.created_at || 0).getTime();
      const existing = firstRegMap.get(r.student_id);
      if (existing === undefined || time < existing) {
        firstRegMap.set(r.student_id, time);
      }
    }
  }

  // Sort pending students: registered first (by earliest registration), then by created_at
  pending.sort((a, b) => {
    const ta = firstRegMap.get(a.id);
    const tb = firstRegMap.get(b.id);
    if (ta !== undefined && tb !== undefined && ta !== tb) return ta - tb;
    if (ta !== undefined && tb === undefined) return -1;
    if (ta === undefined && tb !== undefined) return 1;
    const ca = new Date(a.created_at || 0).getTime();
    const cb = new Date(b.created_at || 0).getTime();
    if (ca !== cb) return ca - cb;
    return a.id.localeCompare(b.id);
  });

  // Assign rolls sequentially starting after maxSeq, skipping any collision in the session
  let assigned = 0;
  let startRoll: string | null = null;
  let endRoll: string | null = null;

  for (const s of pending) {
    let seq = maxSeq + 1;
    let rollStr = '';
    while (seq <= bounds.maxSeq) {
      const candidate = formatRollFromSequence(prefix, seq);
      if (!takenRolls.has(candidate)) {
        rollStr = candidate;
        break;
      }
      seq += 1;
    }
    if (!rollStr || seq > bounds.maxSeq) {
      throw new Error(`Roll numbers exhausted for prefix ${prefix} (${bounds.maxSeq} max per class)`);
    }

    takenRolls.add(rollStr);
    if (assigned === 0) startRoll = rollStr;
    endRoll = rollStr;
    maxSeq = seq;
    assigned++;

    const { error: updateError } = await supabase
      .from(STUDENTS_TABLE)
      .update({ exam_roll: rollStr, updated_at: new Date().toISOString() })
      .eq('id', s.id);

    if (updateError) {
      throw new Error(`Failed to assign roll to student: ${updateError.message}`);
    }
  }

  return {
    assigned,
    already,
    total,
    prefix,
    start: startRoll,
    end: endRoll,
  };
}

/**
 * Assigns exam roll numbers to every student of the class (or gender within the class)
 * that doesn't have one yet. Assigns in REGISTRATION order — the earliest-registered
 * student gets the first (lowest) number, continuing sequentially after any previously
 * generated rolls for this class.
 */
export async function generateExamRolls(
  sessionId: string,
  className: string,
  gender?: string
): Promise<GenerateRollsResult> {
  const supabase = createClient();
  const cleanGender = gender && gender.trim() !== '' && gender.toUpperCase() !== 'ALL'
    ? gender.trim().toUpperCase()
    : undefined;

  // 1. Try RPC first
  try {
    const rpcParams: Record<string, any> = {
      p_session_id: sessionId,
      p_class: className,
    };
    if (cleanGender) {
      rpcParams.p_gender = cleanGender;
    }
    const { data, error } = await supabase.rpc('generate_class_exam_rolls', rpcParams);
    if (!error && data) {
      return data as GenerateRollsResult;
    }
    if (error?.message && (/only a super admin/i.test(error.message) || /exhausted/i.test(error.message))) {
      throw new Error(error.message);
    }
    // If error was parameter mismatch because migration 0041 is not run yet,
    // and gender was NOT specified, try the legacy 2-parameter RPC
    if (error && !cleanGender) {
      const retry = await supabase.rpc('generate_class_exam_rolls', {
        p_session_id: sessionId,
        p_class: className,
      });
      if (!retry.error && retry.data) {
        return retry.data as GenerateRollsResult;
      }
      if (retry.error?.message && (/only a super admin/i.test(retry.error.message) || /exhausted/i.test(retry.error.message))) {
        throw new Error(retry.error.message);
      }
    }
  } catch (err) {
    if (err instanceof Error && (/only a super admin/i.test(err.message) || /exhausted/i.test(err.message))) {
      throw err;
    }
    console.warn('generate_class_exam_rolls RPC failed, falling back to client-side roll assignment:', err);
  }

  // 2. Client-side fallback if RPC is not available or predates Nursery / gender support
  return generateExamRollsClient(sessionId, className, cleanGender);
}

export function useGenerateExamRolls() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sessionId, className, gender }: { sessionId: string; className: string; gender?: string }) =>
      generateExamRolls(sessionId, className, gender),
    onSuccess: () => {
      // Covers by-class lists, class summaries, the students page and the
      // dashboard stats so every surface shows the new rolls immediately.
      qc.invalidateQueries({ queryKey: ['students'] });
      qc.invalidateQueries({ queryKey: ['dashboard', 'stats'] });
    },
  });
}
