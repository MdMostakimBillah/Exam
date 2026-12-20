-- =====================================================
-- 0047: Institution -> Exam Center assignment
-- =====================================================
-- Allows the super admin to create multiple exam centers
-- (e.g. 2 or 3 centers for a session) and assign each
-- institution to one of those centers. Multiple institutions
-- can share the same exam center.
--
-- Also lets authenticated users read exam_centers so each
-- institution's Admit Cards page can resolve center codes
-- (001, 002, ...) consistently with the super admin view.
-- =====================================================

ALTER TABLE institutions
  ADD COLUMN IF NOT EXISTS exam_center_id UUID REFERENCES exam_centers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_institutions_exam_center
  ON institutions(exam_center_id);

DROP POLICY IF EXISTS "Authenticated read exam_centers" ON exam_centers;
CREATE POLICY "Authenticated read exam_centers" ON exam_centers
  FOR SELECT USING (auth.role() = 'authenticated');
