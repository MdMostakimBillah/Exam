"use client";

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Copy, Check, KeyRound, RefreshCw } from "lucide-react";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import {
  getInstitutionPasswordsServer,
  setInstitutionPasswordServer,
} from "@/lib/auth/institution-actions";

/** Fetch stored institution passwords via guarded Super Admin server action. */
export function useInstitutionPasswords(institutionIds: string[]) {
  const idsKey = useMemo(
    () => Array.from(new Set(institutionIds.filter(Boolean))).sort().join(","),
    [institutionIds]
  );

  return useQuery({
    queryKey: ["institution-passwords", idsKey],
    queryFn: () => getInstitutionPasswordsServer(idsKey ? idsKey.split(",") : []),
    enabled: idsKey.length > 0,
    staleTime: 60 * 1000,
  });
}

function generateReadablePassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = upper + lower + digits;
  let out = upper[Math.floor(Math.random() * upper.length)] +
    lower[Math.floor(Math.random() * lower.length)] +
    digits[Math.floor(Math.random() * digits.length)];
  for (let i = out.length; i < 10; i += 1) {
    out += all[Math.floor(Math.random() * all.length)];
  }
  return out;
}

export function InstitutionPasswordDisplay({
  password,
  isDark,
  isBn,
  onRequestReset,
}: {
  password?: string;
  isDark: boolean;
  isBn: boolean;
  onRequestReset: () => void;
}) {
  const { toast } = useToast();
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      toast("success", isBn ? "পাসওয়ার্ড কপি করা হয়েছে" : "Password copied");
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast("error", isBn ? "কপি করা যায়নি" : "Failed to copy password");
    }
  };

  if (!password) {
    return (
      <div className="flex items-center gap-1.5">
        <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
          {isBn ? "সংরক্ষিত নয়" : "Not saved"}
        </span>
        <button
          type="button"
          onClick={onRequestReset}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
            isDark
              ? "bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]"
              : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
          }`}
        >
          <KeyRound className="h-3 w-3" />
          {isBn ? "সেট করুন" : "Set"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <span
        className={`text-[11px] font-mono select-all px-1.5 py-0.5 rounded ${
          isDark ? "bg-white/[0.05] text-zinc-200" : "bg-zinc-100 text-zinc-800"
        }`}
      >
        {revealed ? password : "••••••••"}
      </span>
      <button
        type="button"
        onClick={() => setRevealed((v) => !v)}
        aria-label={revealed ? "Hide password" : "Show password"}
        title={revealed ? (isBn ? "লুকান" : "Hide") : (isBn ? "দেখুন" : "Show")}
        className={`p-1 rounded transition-colors ${
          isDark ? "text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
        }`}
      >
        {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy password"
        title={isBn ? "কপি করুন" : "Copy"}
        className={`p-1 rounded transition-colors ${
          isDark ? "text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
        }`}
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
      <button
        type="button"
        onClick={onRequestReset}
        aria-label="Reset password"
        title={isBn ? "পাসওয়ার্ড পরিবর্তন করুন" : "Reset password"}
        className={`p-1 rounded transition-colors ${
          isDark ? "text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
        }`}
      >
        <KeyRound className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export function SetInstitutionPasswordModal({
  institution,
  onClose,
  isDark,
  isBn,
}: {
  institution: { id: string; name: string; email?: string } | null;
  onClose: () => void;
  isDark: boolean;
  isBn: boolean;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [showInput, setShowInput] = useState(true);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!institution) return;
    if (password.length < 8) {
      toast("error", isBn ? "পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে" : "Password must be at least 8 characters");
      return;
    }
    setSaving(true);
    try {
      const res = await setInstitutionPasswordServer(institution.id, password);
      if (!res.success) {
        toast("error", res.error || (isBn ? "পাসওয়ার্ড আপডেট ব্যর্থ" : "Failed to update password"));
        return;
      }
      await qc.invalidateQueries({ queryKey: ["institution-passwords"] });
      if (res.migrationPending) {
        toast(
          "info",
          isBn
            ? "লগইন পাসওয়ার্ড আপডেট হয়েছে, তবে সংরক্ষণের জন্য migration 0046 চালু করুন।"
            : "Login password updated, but run migration 0046 to store & view passwords."
        );
      } else {
        toast("success", isBn ? "পাসওয়ার্ড আপডেট ও সংরক্ষিত হয়েছে" : "Institution password updated and saved");
      }
      setPassword("");
      onClose();
    } catch (err: unknown) {
      toast("error", err instanceof Error ? err.message : (isBn ? "আপডেট ব্যর্থ" : "Update failed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!institution}
      onClose={() => {
        if (!saving) {
          setPassword("");
          onClose();
        }
      }}
      title={isBn ? "প্রতিষ্ঠানের পাসওয়ার্ড সেট / পরিবর্তন" : "Set / Reset Institution Password"}
      maxWidth="max-w-md"
    >
      {institution && (
        <div className="space-y-4">
          <div
            className={`rounded-md p-3 border text-xs ${
              isDark ? "bg-white/[0.03] border-white/[0.08] text-zinc-300" : "bg-zinc-50 border-zinc-200 text-zinc-700"
            }`}
          >
            <p className={`font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{institution.name}</p>
            {institution.email && <p className="text-[11px] opacity-80 mt-0.5">{institution.email}</p>}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className={`text-xs font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {isBn ? "নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)" : "New Login Password (min 8 chars)"}
              </label>
              <button
                type="button"
                onClick={() => setPassword(generateReadablePassword())}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-accent hover:underline"
              >
                <RefreshCw className="h-3 w-3" />
                {isBn ? "তৈরি করুন" : "Generate"}
              </button>
            </div>
            <div className="relative">
              <Input
                type={showInput ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isBn ? "কমপক্ষে ৮ অক্ষর দিন" : "Enter at least 8 characters"}
                className="pr-9 font-mono"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowInput((v) => !v)}
                className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {showInput ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <ModalFooter>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setPassword("");
                onClose();
              }}
              className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${
                isDark ? "bg-white/[0.08] text-zinc-300 hover:text-white" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900"
              }`}
            >
              {isBn ? "বাতিল" : "Cancel"}
            </button>
            <button
              type="button"
              disabled={saving || password.length < 8}
              onClick={handleSave}
              className="px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-50"
            >
              {saving ? (isBn ? "সংরক্ষণ হচ্ছে..." : "Saving...") : (isBn ? "পাসওয়ার্ড সংরক্ষণ করুন" : "Save Password")}
            </button>
          </ModalFooter>
        </div>
      )}
    </Modal>
  );
}
