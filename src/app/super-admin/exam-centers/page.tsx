"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { useTableSelection } from "@/hooks/use-table-selection";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useExamCenters, useCreateExamCenter, useUpdateExamCenter, useDeleteExamCenter } from "@/lib/storage/exam-centers";
import { useInstitutions, useInstitutionName } from "@/lib/storage/institutions";
import { useExams } from "@/lib/storage/exams";
import { useClasses } from "@/lib/storage/classes";
import { useRegistrationClassCounts } from "@/lib/storage/registrations";
import { useBranding, BRANDING_DEFAULTS } from "@/lib/storage/branding";
import { accentPalette } from "@/lib/utils/generate-pdf";
import {
  getOrderedClassColumns,
  buildInstitutionClassMatrix,
  buildMatrixPdfColumns,
  buildMatrixPdfRows,
  buildCenterWisePdfSections,
} from "@/lib/reports/center-class-report";
import { useCurrentSession } from "@/lib/storage/sessions";
import { School, Plus, Pencil, Trash2, FileDown, BarChart3, Loader2, ClipboardCheck } from "lucide-react";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";

export default function ExamCentersPage() {
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', address: '', capacity: '' });
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [examFilter, setExamFilter] = useState('');
  const [reportCenterId, setReportCenterId] = useState<string | null>(null);
  const [downloadingSelectedReport, setDownloadingSelectedReport] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id;
  const { data: branding } = useBranding();
  const { data: centers = [] } = useExamCenters(sessionId);
  const { data: institutions = [] } = useInstitutions();
  const { data: exams = [] } = useExams(sessionId);
  const { data: allClasses = [] } = useClasses();
  const { data: regClassRows = [] } = useRegistrationClassCounts(sessionId);
  const instName = useInstitutionName();
  const createExamCenterMutation = useCreateExamCenter();
  const updateExamCenterMutation = useUpdateExamCenter();
  const deleteExamCenterMutation = useDeleteExamCenter();
  const totalCapacity = useMemo(() => centers.reduce((s, c) => s + c.capacity, 0), [centers]);
  const totalAllocated = useMemo(() => centers.reduce((s, c) => s + c.allocated, 0), [centers]);

  const institutionsByCenter = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const inst of institutions) {
      if (!inst.examCenterId) continue;
      const list = map.get(inst.examCenterId) || [];
      list.push(instName(inst.name, inst.id));
      map.set(inst.examCenterId, list);
    }
    return map;
  }, [institutions, instName]);

  const selection = useTableSelection(centers);

  const pdfColumns = useMemo<PdfColumn[]>(() => [
    { header: isBn ? 'কেন্দ্রের নাম' : 'Center Name', key: 'name' },
    { header: isBn ? 'ঠিকানা' : 'Address', key: 'address' },
    { header: isBn ? 'প্রতিষ্ঠান' : 'Institutions', key: 'institutions' },
    { header: isBn ? 'ধারণক্ষমতা' : 'Capacity', key: 'capacity' },
    { header: isBn ? 'বরাদ্দ' : 'Allocated', key: 'allocated' },
    { header: isBn ? 'অবশিষ্ট' : 'Available', key: 'available' },
  ], [isBn]);

  const pdfData = useMemo(() => centers
    .filter((c) => selection.isSelected(c.id))
    .map((c) => ({
      name: c.name,
      address: c.address,
      institutions: (institutionsByCenter.get(c.id) || []).length,
      capacity: c.capacity,
      allocated: c.allocated,
      available: Math.max(0, c.capacity - c.allocated),
    })), [centers, selection, institutionsByCenter]);

  const centerMap = useMemo(() => new Map(centers.map((c) => [c.id, c])), [centers]);

  const filteredRegRows = useMemo(
    () => (examFilter ? regClassRows.filter((r) => r.examId === examFilter) : regClassRows),
    [regClassRows, examFilter]
  );

  const classColumns = useMemo(
    () => getOrderedClassColumns(allClasses, filteredRegRows),
    [allClasses, filteredRegRows]
  );

  const reportCenter = useMemo(
    () => (reportCenterId ? centerMap.get(reportCenterId) ?? null : null),
    [reportCenterId, centerMap]
  );

  const reportMatrix = useMemo(
    () =>
      buildInstitutionClassMatrix({
        institutions,
        regRows: filteredRegRows,
        classColumns,
        examCenterMap: centerMap,
        getInstitutionName: instName,
        centerFilter: reportCenterId || "",
      }),
    [institutions, filteredRegRows, classColumns, centerMap, instName, reportCenterId]
  );

  const reportPdfColumns = useMemo(
    () =>
      buildMatrixPdfColumns({
        classColumns,
        isBn,
        includeCenterColumn: false,
        includeCodeColumn: true,
      }),
    [classColumns, isBn]
  );

  const reportPdfData = useMemo(
    () =>
      buildMatrixPdfRows({
        matrix: reportMatrix,
        classColumns,
        isBn,
      }),
    [reportMatrix, classColumns, isBn]
  );

  const reportSubtitleParts = useMemo(() => {
    const parts: string[] = [];
    if (currentSession?.name) {
      parts.push(isBn ? `সেশন: ${currentSession.name}` : `Session: ${currentSession.name}`);
    }
    const selectedExamName = examFilter ? exams.find((e) => e.id === examFilter)?.name : undefined;
    parts.push(
      isBn
        ? `পরীক্ষা: ${selectedExamName || 'সব পরীক্ষা'}`
        : `Exam: ${selectedExamName || 'All Exams'}`
    );
    return parts;
  }, [currentSession?.name, examFilter, exams, isBn]);

  const handleDownloadSelectedCenterReports = async () => {
    const selectedCenters = centers.filter((c) => selection.isSelected(c.id));
    if (selectedCenters.length === 0 || downloadingSelectedReport) return;

    const fullMatrix = buildInstitutionClassMatrix({
      institutions,
      regRows: filteredRegRows,
      classColumns,
      examCenterMap: centerMap,
      getInstitutionName: instName,
    });

    const sections = buildCenterWisePdfSections({
      centers: selectedCenters,
      matrix: fullMatrix,
      classColumns,
      isBn,
      baseSubtitleParts: reportSubtitleParts,
      includeUnassigned: false,
    });

    if (sections.length === 0) {
      toast('error', isBn ? 'নির্বাচিত কেন্দ্রগুলোতে কোনো প্রতিষ্ঠান নির্ধারিত নেই' : 'No institutions assigned to the selected center(s)');
      return;
    }

    setDownloadingSelectedReport(true);
    try {
      const brand = { ...BRANDING_DEFAULTS, ...(branding ?? {}) };
      const pal = accentPalette((branding?.accentColor || "").trim());
      const companyName = (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
      const companySubtitle = isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন");
      const { generateMultiSectionPdf } = await import("@/lib/utils/generate-pdf");
      await generateMultiSectionPdf({
        sections,
        orientation: "landscape",
        companyName,
        companySubtitle,
        logo: brand.brandLogo || "",
        logoText: brand.brandShort || "BMA",
        accent: pal.hex,
        watermark: branding?.brandWatermark || undefined,
        watermarkText: branding?.brandShort || undefined,
        fileName: `center-class-report_${new Date().toISOString().slice(0, 10)}`,
      });
    } finally {
      setDownloadingSelectedReport(false);
    }
  };

  if (!mounted) return <ExamCentersSkeleton isDark={isDark} />;

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast('error', isBn ? 'কেন্দ্রের নাম লিখুন' : 'Center name is required');
      return;
    }
    const capacity = Math.max(0, parseInt(form.capacity || '0', 10) || 0);
    if (editId) {
      await updateExamCenterMutation.mutateAsync({
        id: editId,
        data: {
          name: form.name.trim(),
          address: form.address.trim(),
          capacity,
        },
      });
      toast('success', isBn ? 'কেন্দ্র আপডেট হয়েছে' : 'Center updated');
    } else {
      if (!currentSession?.id) {
        toast('error', isBn ? 'সক্রিয় সেশন পাওয়া যায়নি' : 'No active academic session found');
        return;
      }
      await createExamCenterMutation.mutateAsync({
        sessionId: currentSession.id,
        name: form.name.trim(),
        address: form.address.trim(),
        capacity,
        allocated: 0,
      });
      toast('success', isBn ? 'কেন্দ্র তৈরি হয়েছে' : 'Center created');
    }
    setModalOpen(false); setEditId(null); setForm({ name: '', address: '', capacity: '' });
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(isBn ? `"${name}" পরীক্ষা কেন্দ্রটি মুছে ফেলতে চান?` : `Delete exam center "${name}"?`)) return;
    const ok = await deleteExamCenterMutation.mutateAsync(id);
    if (ok) toast('success', isBn ? 'কেন্দ্র মুছে ফেলা হয়েছে' : 'Center deleted');
    else toast('error', isBn ? 'মুছে ফেলা যায়নি' : 'Could not delete center');
  };

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
            {isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Centers'}
          </h1>
          <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
            {isBn ? 'পরীক্ষা কেন্দ্র পরিচালনা করুন' : 'Manage examination centers'}
          </p>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[
            { label: isBn ? 'মোট কেন্দ্র' : 'Total Centers', value: centers.length },
            { label: isBn ? 'মোট আসন' : 'Total Seats', value: totalCapacity },
            { label: isBn ? 'বরাদ্দ' : 'Allocated', value: totalAllocated },
            { label: isBn ? 'অবশিষ্ট' : 'Available', value: totalCapacity - totalAllocated },
          ].map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <School className={`h-5 w-5 ${iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>{s.value}</p>
                <p className={`text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Toolbar: Exam filter + Add Button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-2">
            <Select
              options={[{ label: isBn ? 'সব পরীক্ষা (রিপোর্টের জন্য)' : 'All Exams (for reports)', value: '' }, ...exams.map((e) => ({ label: e.name, value: e.id }))]}
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className="w-full sm:w-64"
            />
          </div>
          <button
            onClick={() => { setForm({ name: '', address: '', capacity: '' }); setEditId(null); setModalOpen(true); }}
            className={`flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${"bg-brand-accent text-brand-accent-fg hover:opacity-90"}`}
          >
            <Plus className="h-3.5 w-3.5" /> {isBn ? 'কেন্দ্র যোগ করুন' : 'Add Center'}
          </button>
        </div>

        {/* Table */}
        <div className={`${card}`}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center gap-2">
              <School className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                {isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Centers'}
              </h3>
              <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>({centers.length})</span>
            </div>
          </div>
          <Table>
            <TableHeader>
              <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                <TableHead className="w-10">
                  <TableCheckbox checked={selection.allSelected} indeterminate={selection.someSelected} onChange={selection.toggleAll} />
                </TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'কেন্দ্রের নাম' : 'Center Name'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ঠিকানা' : 'Address'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'প্রতিষ্ঠান' : 'Institutions'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ধারণক্ষমতা' : 'Capacity'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'বরাদ্দ' : 'Allocated'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'অবশিষ্ট' : 'Available'}</TableHead>
                <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ব্যবহার' : 'Occupancy'}</TableHead>
                <TableHead className={`w-[156px]`} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {centers.map(c => {
                const assignedInsts = institutionsByCenter.get(c.id) || [];
                const pct = c.capacity > 0 ? Math.min(100, Math.round((c.allocated / c.capacity) * 100)) : 0;
                return (
                <TableRow key={c.id} className={`${isDark ? 'border-white/[0.04] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50/50'} ${selection.isSelected(c.id) ? ('bg-brand-accent-soft') : ''}`}>
                  <TableCell className="w-10">
                    <TableCheckbox checked={selection.isSelected(c.id)} onChange={() => selection.toggle(c.id)} />
                  </TableCell>
                  <TableCell className={`text-sm font-medium ${isDark ? 'text-zinc-100' : 'text-zinc-800'}`}>{c.name}</TableCell>
                  <TableCell className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{c.address}</TableCell>
                  <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`} title={assignedInsts.join(', ')}>
                    {assignedInsts.length > 0 ? (
                      <span className={`inline-flex items-center rounded px-2 py-0.5 text-[10px] font-medium ${isDark ? 'bg-white/[0.08] text-zinc-200' : 'bg-zinc-100 text-zinc-700'}`}>
                        {assignedInsts.length} {isBn ? 'টি প্রতিষ্ঠান' : assignedInsts.length === 1 ? 'institution' : 'institutions'}
                      </span>
                    ) : (
                      <span className={isDark ? 'text-zinc-600' : 'text-zinc-400'}>—</span>
                    )}
                  </TableCell>
                  <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>{c.capacity}</TableCell>
                  <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>{c.allocated}</TableCell>
                  <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>{Math.max(0, c.capacity - c.allocated)}</TableCell>
                  <TableCell>
                    <div className="w-20">
                      <div className={`h-1.5 rounded-full ${isDark ? 'bg-white/[0.06]' : 'bg-zinc-200'} overflow-hidden`}>
                        <div className={`h-full rounded-full ${isDark ? 'bg-white/30' : 'bg-zinc-600'}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className={`text-[10px] ${isDark ? 'text-zinc-500' : 'text-zinc-600'}`}>{pct}%</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setReportCenterId(c.id)}
                        disabled={assignedInsts.length === 0}
                        className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${isDark ? 'hover:bg-white/[0.08] text-brand-accent' : 'hover:bg-zinc-100 text-brand-accent'}`}
                        title={isBn ? 'প্রতিষ্ঠান ও শ্রেণীভিত্তিক পিডিএফ' : 'Class-wise Students PDF'}
                      >
                        <FileDown className="h-3.5 w-3.5" />
                      </button>
                      <Link
                        href={`/super-admin/reports?tab=attendance&center=${c.id}${examFilter ? `&exam=${examFilter}` : ''}#center-attendance`}
                        className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${isDark ? 'hover:bg-white/[0.08] text-zinc-400 hover:text-white' : 'hover:bg-zinc-100 text-zinc-500 hover:text-zinc-900'}`}
                        title={isBn ? 'উপস্থিতি ও স্বাক্ষর শীট' : 'Attendance & Signature Sheet'}
                      >
                        <ClipboardCheck className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/super-admin/reports?center=${c.id}${examFilter ? `&exam=${examFilter}` : ''}#institution-class-wise`}
                        className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${isDark ? 'hover:bg-white/[0.08] text-zinc-400' : 'hover:bg-zinc-100 text-zinc-500'}`}
                        title={isBn ? 'রিপোর্টে দেখুন' : 'View in Reports'}
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                      </Link>
                      <button
                        onClick={() => { setEditId(c.id); setForm({ name: c.name, address: c.address, capacity: String(c.capacity) }); setModalOpen(true); }}
                        className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${isDark ? 'hover:bg-white/[0.08] text-zinc-400' : 'hover:bg-zinc-100 text-zinc-500'}`}
                        title={isBn ? 'সম্পাদনা' : 'Edit'}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(c.id, c.name)}
                        className={`h-7 w-7 rounded-md flex items-center justify-center transition-colors ${isDark ? 'hover:bg-red-500/15 text-zinc-400 hover:text-red-400' : 'hover:bg-red-50 text-zinc-500 hover:text-red-600'}`}
                        title={isBn ? 'মুছুন' : 'Delete'}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {/* Floating PDF Button */}
        {selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex flex-wrap items-center gap-2.5 px-5 py-3 rounded-md shadow-2xl ${isDark ? 'bg-[#1a1a1c] border border-white/[0.1]' : 'bg-white border border-zinc-200'}`}>
              <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                {selection.selectedCount} {isBn ? 'টি নির্বাচিত' : 'selected'}
              </span>
              <button
                onClick={handleDownloadSelectedCenterReports}
                disabled={downloadingSelectedReport}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 transition-colors"
              >
                {downloadingSelectedReport ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {isBn ? 'শ্রেণীভিত্তিক রিপোর্ট পিডিএফ' : 'Class-wise Report PDF'}
              </button>
              <button
                onClick={() => setShowPdfModal(true)}
                className={`flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.14]' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`}
              >
                <FileDown className="h-3.5 w-3.5" /> {isBn ? 'কেন্দ্রের তালিকা পিডিএফ' : 'Centers List PDF'}
              </button>
            </div>
          </div>
        )}

        {/* PDF Export Modal — Centers Summary */}
        <PdfExportModal
          open={showPdfModal}
          onClose={() => setShowPdfModal(false)}
          title={isBn ? 'পরীক্ষা কেন্দ্র তালিকা' : 'Exam Centers List'}
          columns={pdfColumns}
          data={pdfData}
        />

        {/* PDF Export Modal — Single Center Institution × Class Report */}
        <PdfExportModal
          open={Boolean(reportCenterId && reportCenter)}
          onClose={() => setReportCenterId(null)}
          title={
            reportCenter
              ? (isBn ? `${reportCenter.name} — প্রতিষ্ঠান ও শ্রেণীভিত্তিক শিক্ষার্থী` : `${reportCenter.name} — Class-wise Student Report`)
              : ''
          }
          subtitle={
            reportCenter
              ? [
                  ...reportSubtitleParts,
                  isBn
                    ? `কেন্দ্র: ${reportCenter.address ? `${reportCenter.name} (${reportCenter.address})` : reportCenter.name}`
                    : `Center: ${reportCenter.address ? `${reportCenter.name} (${reportCenter.address})` : reportCenter.name}`,
                ].join('  |  ')
              : ''
          }
          columns={reportPdfColumns}
          data={reportPdfData}
          hasSummaryRow={reportMatrix.rows.length > 0}
        />

        {/* Modal */}
        <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editId ? (isBn ? 'কেন্দ্র সম্পাদনা' : 'Edit Center') : (isBn ? 'কেন্দ্র যোগ করুন' : 'Add Center')}>
          <div className="space-y-3">
            <div><label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'কেন্দ্রের নাম' : 'Center Name'}</label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={isBn ? 'কেন্দ্রের নাম লিখুন' : 'Enter center name'} /></div>
            <div><label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'ঠিকানা' : 'Address'}</label><Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder={isBn ? 'ঠিকানা লিখুন' : 'Enter address'} /></div>
            <div><label className={`block text-xs mb-1 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'ধারণক্ষমতা' : 'Capacity'}</label><Input type="number" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder={isBn ? 'সর্বোচ্চ আসন' : 'Maximum seats'} /></div>
          </div>
          <ModalFooter>
            <button onClick={() => setModalOpen(false)} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? 'bg-white/[0.08] text-zinc-300 hover:text-white' : 'bg-zinc-100 text-zinc-700 hover:text-zinc-900'}`}>{isBn ? 'বাতিল' : 'Cancel'}</button>
            <button onClick={handleSave} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${'bg-brand-accent text-brand-accent-fg hover:opacity-90'}`}>{editId ? (isBn ? 'আপডেট' : 'Update') : (isBn ? 'তৈরি' : 'Create')}</button>
          </ModalFooter>
        </Modal>
      </div>
    </div>
  );
}

function ExamCentersSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-white border border-zinc-200 shadow-sm";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[...Array(4)].map((_, i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-64`} />
      </div>
    </div>
  );
}
