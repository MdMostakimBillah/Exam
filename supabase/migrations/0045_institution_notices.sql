-- =====================================================================
-- 0045 — Institution Notices (Broadcast from Super Admin to All Institutions)
-- =====================================================================
--
-- Creates `public.notices` so the super admin can publish timed notices
-- to all institutions (displayed below the Registration Stats card on
-- `/i/[institutionSlug]/dashboard`), and links `public.notifications`
-- rows via `notice_id` (ON DELETE CASCADE) and `expires_at` so expired
-- or deleted notices are removed everywhere automatically.
--
-- IDEMPOTENT: safe to run multiple times in the Supabase SQL Editor.
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1) public.notices
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info'
    CHECK (type IN ('info', 'success', 'warning', 'error')),
  target TEXT NOT NULL DEFAULT 'ALL_INSTITUTIONS'
    CHECK (target IN ('ALL_INSTITUTIONS')),
  expires_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notices_created_at
  ON public.notices (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notices_expires_at
  ON public.notices (expires_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notices TO service_role;

ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Super admin full access notices" ON public.notices;
CREATE POLICY "Super admin full access notices" ON public.notices
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "Authenticated read active notices" ON public.notices;
CREATE POLICY "Authenticated read active notices" ON public.notices
  FOR SELECT TO authenticated
  USING (expires_at IS NULL OR expires_at > now());

-- ---------------------------------------------------------------------
-- 2) Link notifications -> notices (cascade delete + expiry)
-- ---------------------------------------------------------------------
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS notice_id UUID REFERENCES public.notices(id) ON DELETE CASCADE;

ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_notifications_notice_id
  ON public.notifications (notice_id);

CREATE INDEX IF NOT EXISTS idx_notifications_expires_at
  ON public.notifications (expires_at);

-- Replace broad policy with explicit policies so expired notice-notifications
-- are never returned on SELECT, while users still manage their own rows.
DROP POLICY IF EXISTS "Users own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users select active own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users insert own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users update own notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users delete own notifications" ON public.notifications;

CREATE POLICY "Users select active own notifications" ON public.notifications
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    AND (expires_at IS NULL OR expires_at > now())
  );

CREATE POLICY "Users insert own notifications" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users update own notifications" ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Users delete own notifications" ON public.notifications
  FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 3) SECURITY DEFINER RPCs for Super Admin notice creation & deletion
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_institution_notice(
  p_title TEXT,
  p_message TEXT,
  p_type TEXT DEFAULT 'info',
  p_expires_at TIMESTAMPTZ DEFAULT NULL
) RETURNS public.notices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_notice public.notices;
  v_clean_title TEXT := btrim(COALESCE(p_title, ''));
  v_clean_message TEXT := btrim(COALESCE(p_message, ''));
  v_clean_type TEXT := lower(btrim(COALESCE(p_type, 'info')));
  v_target RECORD;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only a super admin can create institution notices'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_title = '' OR v_clean_message = '' THEN
    RAISE EXCEPTION 'Notice title and message are required'
      USING ERRCODE = '22023';
  END IF;

  IF v_clean_type NOT IN ('info', 'success', 'warning', 'error') THEN
    v_clean_type := 'info';
  END IF;

  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    RAISE EXCEPTION 'Notice expiration time must be in the future'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.notices (title, message, type, target, expires_at, created_by)
  VALUES (v_clean_title, v_clean_message, v_clean_type, 'ALL_INSTITUTIONS', p_expires_at, auth.uid())
  RETURNING * INTO v_notice;

  -- Also deliver a linked bell notification to all institution accounts.
  -- ON DELETE CASCADE on notice_id removes all of these if the notice is deleted.
  FOR v_target IN
    SELECT DISTINCT ON (p.id)
      p.id AS user_id,
      COALESCE(i_prof.slug, i_admin.slug) AS slug
    FROM public.profiles p
    LEFT JOIN public.institutions i_prof ON i_prof.id = p.institution_id
    LEFT JOIN public.institutions i_admin ON i_admin.admin_user_id = p.id
    WHERE lower(COALESCE(p.role, '')) NOT IN ('super_admin', 'student')
      AND (
        lower(COALESCE(p.role, '')) IN ('institution_admin', 'staff', 'viewer')
        OR p.institution_id IS NOT NULL
        OR i_admin.id IS NOT NULL
      )
  LOOP
    INSERT INTO public.notifications (
      user_id, title, message, type, read, link, notice_id, expires_at
    ) VALUES (
      v_target.user_id,
      v_clean_title,
      v_clean_message,
      v_clean_type,
      false,
      CASE
        WHEN v_target.slug IS NOT NULL AND v_target.slug <> ''
          THEN '/i/' || v_target.slug || '/dashboard'
        ELSE '/i'
      END,
      v_notice.id,
      p_expires_at
    );
  END LOOP;

  RETURN v_notice;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_institution_notice(
  p_notice_id UUID
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Only a super admin can delete institution notices'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.notices WHERE id = p_notice_id;
  RETURN FOUND;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_institution_notice(TEXT, TEXT, TEXT, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_institution_notice(UUID) TO authenticated;

-- ---------------------------------------------------------------------
-- 4) Realtime publication so institution dashboards & bells update live
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notices'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notices;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;

COMMIT;
