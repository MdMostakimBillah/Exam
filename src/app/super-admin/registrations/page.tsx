"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { Pagination } from "@/components/ui/pagination";
import { useTableSelection } from "@/hooks/use-table-selection";
import { useUrlSearchSync } from "@/hooks/use-url-search";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { useRegistrations, useUpdateRegistration, useDeleteRegistration } from "@/lib/storage/registrations";
import { useStudentPhotos, useUpdateStudent } from "@/lib/storage/students";
import { useInstitutionName } from "@/lib/storage/institutions";
import { useClasses } from "@/lib/storage/classes";
import { resolveClassName } from "@/lib/bulk/bulk-student-import";
import { useToast } from "@/components/ui/toast";
import { LoadingBar } from "@/components/ui/loading-bar";
import { ClipboardList, UserPlus, Search, Download, FileDown, Edit, Trash2, CheckCircle } from "lucide-react";
import { TableActionMenu, TableActionItem } from "@/components/ui/table-action-menu";
import { formatDate } from "@/lib/storage/storage";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { Registration } from "@/lib/types";
import { cn } from "@/lib/utils/helpers";

export default function RegistrationsPage() {
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  // Institution names: Bangla column values render as name_en in English.
  const instName = useInstitutionName();
  const [mounted, setMounted] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [instFilter, setInstFilter] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [editingReg, setEditingReg] = useState<Registration | null>(null);
  const [editForm, setEditForm] = useState({ status: "", className: "" });
  const [deletingReg, setDeletingReg] = useState<Registration | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [pageSize, setPageSize] = useState<number>(30);
  const [currentPage, setCurrentPage] = useState<number>(1);

  useEffect(() => { setMounted(true); }, []);
  useUrlSearchSync(setSearch);

  const { toast } = useToast();
  const { data: registrations = [], isFetching } = useRegistrations();
  const { data: allClasses = [] } = useClasses();
  const updateRegistrationMutation = useUpdateRegistration();
  const updateStudentMutation = useUpdateStudent();
  const deleteRegistrationMutation = useDeleteRegistration();

  const classOptions = useMemo(() => {
    const fromClasses = allClasses.map(c => c.name);
    const fromRegs = registrations.map(r => r.className).filter(Boolean);
    const set = new Set([...fromClasses, ...fromRegs]);
    return [
      { label: isBn ? 'সব শ্রেণী' : 'All Classes', value: '' },
      ...Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(c => ({ label: c, value: c })),
    ];
  }, [allClasses, registrations, isBn]);

  const filtered = useMemo(() => registrations.filter(r => {
    const q = search.toLowerCase();
    const matchesSearch = r.studentName.toLowerCase().includes(q) || r.registrationNumber.toLowerCase().includes(q) ||
      instName(r.institutionName, r.institutionId).toLowerCase().includes(q) || (r.className || '').toLowerCase().includes(q);
    const matchesStatus = !statusFilter || r.status === statusFilter;
    const matchesInstitution = !instFilter || r.institutionId === instFilter;
    const matchesClass = !classFilter || r.className === classFilter;
    return matchesSearch && matchesStatus && matchesInstitution && matchesClass;
  }), [registrations, search, statusFilter, instFilter, classFilter, instName]);

  // Unique institutions present in the current registrations
  const institutionOptions = useMemo(() => {
    const seen = new Map<string, string>();
    registrations.forEach(r => { if (r.institutionId && !seen.has(r.institutionId)) seen.set(r.institutionId, instName(r.institutionName, r.institutionId)); });
    return [
      { label: isBn ? 'সব প্রতিষ্ঠান' : 'All Institutions', value: '' },
      ...Array.from(seen.entries())
        .map(([value, label]) => ({ label, value }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [registrations, isBn, instName]);

  const selection = useTableSelection(filtered);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, instFilter, classFilter, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedRegistrations = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const pageStudentIds = useMemo(() => {
    return paginatedRegistrations.map(r => r.studentId).filter(Boolean);
  }, [paginatedRegistrations]);

  const targetRegs = useMemo(() => {
    return selection.selectedCount > 0
      ? filtered.filter(r => selection.isSelected(r.id))
      : filtered;
  }, [selection, filtered]);

  const exportStudentIds = useMemo(() => {
    if (!showPdfModal) return [];
    return targetRegs.map(r => r.studentId).filter(Boolean);
  }, [showPdfModal, targetRegs]);

  const allNeededStudentIds = useMemo(() => {
    const ids = new Set<string>(pageStudentIds);
    if (editingReg?.studentId) ids.add(editingReg.studentId);
    for (const id of exportStudentIds) ids.add(id);
    return Array.from(ids);
  }, [pageStudentIds, editingReg?.studentId, exportStudentIds]);

  const { data: photoMap = {}, isFetching: isPhotosFetching } = useStudentPhotos(allNeededStudentIds);

  const pdfColumns = useMemo<PdfColumn[]>(() => [
    { header: isBn ? "ক্রমিক" : "SN", key: "sn" },
    { header: isBn ? "রেজিস্ট্রেশন নম্বর" : "Registration Number", key: "registrationNumber" },
    { header: isBn ? "শিক্ষার্থী" : "Student", key: "studentName" },
    { header: isBn ? "শ্রেণী" : "Class", key: "className" },
    { header: isBn ? "প্রতিষ্ঠান" : "Institution", key: "institutionName" },
    { header: isBn ? "পরীক্ষা" : "Exam", key: "examName" },
    { header: isBn ? "তারিখ" : "Date", key: "date" },
    { header: isBn ? "স্ট্যাটাস" : "Status", key: "status" },
  ], [isBn]);

  const pdfData = useMemo(() => targetRegs.map((r, idx) => ({
    sn: String(idx + 1),
    registrationNumber: r.registrationNumber,
    studentName: r.studentName,
    photo: photoMap[r.studentId] || r.studentPhoto || '',
    className: r.className || '-',
    institutionName: instName(r.institutionName, r.institutionId),
    examName: r.examName,
    date: formatDate(r.createdAt),
    status: r.status,
  })), [targetRegs, instName, photoMap]);

  const statusCounts = useMemo(() => ({
    all: registrations.length,
    APPROVED: registrations.filter(r => r.status === 'APPROVED').length,
    VERIFIED: registrations.filter(r => r.status === 'VERIFIED').length,
    PENDING: registrations.filter(r => r.status === 'PENDING').length,
  }), [registrations]);

  if (!mounted) return <RegistrationsSkeleton isDark={isDark} />;

  const handleEdit = (reg: Registration) => {
    const knownNames = allClasses.map(c => c.name).filter(Boolean);
    setEditingReg(reg);
    setEditForm({
      status: reg.status,
      className: resolveClassName(reg.className || "", knownNames, reg.className || ""),
    });
    setMenuOpenId(null);
  };

  const isEditPending = updateRegistrationMutation.isPending || updateStudentMutation.isPending;

  const handleSaveEdit = async () => {
    if (!editingReg) return;
    const newStatus = editForm.status;
    const isApprove = newStatus === 'APPROVED';
    const knownNames = allClasses.map(c => c.name).filter(Boolean);
    const resolvedClass = resolveClassName(editForm.className, knownNames, "");
    try {
      if (resolvedClass && editingReg.studentId) {
        await updateStudentMutation.mutateAsync({
          id: editingReg.studentId,
          data: { class: resolvedClass },
        });
      }
      await updateRegistrationMutation.mutateAsync({
        id: editingReg.id,
        data: {
          status: newStatus as any,
          paymentStatus: isApprove ? 'PAID' : 'PENDING',
          ...(resolvedClass ? { className: resolvedClass } : {}),
        },
      });
      toast("success", isBn ? "নিবন্ধন আপডেট হয়েছে" : "Registration updated");
      setEditingReg(null);
      setRefreshKey(k => k + 1);
    } catch (err: any) {
      console.error("Update registration failed:", err);
      toast("error", err?.message || (isBn ? "নিবন্ধন আপডেট ব্যর্থ হয়েছে" : "Failed to update registration"));
    }
  };

  const handleApprove = async () => {
    if (!editingReg) return;
    const knownNames = allClasses.map(c => c.name).filter(Boolean);
    const resolvedClass = resolveClassName(editForm.className, knownNames, "");
    try {
      if (resolvedClass && editingReg.studentId) {
        await updateStudentMutation.mutateAsync({
          id: editingReg.studentId,
          data: { class: resolvedClass },
        });
      }
      await updateRegistrationMutation.mutateAsync({
        id: editingReg.id,
        data: {
          status: 'APPROVED',
          paymentStatus: 'PAID',
          ...(resolvedClass ? { className: resolvedClass } : {}),
        },
      });
      toast("success", isBn ? "নিবন্ধন অনুমোদিত ও পরিশোধিত হয়েছে" : "Registration approved and marked as paid");
      setEditingReg(null);
      setRefreshKey(k => k + 1);
    } catch (err: any) {
      console.error("Approve registration failed:", err);
      toast("error", err?.message || (isBn ? "অনুমোদন ব্যর্থ হয়েছে" : "Approval failed"));
    }
  };

  const handleBulkApprove = async () => {
    const selectedIds = filtered.filter(r => selection.isSelected(r.id)).map(r => r.id);
    if (selectedIds.length === 0) return;
    let count = 0;
    for (const id of selectedIds) {
      try {
        await updateRegistrationMutation.mutateAsync({
          id,
          data: { status: 'APPROVED', paymentStatus: 'PAID' },
        });
        count++;
      } catch { /* skip failed */ }
    }
    toast("success", isBn ? `${count} টি নিবন্ধন অনুমোদিত ও পরিশোধিত হয়েছে` : `${count} registration(s) approved and marked as paid`);
    selection.toggleAll();
    setRefreshKey(k => k + 1);
  };

  const handleDelete = async () => {
    if (!deletingReg) return;
    try {
      await deleteRegistrationMutation.mutateAsync(deletingReg.id);
      toast("success", isBn ? "নিবন্ধন ও শিক্ষার্থীর তথ্য মুছে ফেলা হয়েছে" : "Registration deleted");
      setDeletingReg(null);
      setRefreshKey(k => k + 1);
    } catch (err: any) {
      console.error("Delete registration failed:", err);
      toast("error", isBn ? "নিবন্ধন মুছে ফেলা যায়নি। আবার চেষ্টা করুন।" : "Failed to delete registration. Please try again.");
    }
  };

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";
  const inputCls = isDark ? "bg-white/[0.04] border-white/[0.08] text-white placeholder:text-zinc-600" : "bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400";
  const labelCls = isDark ? "text-zinc-400" : "text-zinc-600";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
              {isBn ? 'নিবন্ধন' : 'Registrations'}
            </h1>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
              {isBn ? 'শিক্ষার্থী নিবন্ধন পরিচালনা করুন' : 'Manage student registrations'}
            </p>
          </div>
          <Link
            href="/super-admin/bulk-registration"
            className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md text-xs font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-opacity shrink-0"
          >
            <UserPlus className="h-4 w-4" />
            {isBn ? 'বাল্ক নিবন্ধন' : 'Bulk Register Students'}
          </Link>
        </div>
        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[
            { label: isBn ? 'মোট' : 'Total', value: statusCounts.all },
            { label: isBn ? 'অনুমোদিত' : 'Approved', value: statusCounts.APPROVED },
            { label: isBn ? 'যাচাইকৃত' : 'Verified', value: statusCounts.VERIFIED },
            { label: isBn ? 'বিচারাধীন' : 'Pending', value: statusCounts.PENDING },
          ].map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <ClipboardList className={`h-5 w-5 ${iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>{s.value}</p>
                <p className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className={`${card} p-4 mb-6`}>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "শিক্ষার্থী বা রেজিস্ট্রেশন নম্বর দিয়ে অনুসন্ধান..." : "Search by student or registration number..."}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`pl-10 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
              />
            </div>
            <Select
              options={[
                { label: isBn ? 'সব স্ট্যাটাস' : 'All Status', value: '' },
                { label: isBn ? 'অনুমোদিত' : 'Approved', value: 'APPROVED' },
                { label: isBn ? 'যাচাইকৃত' : 'Verified', value: 'VERIFIED' },
                { label: isBn ? 'বিচারাধীন' : 'Pending', value: 'PENDING' },
                { label: isBn ? 'বাতিল' : 'Rejected', value: 'REJECTED' },
              ]}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`w-full sm:w-40 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
            />
            <Select
              options={classOptions}
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className={`w-full sm:w-36 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
            />
            <Select
              options={institutionOptions}
              value={instFilter}
              onChange={(e) => setInstFilter(e.target.value)}
              className={`w-full sm:w-48 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
            />
            <button className={`flex items-center justify-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? "bg-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200"}`}>
              <Download className="h-3.5 w-3.5" /> {isBn ? 'এক্সপোর্ট' : 'Export'}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className={`${card}`}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardList className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {isBn ? 'নিবন্ধন তালিকা' : 'Registrations List'}
                </h3>
                <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>({filtered.length})</span>
              </div>
            </div>
          </div>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'}`}>
                <ClipboardList className={`h-7 w-7 ${iconColor}`} />
              </div>
              <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'কোনো নিবন্ধন পাওয়া যায়নি' : 'No registrations found'}</p>
              <p className={`text-xs mt-1 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{isBn ? 'অনুসন্ধান বা ফিল্টার পরিবর্তন করুন' : 'Try adjusting your search or filters'}</p>
            </div>
          ) : (
            <>
            <Table>
              <TableHeader>
                <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                  <TableHead className="w-10">
                    <TableCheckbox
                      checked={selection.allSelected}
                      indeterminate={selection.someSelected}
                      onChange={selection.toggleAll}
                    />
                  </TableHead>
                  <TableHead className={`w-12 text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ক্রমিক' : 'SN'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'শিক্ষার্থী' : 'Student'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'শ্রেণী' : 'Class'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden md:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'প্রতিষ্ঠান' : 'Institution'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden lg:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'পরীক্ষা' : 'Exam'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'তারিখ' : 'Date'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'স্থিতি' : 'Status'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedRegistrations.map((reg, idx) => {
                  const photoUrl = photoMap[reg.studentId] || reg.studentPhoto;
                  return (
                  <TableRow key={reg.id} className={`${isDark ? 'border-white/[0.04] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50/50'} ${selection.isSelected(reg.id) ? 'bg-brand-accent-soft' : ''}`}>
                    <TableCell className="w-10">
                      <TableCheckbox
                        checked={selection.isSelected(reg.id)}
                        onChange={() => selection.toggle(reg.id)}
                      />
                    </TableCell>
                    <TableCell className={`w-12 text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{(safePage - 1) * pageSize + idx + 1}</TableCell>
                    <TableCell className={`text-[11px] font-mono ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{reg.registrationNumber}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        {photoUrl ? (
                          <Image src={photoUrl} alt="" width={32} height={32} unoptimized className="rounded-md object-cover shrink-0 h-8 w-8" />
                        ) : (
                          <div className={`h-8 w-8 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                            {reg.studentName.charAt(0)}
                          </div>
                        )}
                        <span className={`text-sm font-medium ${isDark ? "text-zinc-100" : "text-zinc-800"}`}>
                          {reg.studentName}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className={`text-[11px] font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                      {reg.className || '-'}
                    </TableCell>
                    <TableCell className={`text-[11px] hidden md:table-cell ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{instName(reg.institutionName, reg.institutionId)}</TableCell>
                    <TableCell className={`text-[11px] hidden lg:table-cell ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{reg.examName}</TableCell>
                    <TableCell className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{formatDate(reg.createdAt)}</TableCell>
                    <TableCell><Badge status={reg.status} /></TableCell>
                    <TableCell>
                      <TableActionMenu id={reg.id} openId={menuOpenId} onToggle={setMenuOpenId} isDark={isDark}>
                        <TableActionItem onClick={() => handleEdit(reg)} isDark={isDark}>
                          <Edit className="h-3.5 w-3.5" /> {isBn ? 'সম্পাদনা' : 'Edit'}
                        </TableActionItem>
                        <TableActionItem onClick={() => { setDeletingReg(reg); setMenuOpenId(null); }} isDark={isDark} variant="danger">
                          <Trash2 className="h-3.5 w-3.5" /> {isBn ? 'মুছুন' : 'Delete'}
                        </TableActionItem>
                      </TableActionMenu>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <div className={`px-5 py-3 border-t flex flex-col sm:flex-row items-center justify-between gap-4 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                  {isBn ? "প্রতি পৃষ্ঠায়:" : "Per page:"}
                </span>
                <Select
                  options={[
                    { label: "30", value: "30" },
                    { label: "50", value: "50" },
                    { label: "70", value: "70" },
                    { label: "100", value: "100" },
                    { label: "200", value: "200" },
                    { label: "500", value: "500" },
                  ]}
                  value={String(pageSize)}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className={`h-8 w-20 text-xs ${inputCls}`}
                />
                <span className={`text-xs ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                  {isBn
                    ? `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)} / ${filtered.length} নিবন্ধন দেখানো হচ্ছে`
                    : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filtered.length)} of ${filtered.length} registrations`}
                </span>
              </div>
              <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage} className="py-0" />
            </div>
            </>
          )}
        </div>
      </div>

      {/* Edit Registration Modal */}
      {editingReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm animate-fadeIn" onClick={() => setEditingReg(null)} />
          <div className={`relative z-50 w-full max-w-xl rounded-md p-6 shadow-2xl animate-scaleIn backdrop-blur-xl ${isDark ? 'border border-white/[0.06] bg-[#0D0D0D]' : 'border border-zinc-200 bg-white'}`}>
            <div className="flex items-center justify-between mb-4">
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'নিবন্ধন সম্পাদনা' : 'Edit Registration'}</h3>
              <button onClick={() => setEditingReg(null)} className={`p-1 rounded ${isDark ? "text-zinc-500 hover:text-white" : "text-zinc-400 hover:text-zinc-600"}`}>×</button>
            </div>
            <div className="space-y-4">
              <div className="flex items-center gap-3 p-3 rounded-md border bg-zinc-500/5 border-zinc-500/10">
                {(() => {
                  const editPhoto = editingReg ? (photoMap[editingReg.studentId] || editingReg.studentPhoto) : null;
                  return editPhoto ? (
                    <Image src={editPhoto} alt={editingReg.studentName} width={48} height={48} unoptimized className="rounded-md object-cover shrink-0 h-12 w-12" />
                  ) : (
                    <div className={`h-12 w-12 rounded-md flex items-center justify-center text-sm font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                      {editingReg.studentName.charAt(0)}
                    </div>
                  );
                })()}
                <div>
                  <p className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{editingReg.studentName}</p>
                  <p className={`text-[11px] font-mono ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{editingReg.registrationNumber}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'শিক্ষার্থী' : 'Student'}</label>
                  <Input value={editingReg.studentName} disabled className={cn("opacity-60", inputCls)} />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number'}</label>
                  <Input value={editingReg.registrationNumber} disabled className={cn("opacity-60", inputCls)} />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'পরীক্ষা' : 'Exam'}</label>
                  <Input value={editingReg.examName} disabled className={cn("opacity-60", inputCls)} />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'প্রতিষ্ঠান' : 'Institution'}</label>
                  <Input value={instName(editingReg.institutionName, editingReg.institutionId)} disabled className={cn("opacity-60", inputCls)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'শ্রেণী' : 'Class'}</label>
                  <Select
                    options={classOptions.filter(o => o.value !== '')}
                    value={editForm.className}
                    onChange={(e) => setEditForm({ ...editForm, className: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>{isBn ? 'স্থিতি *' : 'Status *'}</label>
                  <Select
                    options={[
                      { label: 'PENDING', value: 'PENDING' },
                      { label: 'APPROVED', value: 'APPROVED' },
                      { label: 'REJECTED', value: 'REJECTED' },
                    ]}
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>
              {editForm.status === 'APPROVED' && (
                <div className={`rounded-md p-3 text-[11px] ${isDark ? "bg-green-500/10 text-green-400 border border-green-500/20" : "bg-green-50 text-green-700 border border-green-200"}`}>
                  {isBn ? 'অনুমোদিত হলে পেমেন্ট স্বয়ংক্রিয়ভাবে PAID হবে' : 'Approving will automatically mark payment as PAID'}
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 mt-6">
              <button onClick={() => setEditingReg(null)} className={`px-4 py-2 rounded-md text-[13px] font-medium transition-all ${isDark ? "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              {editingReg.status !== 'APPROVED' && (
                <button onClick={handleApprove} disabled={isEditPending} className="px-4 py-2 rounded-md text-[13px] font-medium transition-all bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed">
                  {isBn ? 'অনুমোদন ও পরিশোধ' : 'Approve & Mark Paid'}
                </button>
              )}
              <button onClick={handleSaveEdit} disabled={isEditPending} className={`px-4 py-2 rounded-md text-[13px] font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed ${"bg-brand-accent text-brand-accent-fg hover:opacity-90"}`}>
                {isBn ? 'সংরক্ষণ' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm animate-fadeIn" onClick={() => setDeletingReg(null)} />
          <div className={`relative z-50 w-full max-w-md rounded-md p-6 shadow-2xl animate-scaleIn backdrop-blur-xl ${isDark ? 'border border-white/[0.06] bg-[#0D0D0D]' : 'border border-zinc-200 bg-white'}`}>
            <h3 className={`text-sm font-semibold mb-2 ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'নিবন্ধন মুছুন?' : 'Delete Registration?'}</h3>
            <p className={`text-sm ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {isBn ? `"${deletingReg.studentName}" -এর "${deletingReg.examName}" নিবন্ধন ও সংশ্লিষ্ট শিক্ষার্থীর তথ্য মুছে ফেলা হবে। এই কাজটি পূর্বাবস্থায় ফেরানো যাবে না।` : `Registration for "${deletingReg.studentName}" in "${deletingReg.examName}" (and the student record if no other registrations remain) will be permanently deleted. This action cannot be undone.`}
            </p>
            <div className="flex items-center justify-end gap-2 mt-6">
              <button onClick={() => setDeletingReg(null)} className={`px-4 py-2 rounded-md text-[13px] font-medium transition-all ${isDark ? "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"}`}>
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button onClick={handleDelete} disabled={deleteRegistrationMutation.isPending} className="px-4 py-2 rounded-md text-[13px] font-medium transition-all bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed">
                {isBn ? 'মুছুন' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Action Bar */}
      {selection.selectedCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
          <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? 'bg-[#1a1a1c] border border-white/[0.1]' : 'bg-white border border-zinc-200'}`}>
            <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
              {selection.selectedCount} {isBn ? 'টি নির্বাচিত' : 'selected'}
            </span>
            <button onClick={handleBulkApprove} className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-green-600 text-white hover:bg-green-700 transition-colors">
              <CheckCircle className="h-3.5 w-3.5" /> {isBn ? 'অনুমোদন ও পরিশোধ' : 'Approve & Mark Paid'}
            </button>
            <button onClick={() => setShowPdfModal(true)} className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors">
              <FileDown className="h-3.5 w-3.5" /> {isBn ? 'পিডিএফ' : 'PDF'}
            </button>
          </div>
        </div>
      )}

      {/* PDF Export Modal */}
      <PdfExportModal
        open={showPdfModal}
        onClose={() => setShowPdfModal(false)}
        title={isBn ? "নিবন্ধন তালিকা" : "Registrations List"}
        columns={pdfColumns}
        data={pdfData}
        imageKey="photo"
        imageHeader={isBn ? 'ছবি' : 'Photo'}
        loading={isPhotosFetching}
        companyName="Bangladesh Madrasah Association"
        companySubtitle="বাংলাদেশ মাদ্রাসা এসোসিয়েশন"
      />
    </div>
  );
}

function RegistrationsSkeleton({ isDark }: { isDark: boolean }) {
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
