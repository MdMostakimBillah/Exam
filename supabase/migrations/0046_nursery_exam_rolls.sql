-- Migration 0046: Nursery class exam roll support (starting at 101001)
-- - Nursery ('Nursery', 'নার্সারি', code 'NUR'/'N'/'0') -> prefix '1010', rolls 101001..109999
-- - Class 1-9 -> 110001..999999, Class 10 -> 100001..109999
-- - Keeps Nursery (1010xx) and Class 10 (100xxx) sequence tracking isolated and
--   skips any candidate roll already taken in the session.
-- - Adds 'UNASSIGNED' gender filter support alongside MALE / FEMALE / OTHER.

DROP FUNCTION IF EXISTS generate_class_exam_rolls(UUID, TEXT);
DROP FUNCTION IF EXISTS generate_class_exam_rolls(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION generate_class_exam_rolls(
  p_session_id UUID,
  p_class TEXT,
  p_gender TEXT DEFAULT NULL
) RETURNS JSON AS $$
DECLARE
  v_n INT;
  v_prefix TEXT;
  v_base INT;
  v_max_seq INT;
  v_total INT;
  v_already INT;
  v_max INT := 0;
  v_assigned INT := 0;
  v_start TEXT := NULL;
  v_end TEXT := NULL;
  v_seq INT;
  v_candidate TEXT;
  rec RECORD;
  v_clean_gender TEXT := NULL;
BEGIN
  -- Only a super admin may generate roll numbers
  IF NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND lower(role) = 'super_admin'
  ) THEN
    RAISE EXCEPTION 'Only a super admin can generate roll numbers';
  END IF;

  IF p_session_id IS NULL OR p_class IS NULL OR btrim(p_class) = '' THEN
    RAISE EXCEPTION 'Session and class are required';
  END IF;

  IF p_gender IS NOT NULL AND btrim(p_gender) <> '' AND upper(btrim(p_gender)) <> 'ALL' THEN
    v_clean_gender := upper(btrim(p_gender));
  END IF;

  -- Resolve the class number from the label:
  --   0) Nursery keywords ('Nursery', 'নার্সারি', 'নার্সারী') -> 0
  --   1) digits, including Bangla digits ('Class 5' / '5' / 'শ্রেণী ৫' -> 5)
  --   2) English number words ('Five' / 'Class Five' / 'Fifth' -> 5)
  --   3) Bangla number words ('পাঁচ' / 'পঞ্চম' -> 5)
  --   4) classes table lookup by name -> Nursery code or digits in code ('CLS-05' -> 5)
  IF p_class ~* '\ynursery\y' OR p_class ~ '(নার্সারি|নার্সারী)' THEN
    v_n := 0;
  END IF;

  IF v_n IS NULL THEN
    v_n := substring(translate(p_class, '০১২৩৪৫৬৭৮৯', '0123456789') FROM '\d+')::INT;
  END IF;

  IF v_n IS NULL THEN
    v_n := CASE lower(substring(lower(p_class)
             from '\y(nursery|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\y'))
      WHEN 'nursery' THEN 0
      WHEN 'one' THEN 1    WHEN 'first' THEN 1
      WHEN 'two' THEN 2    WHEN 'second' THEN 2
      WHEN 'three' THEN 3  WHEN 'third' THEN 3
      WHEN 'four' THEN 4   WHEN 'fourth' THEN 4
      WHEN 'five' THEN 5   WHEN 'fifth' THEN 5
      WHEN 'six' THEN 6    WHEN 'sixth' THEN 6
      WHEN 'seven' THEN 7  WHEN 'seventh' THEN 7
      WHEN 'eight' THEN 8  WHEN 'eighth' THEN 8
      WHEN 'nine' THEN 9   WHEN 'ninth' THEN 9
      WHEN 'ten' THEN 10   WHEN 'tenth' THEN 10
    END;
  END IF;

  IF v_n IS NULL THEN
    v_n := CASE substring(p_class from '(নার্সারি|নার্সারী|এক|দুই|তিন|চার|পঞ্চম|পাঁচ|ছয়|সাত|আট|নয়|দশ)')
      WHEN 'নার্সারি' THEN 0 WHEN 'নার্সারী' THEN 0
      WHEN 'এক' THEN 1       WHEN 'দুই' THEN 2
      WHEN 'তিন' THEN 3      WHEN 'চার' THEN 4
      WHEN 'পঞ্চম' THEN 5    WHEN 'পাঁচ' THEN 5
      WHEN 'ছয়' THEN 6      WHEN 'সাত' THEN 7
      WHEN 'আট' THEN 8       WHEN 'নয়' THEN 9
      WHEN 'দশ' THEN 10
    END;
  END IF;

  IF v_n IS NULL THEN
    SELECT CASE
             WHEN btrim(c.code) ~* '^(nursery|nur|n)$' THEN 0
             WHEN c.code ~ '\d' THEN substring(c.code FROM '\d+')::INT
             ELSE NULL
           END
      INTO v_n
      FROM classes c
     WHERE lower(btrim(c.name)) = lower(btrim(p_class))
       AND (btrim(c.code) ~* '^(nursery|nur|n)$' OR c.code ~ '\d')
     LIMIT 1;
  END IF;

  IF v_n IS NULL THEN
    RAISE EXCEPTION 'Cannot determine a class number from "%"', p_class;
  END IF;

  IF v_n = 0 THEN
    v_prefix := '1010';
    v_base := 101000;                     -- 101001, 101002, ...
    v_max_seq := 8999;                    -- up to 109999
  ELSIF v_n BETWEEN 1 AND 9 THEN
    v_prefix := v_n::TEXT || v_n::TEXT;   -- 1 -> '11', 2 -> '22', ... 9 -> '99'
    v_base := v_prefix::INT * 10000;      -- 110001 .. 999999
    v_max_seq := 9999;
  ELSIF v_n = 10 THEN
    v_prefix := '10';                     -- 10 -> '10'
    v_base := 100000;                     -- 100001 .. 109999
    v_max_seq := 9999;
  ELSE
    RAISE EXCEPTION 'Roll prefixes support Nursery and Class 1-10 only (got "%")', p_class;
  END IF;

  SELECT count(*),
         count(*) FILTER (WHERE exam_roll IS NOT NULL AND btrim(exam_roll) <> '')
    INTO v_total, v_already
    FROM students
   WHERE session_id = p_session_id
     AND class = p_class
     AND (
       v_clean_gender IS NULL
       OR (v_clean_gender = 'UNASSIGNED' AND (gender IS NULL OR btrim(gender) = '' OR upper(btrim(gender)) NOT IN ('MALE', 'FEMALE', 'OTHER')))
       OR (v_clean_gender <> 'UNASSIGNED' AND upper(btrim(gender)) = v_clean_gender)
     );

  IF v_total = 0 THEN
    IF v_clean_gender IS NOT NULL THEN
      RAISE EXCEPTION 'No % students found for "%" in this session', v_clean_gender, p_class;
    ELSE
      RAISE EXCEPTION 'No students found for "%" in this session', p_class;
    END IF;
  END IF;

  -- Serialize concurrent generation (two admins clicking at once)
  PERFORM pg_advisory_xact_lock(724113);

  -- Continue after the highest roll of this class prefix already used in this session
  IF v_n = 0 THEN
    SELECT COALESCE(MAX(exam_roll::INT - v_base), 0)
      INTO v_max
      FROM students
     WHERE session_id = p_session_id
       AND exam_roll IS NOT NULL
       AND exam_roll ~ '^10[1-9][0-9]{3}$'
       AND (
         class = p_class
         OR class ~* '\ynursery\y'
         OR class ~ '(নার্সারি|নার্সারী)'
         OR exam_roll ~ '^1010[0-9]{2}$'
       );
  ELSIF v_n = 10 THEN
    SELECT COALESCE(MAX(substring(exam_roll FROM 3)::INT), 0)
      INTO v_max
      FROM students
     WHERE session_id = p_session_id
       AND exam_roll IS NOT NULL
       AND exam_roll ~ '^10[0-9]{4}$'
       AND NOT (class ~* '\ynursery\y' OR class ~ '(নার্সারি|নার্সারী)')
       AND (class = p_class OR exam_roll ~ '^100[0-9]{3}$');
  ELSE
    SELECT COALESCE(MAX(substring(exam_roll FROM 3)::INT), 0)
      INTO v_max
      FROM students
     WHERE session_id = p_session_id
       AND exam_roll IS NOT NULL
       AND exam_roll ~ ('^' || v_prefix || '[0-9]{4}$');
  END IF;

  -- ASSIGNMENT ORDER = REGISTRATION ORDER.
  -- Only students without a roll are touched -> re-running is safe.
  FOR rec IN
    SELECT s.id
      FROM students s
      LEFT JOIN LATERAL (
        SELECT MIN(r.created_at) AS first_reg
          FROM registrations r
         WHERE r.student_id = s.id
           AND r.session_id = p_session_id
      ) reg ON TRUE
     WHERE s.session_id = p_session_id
       AND s.class = p_class
       AND (s.exam_roll IS NULL OR btrim(s.exam_roll) = '')
       AND (
         v_clean_gender IS NULL
         OR (v_clean_gender = 'UNASSIGNED' AND (s.gender IS NULL OR btrim(s.gender) = '' OR upper(btrim(s.gender)) NOT IN ('MALE', 'FEMALE', 'OTHER')))
         OR (v_clean_gender <> 'UNASSIGNED' AND upper(btrim(s.gender)) = v_clean_gender)
       )
     ORDER BY (reg.first_reg IS NULL),   -- registered students first
              reg.first_reg NULLS LAST,  -- ... earliest registration first
              s.created_at,              -- unregistered: by creation date
              s.id
  LOOP
    v_seq := v_max + 1;
    LOOP
      IF v_seq > v_max_seq THEN
        RAISE EXCEPTION 'Roll numbers exhausted for prefix % (% max per class)', v_prefix, v_max_seq;
      END IF;
      v_candidate := (v_base + v_seq)::TEXT;
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM students
         WHERE session_id = p_session_id
           AND exam_roll = v_candidate
      );
      v_seq := v_seq + 1;
    END LOOP;

    UPDATE students
       SET exam_roll = v_candidate,
           updated_at = now()
     WHERE id = rec.id;

    IF v_assigned = 0 THEN
      v_start := v_candidate;
    END IF;
    v_end := v_candidate;
    v_max := v_seq;
    v_assigned := v_assigned + 1;
  END LOOP;

  RETURN json_build_object(
    'assigned', v_assigned,
    'already', v_already,
    'total', v_total,
    'prefix', v_prefix,
    'start', v_start,
    'end', v_end
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION generate_class_exam_rolls(UUID, TEXT, TEXT) TO authenticated;
