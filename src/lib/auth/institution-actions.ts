"use server";

import { createClient } from "@supabase/supabase-js";
import { createClient as createServerClient } from "@/lib/supabase/server";
import { requireSuperAdmin } from "./action-guard";
import { decryptPassword, encryptPassword } from "./password-vault";

// Service-role client: used ONLY to pre-read rows and to clean up
// storage/auth AFTER the database wipe. The wipe itself runs through the
// cookie-based client so auth.uid() (and the super-admin check inside
// the function) see the real caller.
const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export interface DeleteInstitutionResult {
  success: boolean;
  error?: string;
  /** Per-table deleted row counts returned by the cascade function. */
  counts?: Record<string, number>;
  /** Non-fatal problems (an image or account that could not be removed). */
  warnings?: string[];
}

/**
 * Permanently deletes an institution AND everything that belongs to it,
 * everywhere:
 *  - DB rows (all sessions): students, registrations, results, certificates,
 *    payments, exam centers, marks, admit cards, the institution's user
 *    notifications, profiles (admin + staff) and the institution row —
 *    removed in ONE transaction by delete_institution_cascade().
 *  - Storage images: logo, payment proofs, student photos (best-effort).
 *  - Auth login accounts of the admin and staff (best-effort).
 *
 * Requires the caller to be a super admin — verified here AND inside the
 * database function.
 */
export async function deleteInstitutionServer(
  institutionId: string
): Promise<DeleteInstitutionResult> {
  const warnings: string[] = [];
  try {
    // 1. Authenticate and verify the caller is a super admin (never trust the browser)
    const supabase = await createServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { success: false, error: "Not authenticated" };

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();
    if (!profile || String(profile.role).toUpperCase() !== "SUPER_ADMIN") {
      return { success: false, error: "Only a super admin can delete an institution" };
    }

    // 2. Collect everything needed AFTER the rows are gone
    //    (URLs and account ids disappear with the rows)
    const { data: inst } = await supabaseAdmin
      .from("institutions")
      .select("id, logo_url, admin_user_id")
      .eq("id", institutionId)
      .single();
    if (!inst) return { success: false, error: "Institution not found" };

    const [proofs, photos, profiles] = await Promise.all([
      supabaseAdmin
        .from("payments")
        .select("proof_image")
        .eq("institution_id", institutionId)
        .not("proof_image", "is", null),
      supabaseAdmin
        .from("students")
        .select("photo_url")
        .eq("institution_id", institutionId)
        .not("photo_url", "is", null),
      supabaseAdmin
        .from("profiles")
        .select("id")
        .eq("institution_id", institutionId),
    ]);

    const imageUrls: string[] = [
      inst.logo_url,
      ...(proofs.data || []).map((r) => r.proof_image as string),
      ...(photos.data || []).map((r) => r.photo_url as string),
    ].filter((u): u is string => !!u);

    const accountIds = [
      ...new Set(
        [
          ...(profiles.data || []).map((r) => r.id as string),
          inst.admin_user_id,
        ].filter((id): id is string => !!id)
      ),
    ];

    // 3. Atomic DB wipe — one transaction inside the RPC.
    //    Called with the USER's JWT (cookie client) so the function's
    //    auth.uid() super-admin check passes.
    const { data: counts, error: rpcError } = await supabase.rpc(
      "delete_institution_cascade",
      { p_institution_id: institutionId }
    );
    if (rpcError) return { success: false, error: rpcError.message };

    // 4. Best-effort: remove every stored image (logo / proofs / photos)
    const buckets = new Map<string, Set<string>>();
    for (const url of imageUrls) {
      const parsed = parseStoragePath(url);
      if (!parsed) continue;
      if (!buckets.has(parsed.bucket)) buckets.set(parsed.bucket, new Set());
      buckets.get(parsed.bucket)!.add(parsed.path);
    }
    for (const [bucket, paths] of buckets) {
      const { error } = await supabaseAdmin.storage.from(bucket).remove([...paths]);
      if (error) {
        warnings.push(`storage(${bucket}): ${error.message}`);
      }
    }

    // 5. Best-effort: remove the admin's and staff's login accounts
    for (const accountId of accountIds) {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(accountId);
      if (error && !/not found/i.test(error.message)) {
        warnings.push(`auth(${accountId}): ${error.message}`);
      }
    }

    return {
      success: true,
      counts: (counts as Record<string, number>) || undefined,
      warnings: warnings.length ? warnings : undefined,
    };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Super admin: create an institution TOGETHER WITH its login account.
 *
 * The account is created with `email_confirm: true`, so NO verification
 * email/code is ever sent — the email + password entered here work as the
 * institution's login immediately. (The public /register flow asks for a
 * 6-digit code because it is anonymous; this one is guarded by the
 * super-admin check above.)
 *
 * Mirrors registerInstitution's account wiring: the handle_new_user trigger
 * creates the profile, we attach institution_id afterwards (the trigger
 * deliberately ignores metadata institution_id), then back-reference
 * admin_user_id on the institution row. Every failure rolls back what was
 * already written so no half-created institution is left behind.
 */
export interface CreateInstitutionResult {
  success: boolean;
  error?: string;
  institutionId?: string;
  userId?: string;
}

export async function createInstitutionWithAccountServer(data: {
  name: string;
  code: string;
  slug?: string;
  email: string;
  password: string;
  phone?: string;
  address?: string;
  city?: string;
  district?: string;
  contactPerson?: string;
  contactPersonPhone?: string;
  status?: string;
}): Promise<CreateInstitutionResult> {
  try {
    const caller = await requireSuperAdmin();
    if (!caller.ok) return { success: false, error: caller.error };

    const name = String(data.name || "").trim().toUpperCase();
    const code = String(data.code || "").trim();
    const email = String(data.email || "").trim();
    if (!name) return { success: false, error: "Institution name is required" };
    if (!code) return { success: false, error: "Institution code is required" };
    if (!email.includes("@") || email.length > 254) {
      return { success: false, error: "A valid email is required" };
    }
    if ((data.password || "").length < 8) {
      return { success: false, error: "Password must be at least 8 characters" };
    }
    const status = ["PENDING", "ACTIVE", "SUSPENDED"].includes(String(data.status))
      ? String(data.status)
      : "PENDING";

    // Slug feeds the /i/<slug> URL: keep it slug-safe, fall back to the code
    // (a Bangla name auto-generates an empty slug).
    const rawSlug = String(data.slug || "").toLowerCase().trim();
    const slug = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(rawSlug)
      ? rawSlug
      : `inst-${
          code
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40) || Date.now().toString(36)
        }`;

    // 1. Institution row (service role — caller already proven super admin)
    const { data: inst, error: instError } = await supabaseAdmin
      .from("institutions")
      .insert({
        name,
        code,
        slug,
        email,
        phone: data.phone || "",
        address: data.address || "",
        city: data.city || "",
        district: data.district || "",
        contact_person: data.contactPerson || "",
        contact_person_phone: data.contactPersonPhone || "",
        status,
        total_students: 0,
        total_applications: 0,
      })
      .select("id")
      .single();
    if (instError) {
      if (instError.code === "23505") {
        return { success: false, error: "Institution code or slug already exists" };
      }
      return { success: false, error: instError.message };
    }

    // 2. Login account — email pre-confirmed: NO verification email/code.
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: data.password,
      email_confirm: true,
      app_metadata: { enc_pw: encryptPassword(data.password) },
      user_metadata: { name, role: "institution_admin", institution_id: inst.id },
    });
    if (authError) {
      await supabaseAdmin.from("institutions").delete().eq("id", inst.id);
      const duplicate = /already been registered|already exists/i.test(authError.message);
      return {
        success: false,
        error: duplicate ? "An account with this email already exists" : `Login account: ${authError.message}`,
      };
    }

    // 3. Profile: handle_new_user() normally created it already — UPSERT so a
    //    missing row can never leave the account unlinked (same approach as
    //    createUserServer in user-actions.ts). Sets institution_id too: the
    //    trigger deliberately ignores it from metadata.
    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: authData.user.id,
          email,
          name,
          role: "institution_admin",
          institution_id: inst.id,
        },
        { onConflict: "id" }
      );
    if (profileError) {
      // Profile first: profiles.id references auth.users — deleting the user
      // while its profile row exists would violate the FK.
      await supabaseAdmin.from("profiles").delete().eq("id", authData.user.id);
      await supabaseAdmin.auth.admin.deleteUser(authData.user.id).catch(() => undefined);
      await supabaseAdmin.from("institutions").delete().eq("id", inst.id);
      return { success: false, error: profileError.message };
    }

    // 4. Back-reference used by the /i dashboard's fallback lookup — a failure
    //    here must roll back too, or the admin could not find their institution.
    const { error: linkError } = await supabaseAdmin
      .from("institutions")
      .update({ admin_user_id: authData.user.id })
      .eq("id", inst.id);
    if (linkError) {
      await supabaseAdmin.from("profiles").delete().eq("id", authData.user.id);
      await supabaseAdmin.auth.admin.deleteUser(authData.user.id).catch(() => undefined);
      await supabaseAdmin.from("institutions").delete().eq("id", inst.id);
      return { success: false, error: linkError.message };
    }

    return { success: true, institutionId: inst.id, userId: authData.user.id };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Parses a Supabase public object URL
 * (https://<proj>.supabase.co/storage/v1/object/public/<bucket>/<path...>)
 * into bucket + path. Returns null for anything else (e.g. external URLs).
 */
function parseStoragePath(url: string): { bucket: string; path: string } | null {
  try {
    const { pathname } = new URL(url);
    const parts = pathname.split("/").filter(Boolean);
    const objectIdx = parts.indexOf("object");
    if (parts[0] !== "storage" || objectIdx === -1) return null;
    // public URLs: /storage/v1/object/public/<bucket>/<path...>
    if (parts[objectIdx + 1] !== "public") return null;
    const bucket = parts[objectIdx + 2];
    if (!bucket || objectIdx + 3 > parts.length) return null;
    return { bucket, path: parts.slice(objectIdx + 2).join("/") };
  } catch {
    return null;
  }
}

async function listAllAuthUsers() {
  const users: Array<{ id: string; email?: string; app_metadata?: Record<string, unknown> }> = [];
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data?.users?.length) break;
    users.push(...(data.users as Array<{ id: string; email?: string; app_metadata?: Record<string, unknown> }>));
    if (data.users.length < 1000) break;
  }
  return users;
}

async function resolveInstitutionAdminUser(institutionId: string) {
  const { data: inst, error: instErr } = await supabaseAdmin
    .from("institutions")
    .select("id, name, email, admin_user_id")
    .eq("id", institutionId)
    .maybeSingle();
  if (instErr || !inst) return { inst: null, authUser: null, role: "" };

  const { data: instProfiles } = await supabaseAdmin
    .from("profiles")
    .select("id, role, email")
    .eq("institution_id", institutionId);

  const profileRoleById = new Map<string, string>();
  let fallbackProfileId: string | null = null;
  for (const p of instProfiles || []) {
    const role = String(p.role || "").toLowerCase();
    profileRoleById.set(p.id, role);
    if (role === "institution_admin" && !fallbackProfileId) {
      fallbackProfileId = p.id;
    } else if (role === "staff" && !fallbackProfileId) {
      fallbackProfileId = p.id;
    }
  }

  const candidateId = inst.admin_user_id || fallbackProfileId;
  if (candidateId) {
    const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(candidateId);
    if (userRes?.user) {
      let role = profileRoleById.get(userRes.user.id) || "";
      if (!role) {
        const { data: p } = await supabaseAdmin.from("profiles").select("role").eq("id", userRes.user.id).maybeSingle();
        role = String(p?.role || "").toLowerCase();
      }
      return { inst, authUser: userRes.user, role };
    }
  }

  const emailLc = String(inst.email || "").trim().toLowerCase();
  if (emailLc) {
    const allUsers = await listAllAuthUsers();
    const matched = allUsers.find((u) => String(u.email || "").trim().toLowerCase() === emailLc);
    if (matched) {
      const { data: p } = await supabaseAdmin.from("profiles").select("role").eq("id", matched.id).maybeSingle();
      return { inst, authUser: matched, role: String(p?.role || "").toLowerCase() };
    }
  }

  return { inst, authUser: null, role: "" };
}

/**
 * Super admin: read decrypted login passwords for all institutions that have a
 * recorded password in the server-side vault. Never exposes super_admin or
 * student passwords.
 */
export async function getInstitutionPasswordsServer(): Promise<{
  success: boolean;
  passwords?: Record<string, string>;
  error?: string;
}> {
  try {
    const caller = await requireSuperAdmin();
    if (!caller.ok) return { success: false, error: caller.error };

    const [{ data: insts, error: instErr }, { data: profiles }, allUsers] = await Promise.all([
      supabaseAdmin.from("institutions").select("id, email, admin_user_id"),
      supabaseAdmin.from("profiles").select("id, institution_id, role"),
      listAllAuthUsers(),
    ]);
    if (instErr) return { success: false, error: instErr.message };

    const userById = new Map(allUsers.map((u) => [u.id, u]));
    const userByEmail = new Map<string, (typeof allUsers)[number]>();
    for (const u of allUsers) {
      const em = String(u.email || "").trim().toLowerCase();
      if (em && !userByEmail.has(em)) userByEmail.set(em, u);
    }

    const roleByUserId = new Map<string, string>();
    const instAdminByInstId = new Map<string, string>();
    for (const p of profiles || []) {
      const role = String(p.role || "").toLowerCase();
      roleByUserId.set(p.id, role);
      if (p.institution_id && (role === "institution_admin" || role === "staff")) {
        const existing = instAdminByInstId.get(p.institution_id);
        if (!existing || role === "institution_admin") {
          instAdminByInstId.set(p.institution_id, p.id);
        }
      }
    }

    const passwords: Record<string, string> = {};
    for (const inst of insts || []) {
      const byAdminId = inst.admin_user_id ? userById.get(inst.admin_user_id) : undefined;
      const byProfileId = instAdminByInstId.get(inst.id) ? userById.get(instAdminByInstId.get(inst.id)!) : undefined;
      const byEmail = inst.email ? userByEmail.get(String(inst.email).trim().toLowerCase()) : undefined;

      const candidates = [byAdminId, byProfileId, byEmail].filter(Boolean) as (typeof allUsers)[number][];
      for (const candidate of candidates) {
        const role = roleByUserId.get(candidate.id) || "";
        if (role === "super_admin" || role === "student") continue;
        const plain = decryptPassword(candidate.app_metadata?.enc_pw);
        if (plain) {
          passwords[inst.id] = plain;
          break;
        }
      }
    }

    return { success: true, passwords };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Super admin: read the recorded login password for a single institution.
 */
export async function getInstitutionPasswordServer(institutionId: string): Promise<{
  success: boolean;
  password?: string | null;
  loginEmail?: string | null;
  error?: string;
}> {
  try {
    const caller = await requireSuperAdmin();
    if (!caller.ok) return { success: false, error: caller.error };

    const { inst, authUser, role } = await resolveInstitutionAdminUser(institutionId);
    if (!inst) return { success: false, error: "Institution not found" };
    if (role === "super_admin" || role === "student") {
      return { success: true, password: null, loginEmail: inst.email || null };
    }

    const plain = authUser
      ? decryptPassword((authUser.app_metadata as Record<string, unknown> | undefined)?.enc_pw)
      : null;

    return {
      success: true,
      password: plain,
      loginEmail: authUser?.email || inst.email || null,
    };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Super admin: update an institution's login email and/or password anytime.
 * Keeps `auth.users`, `profiles`, and `institutions.email` synchronized.
 */
export async function updateInstitutionCredentialsServer(params: {
  institutionId: string;
  email?: string;
  password?: string;
}): Promise<{ success: boolean; email?: string; password?: string; error?: string }> {
  try {
    const caller = await requireSuperAdmin();
    if (!caller.ok) return { success: false, error: caller.error };

    const institutionId = String(params.institutionId || "").trim();
    if (!institutionId) return { success: false, error: "Institution id is required" };

    const nextEmail = params.email !== undefined ? String(params.email).trim() : undefined;
    const nextPassword = params.password !== undefined && params.password !== "" ? String(params.password) : undefined;

    if (nextEmail === undefined && nextPassword === undefined) {
      return { success: false, error: "Provide an email or password to update" };
    }
    if (nextEmail !== undefined && (!nextEmail.includes("@") || nextEmail.length > 254)) {
      return { success: false, error: "A valid email is required" };
    }
    if (nextPassword !== undefined && nextPassword.length < 8) {
      return { success: false, error: "Password must be at least 8 characters" };
    }

    const { inst, authUser, role } = await resolveInstitutionAdminUser(institutionId);
    if (!inst) return { success: false, error: "Institution not found" };
    if (role === "super_admin") {
      return { success: false, error: "Cannot change a super admin account from institution settings" };
    }

    const targetEmail = nextEmail ?? String(authUser?.email || inst.email || "").trim();

    if (authUser) {
      const authPatch: {
        email?: string;
        password?: string;
        email_confirm?: boolean;
        app_metadata?: Record<string, unknown>;
      } = {};

      if (nextEmail && nextEmail.toLowerCase() !== String(authUser.email || "").trim().toLowerCase()) {
        authPatch.email = nextEmail;
        authPatch.email_confirm = true;
      }
      if (nextPassword) {
        const existingMeta = (authUser.app_metadata as Record<string, unknown>) || {};
        authPatch.password = nextPassword;
        authPatch.email_confirm = true;
        authPatch.app_metadata = { ...existingMeta, enc_pw: encryptPassword(nextPassword) };
      }

      if (Object.keys(authPatch).length > 0) {
        const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(authUser.id, authPatch);
        if (updErr) {
          const duplicate = /already been registered|already exists|duplicate/i.test(updErr.message);
          return {
            success: false,
            error: duplicate ? "An account with this email already exists" : updErr.message,
          };
        }
      }

      if (nextEmail) {
        const { error: profErr } = await supabaseAdmin
          .from("profiles")
          .update({ email: nextEmail, updated_at: new Date().toISOString() })
          .eq("id", authUser.id);
        if (profErr) return { success: false, error: profErr.message };
      }

      const instPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (nextEmail) instPatch.email = nextEmail;
      if (!inst.admin_user_id) instPatch.admin_user_id = authUser.id;
      const { error: instUpdErr } = await supabaseAdmin
        .from("institutions")
        .update(instPatch)
        .eq("id", inst.id);
      if (instUpdErr) return { success: false, error: instUpdErr.message };

      return { success: true, email: targetEmail, password: nextPassword };
    }

    // Legacy institution without an auth account yet
    if (nextPassword) {
      if (!targetEmail.includes("@")) {
        return { success: false, error: "Institution has no valid login email" };
      }
      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: targetEmail,
        password: nextPassword,
        email_confirm: true,
        app_metadata: { enc_pw: encryptPassword(nextPassword) },
        user_metadata: { name: inst.name, role: "institution_admin", institution_id: inst.id },
      });
      if (createErr || !created.user) {
        return { success: false, error: createErr?.message || "Could not create login account" };
      }

      await supabaseAdmin.from("profiles").upsert(
        {
          id: created.user.id,
          email: targetEmail,
          name: inst.name,
          role: "institution_admin",
          institution_id: inst.id,
        },
        { onConflict: "id" }
      );
      await supabaseAdmin
        .from("institutions")
        .update({ email: targetEmail, admin_user_id: created.user.id, updated_at: new Date().toISOString() })
        .eq("id", inst.id);

      return { success: true, email: targetEmail, password: nextPassword };
    }

    // Email-only update on an institution with no auth account yet
    if (nextEmail) {
      const { error: instUpdErr } = await supabaseAdmin
        .from("institutions")
        .update({ email: nextEmail, updated_at: new Date().toISOString() })
        .eq("id", inst.id);
      if (instUpdErr) return { success: false, error: instUpdErr.message };
    }

    return { success: true, email: targetEmail };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Super admin: set or reset an institution's login password (and record it in
 * the server-side vault so the super admin can view/copy it afterwards).
 */
export async function setInstitutionPasswordServer(
  institutionId: string,
  newPassword: string
): Promise<{ success: boolean; password?: string; error?: string }> {
  const res = await updateInstitutionCredentialsServer({ institutionId, password: newPassword });
  return { success: res.success, password: res.password, error: res.error };
}
