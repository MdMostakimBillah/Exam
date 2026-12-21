"use client";
import { useState, useEffect, useMemo } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { useTableSelection } from "@/hooks/use-table-selection";
import { useUrlSearchSync } from "@/hooks/use-url-search";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { useInstitutions, useUpdateInstitution, useDeleteInstitution, useInstitutionName } from "@/lib/storage/institutions";
import { useExamCenters, formatExamCenterLabel } from "@/lib/storage/exam-centers";
import { createInstitutionWithAccountServer, getInstitutionPasswordsServer, updateInstitutionCredentialsServer } from "@/lib/auth/institution-actions";
import { useInstitutionStudentCounts } from "@/lib/storage/students";
import { useCurrentSession } from "@/lib/storage/sessions";
import { Institution } from "@/lib/types";
import { Building2, Search, Users, Mail, Phone, Trash2, Eye, EyeOff, Check, X, Ban, Plus, FileDown, Edit, Lock, Unlock, School, BarChart3, KeyRound, Copy } from "lucide-react";
import { formatRollRangeLabel } from "@/lib/marks/roll-range";
import { TableActionMenu, TableActionItem, TableActionDivider } from "@/components/ui/table-action-menu";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { useToast } from "@/components/ui/toast";
import Link from "next/link";
import { LoadingBar } from "@/components/ui/loading-bar";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export default function InstitutionsPage() {
  const [mounted, setMounted] = useState(false);
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const { toast } = useToast();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "", code: "", slug: "", email: "", password: "", phone: "", address: "", city: "", district: "", contactPerson: "", contactPersonPhone: "", status: "PENDING" as Institution["status"],
  });
  const [editingInst, setEditingInst] = useState<Institution | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    nameEn: "",
    code: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    district: "",
    contactPerson: "",
    contactPersonPhone: "",
    examCenterId: "",
  });
  const [updating, setUpdating] = useState(false);
  const [visiblePasswordIds, setVisiblePasswordIds] = useState<Set<string>>(() => new Set());
  const [showAllPasswords, setShowAllPasswords] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [passwordModalInst, setPasswordModalInst] = useState<Institution | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => { setMounted(true); }, []);
  useUrlSearchSync(setSearch);

  const { data: institutions = [], isFetching, error: institutionsError } = useInstitutions();
  const { data: institutionPasswords = {} } = useQuery({
    queryKey: ["institution-passwords"],
    queryFn: async () => {
      const res = await getInstitutionPasswordsServer();
      if (!res.success) return {};
      return res.passwords || {};
    },
    staleTime: 60 * 1000,
  });
  const queryClient = useQueryClient();
  const updateInstitutionMutation = useUpdateInstitution();
  const deleteInstitutionMutation = useDeleteInstitution();
  // Live student counts per institution, scoped to the session being viewed
  // (a new empty session shows 0 everywhere). The stored lifetime counter
  // is only used while the counts query is still loading.
  const { data: currentSession } = useCurrentSession();
  const { data: examCenters = [] } = useExamCenters(currentSession?.id);
  const examCenterMap = useMemo(
    () => new Map(examCenters.map((c) => [c.id, c])),
    [examCenters]
  );
  const { data: studentCounts, isSuccess: countsLoaded } = useInstitutionStudentCounts(currentSession?.id);
  const liveStudentCount = (i: Institution) =>
    countsLoaded ? (studentCounts?.[i.id] ?? 0) : i.totalStudents;
  // Institution names follow the active language (English UI → name_en) in
  // the table, the search box and the exported PDF.
  const instName = useInstitutionName();
  const filtered = useMemo(() => institutions.filter(i => {
    const q = search.toLowerCase();
    const matchesSearch = i.name.toLowerCase().includes(q) || (i.nameEn || "").toLowerCase().includes(q) || i.code.toLowerCase().includes(q);
    const matchesStatus = !statusFilter || i.status === statusFilter;
    return matchesSearch && matchesStatus;
  }), [institutions, search, statusFilter]);

  const selection = useTableSelection(filtered);

  const pdfColumns: PdfColumn[] = useMemo(() => [
    { header: isBn ? 'প্রতিষ্ঠান' : 'Institution', key: 'name' },
    { header: isBn ? 'কোড' : 'Code', key: 'code' },
    { header: isBn ? 'যোগাযোগ' : 'Email', key: 'email' },
    { header: isBn ? 'ফোন' : 'Phone', key: 'phone' },
    { header: isBn ? 'শিক্ষার্থী' : 'Students', key: 'totalStudents' },
    { header: isBn ? 'স্ট্যাটাস' : 'Status', key: 'status' },
  ], [isBn]);

  const pdfData = useMemo(() => filtered
    .filter((i) => selection.isSelected(i.id))
    .map((i) => ({
      name: instName(i.name, i.id),
      code: i.code,
      email: i.email,
      phone: i.phone,
      totalStudents: liveStudentCount(i),
      status: i.status,
    })), [filtered, selection, studentCounts, countsLoaded, instName]);

  const activeCount = useMemo(() => institutions.filter(i => i.status === 'ACTIVE').length, [institutions]);
  const pendingCount = useMemo(() => institutions.filter(i => i.status === 'PENDING').length, [institutions]);
  const suspendedCount = useMemo(() => institutions.filter(i => i.status === 'SUSPENDED').length, [institutions]);

  useEffect(() => {
    if (institutionsError) {
      toast(
        "error",
        `${isBn ? "প্রতিষ্ঠান লোড করতে ব্যর্থ" : "Failed to load institutions"}: ${
          institutionsError instanceof Error ? institutionsError.message : String(institutionsError)
        }`,
      );
    }
  }, [institutionsError, isBn, toast]);

  if (!mounted) return <InstitutionsSkeleton isDark={isDark} />;

  const statusCounts = {
    all: institutions.length,
    ACTIVE: activeCount,
    PENDING: pendingCount,
    SUSPENDED: suspendedCount,
  };

  const handleStartEdit = (inst: Institution) => {
    setEditingInst(inst);
    setEditForm({
      name: inst.name || "",
      nameEn: inst.nameEn || "",
      code: inst.code || "",
      email: inst.email || "",
      phone: inst.phone || "",
      address: inst.address || "",
      city: inst.city || "",
      district: inst.district || "",
      contactPerson: inst.contactPerson || "",
      contactPersonPhone: inst.contactPersonPhone || "",
      examCenterId: inst.examCenterId || "",
    });
    setOpenDropdown(null);
  };

  const handleSaveEdit = async () => {
    if (!editingInst) return;
    if (!editForm.name.trim()) {
      toast("error", isBn ? "প্রতিষ্ঠানের নাম আবশ্যক" : "Institution name is required");
      return;
    }
    setUpdating(true);
    try {
      const nextEmail = editForm.email.trim();
      const prevEmail = (editingInst.email || "").trim();
      if (nextEmail && nextEmail.toLowerCase() !== prevEmail.toLowerCase()) {
        const credRes = await updateInstitutionCredentialsServer({
          institutionId: editingInst.id,
          email: nextEmail,
        });
        if (!credRes.success) {
          toast("error", credRes.error || (isBn ? "লগইন ইমেইল আপডেট ব্যর্থ হয়েছে" : "Failed to update login email"));
          return;
        }
      }
      await updateInstitutionMutation.mutateAsync({
        id: editingInst.id,
        data: {
          name: editForm.name.trim().toUpperCase(),
          nameEn: editForm.nameEn.trim().toUpperCase(),
          code: editForm.code.trim(),
          email: nextEmail,
          phone: editForm.phone.trim(),
          address: editForm.address.trim(),
          city: editForm.city.trim(),
          district: editForm.district.trim(),
          contactPerson: editForm.contactPerson.trim(),
          contactPersonPhone: editForm.contactPersonPhone.trim(),
          examCenterId: editForm.examCenterId || null,
        },
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["institution-passwords"] }),
        queryClient.invalidateQueries({ queryKey: ["institution-password", editingInst.id] }),
      ]);
      toast("success", isBn ? "প্রতিষ্ঠানের নাম ও তথ্য সফলভাবে আপডেট হয়েছে" : "Institution name and details updated successfully");
      setEditingInst(null);
      setRefreshKey(k => k + 1);
    } catch (err) {
      toast("error", err instanceof Error ? err.message : (isBn ? "আপডেট ব্যর্থ হয়েছে" : "Update failed"));
    } finally {
      setUpdating(false);
    }
  };

  const handleStatusChange = async (id: string, newStatus: string) => {
    await updateInstitutionMutation.mutateAsync({ id, data: { status: newStatus as Institution['status'] } });
    setRefreshKey(k => k + 1);
  };

  const handleDelete = async (id: string) => {
    const inst = institutions.find(i => i.id === id);
    const name = inst ? instName(inst.name, inst.id) : '';
    const confirmed = confirm(isBn
      ? `"${name}" মুছে ফেলবেন?\n\nএর সব শিক্ষার্থী, নিবন্ধন, পেমেন্ট, ফলাফল, সার্টিফিকেট, ছবি ও লগইন অ্যাকাউন্ট সব সেশন থেকে স্থায়ীভাবে মুছে যাবে। এটি ফেরানো যাবে না।`
      : `Delete "${name}"?\n\nALL of its students, registrations, payments, results, certificates, images and login accounts will be permanently removed from every session. This cannot be undone.`);
    if (!confirmed) return;
    try {
      const result = await deleteInstitutionMutation.mutateAsync(id);
      setRefreshKey(k => k + 1);
      toast("success", isBn
        ? 'প্রতিষ্ঠান ও সম্পূর্ণ ডেটা (শিক্ষার্থী, পেমেন্ট, ফলাফল, ছবি, অ্যাকাউন্ট) স্থায়ীভাবে মুছে ফেলা হয়েছে'
        : 'Institution and all its data (students, payments, results, images, accounts) deleted permanently');
      if (result.warnings?.length) {
        toast("warning", isBn
          ? `কিছু আনুষ্ঠানিকতা সম্পন্ন হয়নি: ${result.warnings.join('; ')}`
          : `Some cleanup items failed: ${result.warnings.join('; ')}`);
      }
    } catch (err) {
      toast("error", `${isBn ? 'প্রতিষ্ঠান মোছা যায়নি' : 'Could not delete institution'}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const resetForm = () => setForm({
    name: "", code: "", slug: "", email: "", password: "", phone: "", address: "", city: "", district: "", contactPerson: "", contactPersonPhone: "", status: "PENDING",
  });

  /**
   * Creates the institution AND its login account in one step. The account is
   * email-confirmed server-side, so the email + password entered here work
   * immediately — no verification email/code is ever sent.
   */
  const handleCreate = async () => {
    if (creating) return; // guard against double-submit
    if (!form.name || !form.code) {
      toast("error", isBn
        ? "প্রতিষ্ঠানের নাম ও কোড দিন"
        : "Institution name and code are required");
      return;
    }
    if (!form.email.includes("@")) {
      toast("error", isBn
        ? "সঠিক ইমেইল দিন — এটিই প্রতিষ্ঠানের লগইন ইমেইল হবে"
        : "Enter a valid email — it becomes the institution's login email");
      return;
    }
    if (form.password.length < 8) {
      toast("error", isBn
        ? "পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে"
        : "Password must be at least 8 characters");
      return;
    }
    setCreating(true);
    try {
      const result = await createInstitutionWithAccountServer({
        name: form.name.trim().toUpperCase(), code: form.code, slug: form.slug, email: form.email, password: form.password,
        phone: form.phone, address: form.address, city: form.city, district: form.district,
        contactPerson: form.contactPerson, contactPersonPhone: form.contactPersonPhone, status: form.status,
      });
      if (!result.success) {
        toast("error", `${isBn ? "প্রতিষ্ঠান তৈরি করা যায়নি" : "Could not create institution"}: ${result.error || ""}`);
        return;
      }
      resetForm();
      setShowCreateModal(false);
      setRefreshKey(k => k + 1);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["institutions"] }),
        queryClient.invalidateQueries({ queryKey: ["institution-passwords"] }),
      ]);
      toast("success", isBn
        ? "প্রতিষ্ঠান তৈরি হয়েছে — এই ইমেইল ও পাসওয়ার্ড দিয়ে সরাসরি লগইন করা যাবে (কোনো ইমেইল যাচাই নেই)"
        : "Institution created — log in with its email & password (no email verification)");
    } catch (err) {
      toast("error", `${isBn ? "প্রতিষ্ঠান তৈরি করা যায়নি" : "Could not create institution"}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCreating(false);
    }
  };

  const togglePasswordVisibility = (id: string) => {
    setVisiblePasswordIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyPassword = async (id: string, pw: string) => {
    try {
      await navigator.clipboard.writeText(pw);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      toast("error", isBn ? "কপি করা যায়নি" : "Could not copy password");
    }
  };

  const handleOpenPasswordModal = (inst: Institution) => {
    setPasswordModalInst(inst);
    setEmailInput(inst.email || "");
    setPasswordInput("");
    setShowPasswordInput(true);
    setOpenDropdown(null);
  };

  const handleSavePassword = async () => {
    if (!passwordModalInst) return;
    const trimmedEmail = emailInput.trim();
    const emailChanged = trimmedEmail.toLowerCase() !== (passwordModalInst.email || "").trim().toLowerCase();
    const hasNewPassword = passwordInput.length > 0;

    if (!trimmedEmail.includes("@")) {
      toast("error", isBn ? "সঠিক ইমেইল দিন" : "Enter a valid email");
      return;
    }
    if (hasNewPassword && passwordInput.length < 8) {
      toast("error", isBn ? "পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে" : "Password must be at least 8 characters");
      return;
    }
    if (!emailChanged && !hasNewPassword) {
      toast("error", isBn ? "ইমেইল অথবা নতুন পাসওয়ার্ড পরিবর্তন করুন" : "Change the email or enter a new password");
      return;
    }

    setSavingPassword(true);
    try {
      const res = await updateInstitutionCredentialsServer({
        institutionId: passwordModalInst.id,
        ...(emailChanged ? { email: trimmedEmail } : {}),
        ...(hasNewPassword ? { password: passwordInput } : {}),
      });
      if (!res.success) {
        toast("error", res.error || (isBn ? "সংরক্ষণ ব্যর্থ হয়েছে" : "Could not update credentials"));
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["institutions"] }),
        queryClient.invalidateQueries({ queryKey: ["institution-passwords"] }),
        queryClient.invalidateQueries({ queryKey: ["institution-password", passwordModalInst.id] }),
      ]);
      toast("success", isBn ? "প্রতিষ্ঠানের ইমেইল ও পাসওয়ার্ড আপডেট হয়েছে" : "Institution credentials updated");
      setPasswordModalInst(null);
      setEmailInput("");
      setPasswordInput("");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : (isBn ? "সংরক্ষণ ব্যর্থ হয়েছে" : "Could not update credentials"));
    } finally {
      setSavingPassword(false);
    }
  };

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="flex items-start justify-between mb-8">
          <div>
            <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
              {isBn ? 'প্রতিষ্ঠান' : 'Institutions'}
            </h1>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
              {isBn ? 'নিবন্ধিত প্রতিষ্ঠান পরিচালনা করুন' : 'Manage registered institutions'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              href="/super-admin/reports#institution-class-wise"
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-[11px] font-medium border transition-colors ${isDark ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"}`}
            >
              <BarChart3 className="h-3.5 w-3.5" /> {isBn ? 'শ্রেণীভিত্তিক রিপোর্ট' : 'Class-wise Report'}
            </Link>
            <button
              onClick={() => { resetForm(); setShowCreateModal(true); }}
              className={`flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium transition-colors shrink-0 ${"bg-brand-accent text-brand-accent-fg hover:opacity-90"}`}
            >
              <Plus className="h-3.5 w-3.5" /> {isBn ? 'প্রতিষ্ঠান যোগ করুন' : 'Add Institution'}
            </button>
          </div>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[
            { label: isBn ? 'মোট প্রতিষ্ঠান' : 'Total', value: statusCounts.all },
            { label: isBn ? 'সক্রিয়' : 'Active', value: statusCounts.ACTIVE },
            { label: isBn ? 'বিচারাধীন' : 'Pending', value: statusCounts.PENDING },
            { label: isBn ? 'স্থগিত' : 'Suspended', value: statusCounts.SUSPENDED },
          ].map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <Building2 className={`h-5 w-5 ${iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>{s.value}</p>
                <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className={`${card} p-4 mb-6`}>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-500" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "নাম বা কোড দিয়ে অনুসন্ধান..." : "Search by name or code..."}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`pl-10 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
              />
            </div>
            <Select
              options={[
                { label: isBn ? 'সব স্ট্যাটাস' : 'All Status', value: '' },
                { label: isBn ? 'সক্রিয়' : 'Active', value: 'ACTIVE' },
                { label: isBn ? 'বিচারাধীন' : 'Pending', value: 'PENDING' },
                { label: isBn ? 'স্থগিত' : 'Suspended', value: 'SUSPENDED' },
              ]}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`w-full sm:w-40 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
            />
          </div>
        </div>

        {/* Table */}
        <div className={`${card}`}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center gap-2">
              <Building2 className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                {isBn ? 'প্রতিষ্ঠান তালিকা' : 'Institutions'}
              </h3>
              <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>({filtered.length})</span>
            </div>
          </div>
          {filtered.length === 0 ? (
            institutionsError ? (
              <div className="flex flex-col items-center justify-center py-16">
                <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? 'bg-red-950/40' : 'bg-red-50'}`}>
                  <Building2 className={`h-7 w-7 ${isDark ? 'text-red-300' : 'text-red-500'}`} />
                </div>
                <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {isBn ? "প্রতিষ্ঠান লোড করতে ব্যর্থ" : "Failed to load institutions"}
                </p>
                <p className={`text-xs mt-1 ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                  {institutionsError instanceof Error ? institutionsError.message : String(institutionsError)}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-16">
                <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'}`}>
                  <Building2 className={`h-7 w-7 ${iconColor}`} />
                </div>
                <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'কোনো প্রতিষ্ঠান পাওয়া যায়নি' : 'No institutions found'}</p>
              </div>
            )
          ) : (
            <Table>
              <TableHeader>
                <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                  <TableHead className="w-10">
                    <TableCheckbox checked={selection.allSelected} indeterminate={selection.someSelected} onChange={selection.toggleAll} />
                  </TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'প্রতিষ্ঠান' : 'Institution'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'কোড' : 'Code'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden md:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'যোগাযোগ' : 'Contact'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    <div className="flex items-center gap-1.5">
                      <span>{isBn ? 'পাসওয়ার্ড' : 'Password'}</span>
                      <button
                        type="button"
                        onClick={() => setShowAllPasswords((v) => !v)}
                        title={showAllPasswords ? (isBn ? 'সব লুকান' : 'Hide all') : (isBn ? 'সব দেখান' : 'Show all')}
                        className={`p-0.5 rounded transition-colors ${isDark ? 'hover:bg-white/[0.08] text-zinc-400 hover:text-white' : 'hover:bg-zinc-200 text-zinc-500 hover:text-zinc-800'}`}
                      >
                        {showAllPasswords ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                      </button>
                    </div>
                  </TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'শিক্ষার্থী' : 'Students'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden lg:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Center'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden lg:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'নম্বর প্রবেশ' : 'Mark Entry'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'স্ট্যাটাস' : 'Status'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'কার্যকলাপ' : 'Action'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((inst, idx) => (
                  <TableRow key={inst.id} className={`${isDark ? 'border-white/[0.04] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50/50'} ${selection.isSelected(inst.id) ? ('bg-brand-accent-soft') : ''}`}>
                    <TableCell className="w-10">
                      <TableCheckbox checked={selection.isSelected(inst.id)} onChange={() => selection.toggle(inst.id)} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        {inst.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={inst.logo}
                            alt={instName(inst.name, inst.id)}
                            className={`h-8 w-8 shrink-0 rounded-md object-contain bg-white/90 p-0.5 ring-1 ${isDark ? 'ring-white/15' : 'ring-black/10'}`}
                          />
                        ) : (
                          <div className={`h-8 w-8 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                            {instName(inst.name, inst.id).charAt(0)}
                          </div>
                        )}
                        <div>
                          <p className={`text-sm font-medium ${isDark ? 'text-zinc-100' : 'text-zinc-800'}`}>{instName(inst.name, inst.id)}</p>
                          <p className={`text-[10px] ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{inst.address}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className={`text-[11px] font-mono ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{inst.code}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="space-y-1">
                        <p className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'} flex items-center gap-1.5`}>
                          <Mail className="h-3 w-3" /> {inst.email}
                        </p>
                        <p className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'} flex items-center gap-1.5`}>
                          <Phone className="h-3 w-3" /> {inst.phone}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const pw = institutionPasswords[inst.id];
                        const isVisible = showAllPasswords || visiblePasswordIds.has(inst.id);
                        if (!pw) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleOpenPasswordModal(inst)}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium transition-colors ${isDark ? 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-white' : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200 hover:text-zinc-800'}`}
                              title={isBn ? 'পাসওয়ার্ড সেট করুন' : 'Set login password'}
                            >
                              <KeyRound className="h-3 w-3" />
                              {isBn ? 'সেট করুন' : 'Set'}
                            </button>
                          );
                        }
                        return (
                          <div className="flex items-center gap-1">
                            <span className={`font-mono text-[11px] select-all ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                              {isVisible ? pw : '••••••••'}
                            </span>
                            <button
                              type="button"
                              onClick={() => togglePasswordVisibility(inst.id)}
                              className={`p-1 rounded transition-colors ${isDark ? 'text-zinc-400 hover:text-white hover:bg-white/[0.08]' : 'text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100'}`}
                              title={isVisible ? (isBn ? 'লুকান' : 'Hide') : (isBn ? 'দেখুন' : 'Show')}
                            >
                              {isVisible ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyPassword(inst.id, pw)}
                              className={`p-1 rounded transition-colors ${isDark ? 'text-zinc-400 hover:text-white hover:bg-white/[0.08]' : 'text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100'}`}
                              title={isBn ? 'কপি করুন' : 'Copy'}
                            >
                              {copiedId === inst.id ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                            </button>
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
                      <span className="flex items-center gap-1.5">
                        <Users className="h-3.5 w-3.5" /> {liveStudentCount(inst)}
                      </span>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(inst)}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors max-w-[180px] ${
                          inst.examCenterId && examCenterMap.get(inst.examCenterId)
                            ? isDark
                              ? 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.1]'
                              : 'bg-zinc-100 text-zinc-800 hover:bg-zinc-200/70'
                            : isDark
                              ? 'bg-white/[0.03] text-zinc-500 hover:bg-white/[0.07]'
                              : 'bg-zinc-50 text-zinc-400 hover:bg-zinc-100'
                        }`}
                        title={
                          inst.examCenterId && examCenterMap.get(inst.examCenterId)
                            ? formatExamCenterLabel(examCenterMap.get(inst.examCenterId))
                            : (isBn ? 'কেন্দ্র নির্ধারণ করুন' : 'Assign exam center')
                        }
                      >
                        <School className="h-3 w-3 shrink-0" />
                        <span className="truncate">
                          {inst.examCenterId && examCenterMap.get(inst.examCenterId)
                            ? examCenterMap.get(inst.examCenterId)!.name
                            : (isBn ? 'নির্ধারিত নয়' : 'Not set')}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <Link
                        href={`/super-admin/institutions/${inst.id}`}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          inst.allowMarkEntry
                            ? isDark
                              ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                              : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : isDark
                              ? 'bg-white/[0.04] text-zinc-500 hover:bg-white/[0.08]'
                              : 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200/70'
                        }`}
                      >
                        {inst.allowMarkEntry ? (
                          <>
                            <Unlock className="h-3 w-3 shrink-0" />
                            <span>{formatRollRangeLabel(inst.markEntryRollFrom, inst.markEntryRollTo, isBn)}</span>
                          </>
                        ) : (
                          <>
                            <Lock className="h-3 w-3 shrink-0" />
                            <span>{isBn ? 'বন্ধ' : 'Restricted'}</span>
                          </>
                        )}
                      </Link>
                    </TableCell>
                    <TableCell><Badge status={inst.status} /></TableCell>
                    <TableCell>
                      <TableActionMenu
                        id={inst.id}
                        openId={openDropdown}
                        onToggle={setOpenDropdown}
                        isDark={isDark}
                        placement={idx >= filtered.length - 2 && filtered.length > 2 ? "top" : "auto"}
                      >
                        {inst.status === 'PENDING' && (
                          <>
                            <TableActionItem onClick={() => { handleStatusChange(inst.id, 'ACTIVE'); setOpenDropdown(null); }} isDark={isDark} variant="success">
                              <Check className="h-3.5 w-3.5" /> {isBn ? 'অনুমোদন' : 'Approve'}
                            </TableActionItem>
                            <TableActionItem onClick={() => { handleStatusChange(inst.id, 'REJECTED'); setOpenDropdown(null); }} isDark={isDark} variant="danger">
                              <X className="h-3.5 w-3.5" /> {isBn ? 'বাতিল' : 'Reject'}
                            </TableActionItem>
                          </>
                        )}
                        {inst.status === 'ACTIVE' && (
                          <TableActionItem onClick={() => { handleStatusChange(inst.id, 'SUSPENDED'); setOpenDropdown(null); }} isDark={isDark} variant="warning">
                            <Ban className="h-3.5 w-3.5" /> {isBn ? 'স্থগিত' : 'Suspend'}
                          </TableActionItem>
                        )}
                        {inst.status === 'SUSPENDED' && (
                          <TableActionItem onClick={() => { handleStatusChange(inst.id, 'ACTIVE'); setOpenDropdown(null); }} isDark={isDark} variant="success">
                            <Check className="h-3.5 w-3.5" /> {isBn ? 'পুনরুদ্ধার' : 'Reactivate'}
                          </TableActionItem>
                        )}
                        <TableActionDivider isDark={isDark} />
                        <TableActionItem onClick={() => handleStartEdit(inst)} isDark={isDark}>
                          <Edit className="h-3.5 w-3.5" /> {isBn ? 'নাম / তথ্য পরিবর্তন' : 'Edit Name / Details'}
                        </TableActionItem>
                        <TableActionItem onClick={() => handleOpenPasswordModal(inst)} isDark={isDark}>
                          <KeyRound className="h-3.5 w-3.5" /> {isBn ? 'ইমেইল ও পাসওয়ার্ড পরিবর্তন' : 'Change Email & Password'}
                        </TableActionItem>
                        <Link href={`/super-admin/institutions/${inst.id}`} onClick={() => setOpenDropdown(null)}>
                          <TableActionItem onClick={() => {}} isDark={isDark}>
                            <Eye className="h-3.5 w-3.5" /> {isBn ? 'দেখুন' : 'View'}
                          </TableActionItem>
                        </Link>
                        <TableActionItem onClick={() => { handleDelete(inst.id); setOpenDropdown(null); }} isDark={isDark} variant="danger">
                          <Trash2 className="h-3.5 w-3.5" /> {isBn ? 'মুছুন' : 'Delete'}
                        </TableActionItem>
                      </TableActionMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Floating PDF Button */}
        {selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? 'bg-[#1a1a1c] border border-white/[0.1]' : 'bg-white border border-zinc-200'}`}>
              <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                {selection.selectedCount} {isBn ? 'টি নির্বাচিত' : 'selected'}
              </span>
              <button
                onClick={() => setShowPdfModal(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors"
              >
                <FileDown className="h-3.5 w-3.5" /> {isBn ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}
              </button>
            </div>
          </div>
        )}

        {/* PDF Export Modal */}
        <PdfExportModal
          open={showPdfModal}
          onClose={() => setShowPdfModal(false)}
          title={isBn ? 'প্রতিষ্ঠান তালিকা' : 'Institution List'}
          columns={pdfColumns}
          data={pdfData}
        />

        {/* Create Modal */}
        <Modal open={showCreateModal} onClose={() => setShowCreateModal(false)} title={isBn ? 'নতুন প্রতিষ্ঠান যোগ করুন' : 'Add New Institution'} maxWidth="max-w-xl">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'প্রতিষ্ঠানের নাম' : 'Institution Name'} *</label>
              <Input value={form.name} onChange={(e) => {
                const name = e.target.value.toUpperCase();
                const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
                setForm({ ...form, name, slug });
              }} placeholder={isBn ? 'নাম লিখুন' : 'Enter name'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'কোড' : 'Code'} *</label>
              <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder={isBn ? 'কোড লিখুন' : 'Enter code'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'স্লাগ' : 'Slug'}</label>
              <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder={isBn ? 'স্লাগ' : 'auto-generated'} className="opacity-70" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'স্ট্যাটাস' : 'Status'}</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Institution["status"] })} className={`w-full h-9 rounded-md border px-3 text-[11px] transition-colors ${isDark ? "bg-white/[0.04] border-white/[0.06] text-zinc-300" : "bg-zinc-50 border-zinc-200 text-zinc-700"}`}>
                <option value="PENDING" className="bg-white text-gray-900 dark:bg-[#0D0D0D] dark:text-white">{isBn ? 'বিচারাধীন' : 'Pending'}</option>
                <option value="ACTIVE" className="bg-white text-gray-900 dark:bg-[#0D0D0D] dark:text-white">{isBn ? 'সক্রিয়' : 'Active'}</option>
                <option value="SUSPENDED" className="bg-white text-gray-900 dark:bg-[#0D0D0D] dark:text-white">{isBn ? 'স্থগিত' : 'Suspended'}</option>
              </select>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'ইমেইল' : 'Email'} *</label>
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder={isBn ? 'ইমেইল' : 'email@example.com'} autoComplete="off" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'পাসওয়ার্ড' : 'Password'} *</label>
              <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder={isBn ? 'কমপক্ষে ৮ অক্ষর' : 'Min 8 characters'} autoComplete="new-password" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'ফোন' : 'Phone'}</label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder={isBn ? 'ফোন নম্বর' : 'Phone number'} />
            </div>
            <div className="col-span-2">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'ঠিকানা' : 'Address'}</label>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder={isBn ? 'ঠিকানা' : 'Address'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'শহর' : 'City'}</label>
              <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder={isBn ? 'শহর' : 'City'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'জেলা' : 'District'}</label>
              <Input value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} placeholder={isBn ? 'জেলা' : 'District'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'যোগাযোগ ব্যক্তি' : 'Contact Person'}</label>
              <Input value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} placeholder={isBn ? 'ব্যক্তির নাম' : 'Person name'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'যোগাযোগ ফোন' : 'Contact Phone'}</label>
              <Input value={form.contactPersonPhone} onChange={(e) => setForm({ ...form, contactPersonPhone: e.target.value })} placeholder={isBn ? 'ব্যক্তির ফোন' : 'Person phone'} />
            </div>
          </div>
          <p className={`mt-3 text-[10px] leading-relaxed ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
            {isBn
              ? 'এই ইমেইল ও পাসওয়ার্ডই প্রতিষ্ঠানের লগইন হিসেবে কাজ করবে — কোনো ইমেইল যাচাই ছাড়াই সাথে সাথে লগইন করা যাবে।'
              : 'This email and password become the institution’s login — created without email verification, ready to sign in immediately.'}
          </p>
          <ModalFooter>
            <button onClick={() => setShowCreateModal(false)} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? 'bg-white/[0.08] text-zinc-300 hover:text-white' : 'bg-zinc-100 text-zinc-700 hover:text-zinc-900'}`}>{isBn ? 'বাতিল' : 'Cancel'}</button>
            <button onClick={handleCreate} disabled={creating} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${'bg-brand-accent text-brand-accent-fg hover:opacity-90'}`}>{creating ? (isBn ? 'তৈরি হচ্ছে...' : 'Creating...') : (isBn ? 'তৈরি করুন' : 'Create')}</button>
          </ModalFooter>
        </Modal>

        {/* Edit Institution Modal */}
        <Modal
          open={!!editingInst}
          onClose={() => setEditingInst(null)}
          title={isBn ? 'প্রতিষ্ঠানের নাম ও তথ্য পরিবর্তন' : 'Edit Institution Name & Details'}
          maxWidth="max-w-xl"
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs font-semibold mb-1 ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                {isBn ? 'প্রতিষ্ঠানের নাম (বাংলা / প্রধান)' : 'Institution Name (Bangla / Primary)'} *
              </label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value.toUpperCase() })}
                placeholder={isBn ? 'প্রতিষ্ঠানের নাম লিখুন' : 'Enter institution name'}
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
                {isBn ? 'প্রতিষ্ঠানের নাম (ইংরেজি)' : 'Institution Name (English)'}
              </label>
              <Input
                value={editForm.nameEn}
                onChange={(e) => setEditForm({ ...editForm, nameEn: e.target.value.toUpperCase() })}
                placeholder={isBn ? 'ইংরেজি নাম (ঐচ্ছিক)' : 'English name (optional)'}
              />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'কোড' : 'Code'}</label>
              <Input value={editForm.code} onChange={(e) => setEditForm({ ...editForm, code: e.target.value })} placeholder={isBn ? 'কোড' : 'Code'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'ইমেইল' : 'Email'}</label>
              <Input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} placeholder={isBn ? 'ইমেইল' : 'email@example.com'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'ফোন' : 'Phone'}</label>
              <Input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} placeholder={isBn ? 'ফোন নম্বর' : 'Phone'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'যোগাযোগ ব্যক্তি' : 'Contact Person'}</label>
              <Input value={editForm.contactPerson} onChange={(e) => setEditForm({ ...editForm, contactPerson: e.target.value })} placeholder={isBn ? 'ব্যক্তির নাম' : 'Contact person'} />
            </div>
            <div className="col-span-2">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'ঠিকানা' : 'Address'}</label>
              <Input value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} placeholder={isBn ? 'ঠিকানা' : 'Address'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'শহর' : 'City'}</label>
              <Input value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} placeholder={isBn ? 'শহর' : 'City'} />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'জেলা' : 'District'}</label>
              <Input value={editForm.district} onChange={(e) => setEditForm({ ...editForm, district: e.target.value })} placeholder={isBn ? 'জেলা' : 'District'} />
            </div>
            <div className="col-span-2">
              <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Center'}</label>
              <Select
                value={editForm.examCenterId}
                onChange={(e) => setEditForm({ ...editForm, examCenterId: e.target.value })}
                options={[
                  { label: isBn ? 'কেন্দ্র নির্ধারিত নয়' : 'Not assigned (auto / fallback)', value: '' },
                  ...examCenters.map((c) => ({
                    label: formatExamCenterLabel(c),
                    value: c.id,
                  })),
                ]}
                className={isDark ? 'bg-white/[0.04] border-white/[0.08] text-white' : 'bg-zinc-50 border-zinc-200 text-zinc-900'}
              />
            </div>
          </div>
          <ModalFooter>
            <button
              onClick={() => setEditingInst(null)}
              className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? 'bg-white/[0.08] text-zinc-300 hover:text-white' : 'bg-zinc-100 text-zinc-700 hover:text-zinc-900'}`}
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              onClick={handleSaveEdit}
              disabled={updating}
              className="px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {updating ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : (isBn ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes')}
            </button>
          </ModalFooter>
        </Modal>

        {/* Update Institution Login Email & Password Modal */}
        <Modal
          open={!!passwordModalInst}
          onClose={() => setPasswordModalInst(null)}
          title={isBn ? 'প্রতিষ্ঠানের লগইন ইমেইল ও পাসওয়ার্ড' : 'Institution Login Email & Password'}
          maxWidth="max-w-md"
        >
          {passwordModalInst && (
            <div className="space-y-3">
              <div className={`rounded-md p-3 text-xs ${isDark ? 'bg-white/[0.04] text-zinc-300' : 'bg-zinc-50 text-zinc-700'}`}>
                <p className="font-semibold">{instName(passwordModalInst.name, passwordModalInst.id)}</p>
                {institutionPasswords[passwordModalInst.id] && (
                  <p className={`text-[11px] mt-0.5 font-mono ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                    {isBn ? 'বর্তমান পাসওয়ার্ড:' : 'Current password:'} {institutionPasswords[passwordModalInst.id]}
                  </p>
                )}
              </div>
              <div>
                <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
                  {isBn ? 'লগইন ইমেইল' : 'Login Email'}
                </label>
                <Input
                  type="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="institution@example.com"
                />
              </div>
              <div>
                <label className={`block text-xs mb-1 ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
                  {isBn ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'New Password (min 8 characters)'}
                </label>
                <div className="relative">
                  <Input
                    type={showPasswordInput ? 'text' : 'password'}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={
                      institutionPasswords[passwordModalInst.id]
                        ? (isBn ? 'অপরিবর্তিত রাখতে ফাঁকা রাখুন' : 'Leave blank to keep current password')
                        : (isBn ? 'নতুন পাসওয়ার্ড লিখুন' : 'Enter new password')
                    }
                    className="pr-9 font-mono"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswordInput((v) => !v)}
                    className={`absolute right-2.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-zinc-400 hover:text-white' : 'text-zinc-500 hover:text-zinc-800'}`}
                  >
                    {showPasswordInput ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          )}
          <ModalFooter>
            <button
              onClick={() => setPasswordModalInst(null)}
              className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? 'bg-white/[0.08] text-zinc-300 hover:text-white' : 'bg-zinc-100 text-zinc-700 hover:text-zinc-900'}`}
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              onClick={handleSavePassword}
              disabled={
                savingPassword ||
                !emailInput.trim().includes("@") ||
                (passwordInput.length > 0 && passwordInput.length < 8)
              }
              className="px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {savingPassword ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : (isBn ? 'সংরক্ষণ করুন' : 'Save Changes')}
            </button>
          </ModalFooter>
        </Modal>
      </div>
    </div>
  );
}

function InstitutionsSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-zinc-200 border border-zinc-300 shadow-sm";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[...Array(4)].map((_, i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-12 mb-6`} />
        <div className={`${card} rounded-md h-64`} />
      </div>
    </div>
  );
}
