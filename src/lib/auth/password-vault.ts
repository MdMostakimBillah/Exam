import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

const TOKEN_PREFIX = "v1:";

function getVaultKey(): Buffer {
  const secret =
    process.env.PASSWORD_VAULT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    throw new Error("Missing PASSWORD_VAULT_SECRET or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createHash("sha256").update("scholarx-pw-vault-v1:").update(secret).digest();
}

/**
 * Encrypts a plaintext password using AES-256-GCM so it can be stored in
 * Supabase Auth app_metadata without storing plaintext in database dumps or JWTs.
 */
export function encryptPassword(plain: string): string {
  const key = getVaultKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${TOKEN_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

/**
 * Decrypts a token created by `encryptPassword`. Returns null for missing or
 * invalid tokens so legacy accounts fail gracefully.
 */
export function decryptPassword(token: unknown): string | null {
  if (typeof token !== "string" || !token.startsWith(TOKEN_PREFIX)) return null;
  try {
    const parts = token.slice(TOKEN_PREFIX.length).split(":");
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const ciphertext = Buffer.from(parts[2], "base64");
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = createDecipheriv("aes-256-gcm", getVaultKey(), iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plain.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Stores an encrypted copy of an institution account's password in
 * `auth.users.app_metadata.enc_pw`, skipping the write if it already matches.
 */
export async function saveEncryptedAccountPassword(
  supabaseAdmin: SupabaseClient,
  userId: string,
  plainPassword: string,
  existingAppMeta?: Record<string, unknown> | null
): Promise<void> {
  if (!userId || !plainPassword) return;
  let meta = existingAppMeta ?? null;
  if (!meta) {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data?.user) return;
    meta = (data.user.app_metadata as Record<string, unknown>) || {};
  }

  if (decryptPassword(meta.enc_pw) === plainPassword) {
    return;
  }

  await supabaseAdmin.auth.admin.updateUserById(userId, {
    app_metadata: {
      ...meta,
      enc_pw: encryptPassword(plainPassword),
    },
  });
}
