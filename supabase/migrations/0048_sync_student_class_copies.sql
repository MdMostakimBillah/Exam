-- 0048 — Align stored class_name copies with the live student record
--
-- WHY
--   registrations, results, certificates, and admit_cards each store their
--   own `class_name`, written once when the row was created. Editing a student
--   on the Students or Institution Registrations pages only updated
--   `students.class`, leaving `registrations.class_name` (and downstream
--   tables) stuck on the old class.
--
-- WHAT THE APP DOES NOW (no SQL required for new edits)
--   * src/lib/storage/students.ts -> syncStudentClassCopies() mirrors class
--     changes into registrations, results, certificates, and admit_cards.
--   * src/lib/storage/registrations.ts reads the live class from the joined
--     student row, falling back to the stored copy.
--   * src/lib/bulk/bulk-update-service.ts detects out-of-sync class copies and
--     syncs them cleanly.
--
-- WHAT THIS MIGRATION DOES
--   One-time repair of existing rows whose `class_name` drifted from
--   `students.class` before that fix.
--
-- Idempotent — safe to re-run.

UPDATE public.registrations r
SET class_name = btrim(s.class),
    updated_at = now()
FROM public.students s
WHERE s.id = r.student_id
  AND btrim(coalesce(s.class, '')) <> ''
  AND btrim(coalesce(r.class_name, '')) IS DISTINCT FROM btrim(s.class);

UPDATE public.results r
SET class_name = btrim(s.class),
    updated_at = now()
FROM public.students s
WHERE s.id = r.student_id
  AND btrim(coalesce(s.class, '')) <> ''
  AND btrim(coalesce(r.class_name, '')) IS DISTINCT FROM btrim(s.class);

UPDATE public.certificates c
SET class_name = btrim(s.class),
    updated_at = now()
FROM public.students s
WHERE s.id = c.student_id
  AND btrim(coalesce(s.class, '')) <> ''
  AND btrim(coalesce(c.class_name, '')) IS DISTINCT FROM btrim(s.class);

UPDATE public.admit_cards a
SET class_name = btrim(s.class),
    updated_at = now()
FROM public.students s
WHERE s.id = a.student_id
  AND btrim(coalesce(s.class, '')) <> ''
  AND btrim(coalesce(a.class_name, '')) IS DISTINCT FROM btrim(s.class);
