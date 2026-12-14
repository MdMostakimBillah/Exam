-- ============================================================
-- 0046: Encrypted Institution Credential Vault (Super Admin only)
-- Stores AES-256-GCM encrypted institution admin passwords created or
-- reset through guarded server actions so Super Admins can view, copy,
-- and reset institution login credentials.
-- Zero public / student / institution RLS policies: accessible ONLY via
-- service_role inside requireSuperAdmin()-guarded Server Actions.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.institution_credentials (
  institution_id UUID PRIMARY KEY REFERENCES public.institutions(id) ON DELETE CASCADE,
  encrypted_password TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.institution_credentials ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.institution_credentials FROM anon, authenticated;
GRANT ALL ON public.institution_credentials TO service_role;
