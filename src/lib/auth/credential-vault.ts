import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

const VAULT_PREFIX = "v1:";

/**
 * Derive a deterministic 32-byte AES-256 key from server-only env secrets.
 * Never exposed to browser code (only imported from "use server" modules).
 */
function getVaultKey(): Buffer {
  const secret =
    process.env.CREDENTIAL_VAULT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "scholarx-local-dev-vault-fallback";
  return createHash("sha256")
    .update(`scholarx:institution-credential-vault:${secret}`)
    .digest();
}

export function encryptInstitutionPassword(plainPassword: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainPassword, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VAULT_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptInstitutionPassword(payload: string | null | undefined): string | null {
  if (!payload || !payload.startsWith(VAULT_PREFIX)) return null;
  try {
    const parts = payload.slice(VAULT_PREFIX.length).split(":");
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const encrypted = Buffer.from(parts[2], "base64");
    const decipher = createDecipheriv("aes-256-gcm", getVaultKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function isCredentialTableMissingError(error: unknown): boolean {
  const msg = String((error as { message?: string; code?: string })?.message ?? "");
  const code = String((error as { code?: string })?.code ?? "");
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    /institution_credentials/i.test(msg) && /(does not exist|schema cache|not found)/i.test(msg)
  );
}

/**
 * Upsert encrypted password for an institution into public.institution_credentials.
 * Returns { ok: false, tableMissing: true } cleanly if migration 0046 is not applied yet.
 */
export async function saveInstitutionCredential(
  supabaseAdmin: SupabaseClient,
  institutionId: string,
  plainPassword: string
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  if (!institutionId || !plainPassword) {
    return { ok: false, error: "Missing institutionId or password" };
  }
  const encrypted = encryptInstitutionPassword(plainPassword);
  const { error } = await supabaseAdmin.from("institution_credentials").upsert(
    {
      institution_id: institutionId,
      encrypted_password: encrypted,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "institution_id" }
  );
  if (error) {
    if (isCredentialTableMissingError(error)) {
      return { ok: false, tableMissing: true, error: error.message };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/** Resolve linked institution for an auth user and sync their updated password (best-effort). */
export async function syncInstitutionCredentialForUser(
  supabaseAdmin: SupabaseClient,
  userId: string,
  plainPassword: string
): Promise<void> {
  if (!userId || !plainPassword) return;
  try {
    const { data: instByAdmin } = await supabaseAdmin
      .from("institutions")
      .select("id")
      .eq("admin_user_id", userId)
      .limit(1);
    let institutionId = (instByAdmin as { id: string }[] | null)?.[0]?.id;

    if (!institutionId) {
      const { data: prof } = await supabaseAdmin
        .from("profiles")
        .select("institution_id, role")
        .eq("id", userId)
        .single();
      if (prof?.institution_id && String(prof.role || "").toLowerCase() === "institution_admin") {
        institutionId = prof.institution_id as string;
      }
    }

    if (institutionId) {
      await saveInstitutionCredential(supabaseAdmin, institutionId, plainPassword);
    }
  } catch {
    // Non-fatal: never block auth password change if vault sync fails
  }
}
