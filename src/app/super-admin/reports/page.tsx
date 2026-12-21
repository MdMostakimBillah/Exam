"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { useExams } from "@/lib/storage/exams";
import { useStudents } from "@/lib/storage/students";
import { useInstitutions, useInstitutionName } from "@/lib/storage/institutions";
import { useResults } from "@/lib/storage/results";
import { useClasses } from "@/lib/storage/classes";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useRegistrationClassCounts, normalizeRegistrationStatus } from "@/lib/storage/registrations";
import { useBranding, BRANDING_DEFAULTS } from "@/lib/storage/branding";
import { accentPalette } from "@/lib/utils/generate-pdf";
import { downloadExcel, type ExcelColumn } from "@/lib/utils/export-excel";
import { BarChart3, Users, Building2, Trophy, Search, Download, FileDown, GraduationCap, Eye, Loader2 } from "lucide-react";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { LoadingBar } from "@/components/ui/loading-bar";

export default function ReportsPage() {
  const { theme } = useTheme();
  const { lang: language } = useLang();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const instName = useInstitutionName();
  const [mounted, setMounted] = useState(false);
  const [examFilter, setExamFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [instSearch, setInstSearch] = useState("");
  const [onlyWithApps, setOnlyWithApps] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id;
  const { data: branding } = useBranding();
  const { data: exams = [], isFetching: examsFetching } = useExams(sessionId);
  const { data: students = [] } = useStudents(sessionId);
  const { data: institutions = [] } = useInstitutions();
  const { data: allResults = [] } = useResults(sessionId);
  const { data: allClasses = [] } = useClasses();
  const { data: regClassRows = [], isFetching: regCountsFetching } = useRegistrationClassCounts(sessionId);

  const isFetching = examsFetching || regCountsFetching;
  const filteredResults = useMemo(() => examFilter ? allResults.filter(r => r.examId === examFilter) : allResults, [examFilter, allResults]);

  const totalStudents = useMemo(() => students.length, [students]);
  const totalInstitutions = useMemo(() => institutions.length, [institutions]);
  const totalExams = useMemo(() => exams.length, [exams]);
  const totalResults = useMemo(() => filteredResults.length, [filteredResults]);

  const maleStudents = useMemo(() => students.filter(s => s.gender === 'MALE').length, [students]);
  const femaleStudents = useMemo(() => students.filter(s => s.gender === 'FEMALE').length, [students]);
  const activeInstitutions = useMemo(() => institutions.filter(i => i.status === 'ACTIVE').length, [institutions]);
  const pendingInstitutions = useMemo(() => institutions.filter(i => i.status === 'PENDING').length, [institutions]);
  const openExams = useMemo(() => exams.filter(e => e.status === 'OPEN').length, [exams]);
  const completedExams = useMemo(() => exams.filter(e => e.status === 'EXAM_COMPLETED').length, [exams]);
  const publishedResults = useMemo(() => filteredResults.filter(r => r.status === 'PUBLISHED').length, [filteredResults]);
  const approvedResults = useMemo(() => filteredResults.filter(r => r.status === 'APPROVED').length, [filteredResults]);

  // Filter registrations by exam & normalized status before aggregating by institution × class
  const filteredRegRows = useMemo(() => {
    return regClassRows.filter((r) => {
      if (examFilter && r.examId !== examFilter) return false;
      if (statusFilter && normalizeRegistrationStatus(r.status) !== statusFilter) return false;
      return true;
    });
  }, [regClassRows, examFilter, statusFilter]);

  // Ordered list of all classes (configured classes + any extra class names found in registrations)
  const classColumns = useMemo(() => {
    const names = new Set<string>();
    for (const c of allClasses) {
      if (c.isActive && c.name) names.add(c.name.trim());
    }
    for (const r of filteredRegRows) {
      if (r.className) names.add(r.className);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [allClasses, filteredRegRows]);

  // Aggregate counts: institutionId -> (className -> count)
  const instClassMatrix = useMemo(() => {
    const countsByInst = new Map<string, Map<string, number>>();
    for (const r of filteredRegRows) {
      if (!r.institutionId) continue;
      let classMap = countsByInst.get(r.institutionId);
      if (!classMap) {
        classMap = new Map<string, number>();
        countsByInst.set(r.institutionId, classMap);
      }
      if (r.className) {
        classMap.set(r.className, (classMap.get(r.className) || 0) + 1);
      }
    }

    const q = instSearch.toLowerCase().trim();
    const rows = institutions
      .map((inst) => {
        const displayName = instName(inst.name, inst.id);
        const classMap = countsByInst.get(inst.id);
        const byClass: Record<string, number> = {};
        let total = 0;
        for (const cls of classColumns) {
          const val = classMap?.get(cls) || 0;
          byClass[cls] = val;
          total += val;
        }
        return {
          institution: inst,
          displayName,
          byClass,
          total,
        };
      })
      .filter((row) => {
        if (onlyWithApps && row.total === 0) return false;
        if (!q) return true;
        return (
          row.displayName.toLowerCase().includes(q) ||
          (row.institution.name || "").toLowerCase().includes(q) ||
          (row.institution.nameEn || "").toLowerCase().includes(q) ||
          (row.institution.code || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName));

    const columnTotals: Record<string, number> = {};
    let grandTotal = 0;
    for (const cls of classColumns) {
      columnTotals[cls] = 0;
    }
    for (const row of rows) {
      for (const cls of classColumns) {
        columnTotals[cls] += row.byClass[cls] || 0;
      }
      grandTotal += row.total;
    }

    return { rows, columnTotals, grandTotal };
  }, [filteredRegRows, institutions, instName, classColumns, instSearch, onlyWithApps]);

  const excelColumns: ExcelColumn[] = useMemo(() => [
    { header: isBn ? 'ক্রমিক' : 'SN', key: 'sn', width: 7 },
    { header: isBn ? 'প্রতিষ্ঠান' : 'Institution', key: 'institution', width: 32 },
    { header: isBn ? 'কোড' : 'Code', key: 'code', width: 12 },
    ...classColumns.map((c) => ({ header: c, key: `cls_${c}`, width: 12 })),
    { header: isBn ? 'মোট' : 'Total', key: 'total', width: 12 },
  ], [isBn, classColumns]);

  const handleExportExcel = () => {
    if (instClassMatrix.rows.length === 0) return;
    const rows = instClassMatrix.rows.map((row, idx) => {
      const record: Record<string, string | number> = {
        sn: idx + 1,
        institution: row.displayName,
        code: row.institution.code || '-',
        total: row.total,
      };
      for (const cls of classColumns) {
        record[`cls_${cls}`] = row.byClass[cls] || 0;
      }
      return record;
    });
    const totalRecord: Record<string, string | number> = {
      sn: '',
      institution: isBn ? 'সর্বমোট' : 'Grand Total',
      code: '',
      total: instClassMatrix.grandTotal,
    };
    for (const cls of classColumns) {
      totalRecord[`cls_${cls}`] = instClassMatrix.columnTotals[cls] || 0;
    }
    rows.push(totalRecord);
    downloadExcel({
      filename: `institution-class-applications-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: isBn ? 'প্রতিষ্ঠান-শ্রেণী' : 'Class-wise Applications',
      columns: excelColumns,
      rows,
    });
  };

  const pdfColumns: PdfColumn[] = useMemo(() => [
    { header: isBn ? 'প্রতিষ্ঠান' : 'Institution', key: 'institution' },
    ...classColumns.map((c) => ({ header: c, key: `cls_${c}` })),
    { header: isBn ? 'মোট' : 'Total', key: 'total' },
  ], [isBn, classColumns]);

  const pdfData = useMemo(() => {
    const rows = instClassMatrix.rows.map((row) => {
      const record: Record<string, string | number> = {
        institution: row.displayName,
        total: row.total,
      };
      for (const cls of classColumns) {
        record[`cls_${cls}`] = row.byClass[cls] || 0;
      }
      return record;
    });
    if (rows.length > 0) {
      const totalRecord: Record<string, string | number> = {
        institution: isBn ? 'সর্বমোট' : 'Grand Total',
        total: instClassMatrix.grandTotal,
      };
      for (const cls of classColumns) {
        totalRecord[`cls_${cls}`] = instClassMatrix.columnTotals[cls] || 0;
      }
      rows.push(totalRecord);
    }
    return rows;
  }, [instClassMatrix, classColumns, isBn]);

  const pdfTitle = isBn ? 'প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন' : 'Institution Class-wise Applications';

  const pdfSubtitle = useMemo(() => {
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
    if (statusFilter) {
      parts.push(isBn ? `স্ট্যাটাস: ${statusFilter}` : `Status: ${statusFilter}`);
    }
    return parts.join('  |  ');
  }, [currentSession?.name, examFilter, exams, statusFilter, isBn]);

  const handleDownloadOnePdf = async () => {
    if (instClassMatrix.rows.length === 0 || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const brand = { ...BRANDING_DEFAULTS, ...(branding ?? {}) };
      const pal = accentPalette((branding?.accentColor || "").trim());
      const companyName = (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
      const companySubtitle = isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন");
      const { generatePdf } = await import("@/lib/utils/generate-pdf");
      await generatePdf({
        title: pdfTitle,
        subtitle: pdfSubtitle,
        columns: pdfColumns.map((c) => ({ header: c.header, key: c.key })),
        data: pdfData,
        orientation: "landscape",
        companyName,
        companySubtitle,
        logo: brand.brandLogo || "",
        logoText: brand.brandShort || "BMA",
        accent: pal.hex,
        watermark: branding?.brandWatermark || undefined,
        watermarkText: branding?.brandShort || undefined,
        hasSummaryRow: instClassMatrix.rows.length > 0,
      });
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (!mounted) return <ReportsSkeleton isDark={isDark} />;

  const card = isDark ? "bg-[#141416] border border-white/[0.06] rounded-md" : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";
  const inputCls = isDark ? "bg-white/[0.04] border-white/[0.08] text-white placeholder:text-zinc-600" : "bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
            {isBn ? 'রিপোর্ট' : 'Reports'}
          </h1>
          <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
            {isBn ? 'প্ল্যাটফর্ম বিশ্লেষণ এবং প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন পরিসংখ্যান' : 'Platform analytics and institution class-wise application statistics'}
          </p>
        </div>
        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[
            { label: isBn ? 'মোট শিক্ষার্থী' : 'Total Students', value: totalStudents },
            { label: isBn ? 'মোট প্রতিষ্ঠান' : 'Total Institutions', value: totalInstitutions },
            { label: isBn ? 'মোট পরীক্ষা' : 'Total Exams', value: totalExams },
            { label: isBn ? 'মোট ফলাফল' : 'Total Results', value: totalResults },
          ].map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <BarChart3 className={`h-5 w-5 ${iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>{s.value}</p>
                <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Institution-wise Class Applications Matrix */}
        <div id="institution-class-wise" className={`${card} mb-6`}>
          <div className={`px-5 py-4 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center gap-2.5">
              <div className={`h-8 w-8 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <GraduationCap className={`h-4 w-4 ${iconColor}`} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন' : 'Institution Class-wise Applications'}
                  </h3>
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${isDark ? "bg-white/[0.06] text-zinc-300" : "bg-zinc-100 text-zinc-600"}`}>
                    {instClassMatrix.grandTotal} {isBn ? 'টি আবেদন' : 'applied'}
                  </span>
                </div>
                <p className={`text-[11px] mt-0.5 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                  {isBn ? 'প্রতিটি প্রতিষ্ঠানে প্রতিটি শ্রেণীতে কতজন শিক্ষার্থী আবেদন করেছে' : 'How many students applied in each class for every institution'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={handleExportExcel}
                disabled={instClassMatrix.rows.length === 0}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900 hover:bg-zinc-200"}`}
              >
                <Download className="h-3.5 w-3.5" /> {isBn ? 'এক্সেল' : 'Excel'}
              </button>
              <button
                onClick={() => setShowPdfModal(true)}
                disabled={instClassMatrix.rows.length === 0}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900 hover:bg-zinc-200"}`}
              >
                <Eye className="h-3.5 w-3.5" /> {isBn ? 'পিডিএফ প্রিভিউ' : 'PDF Preview'}
              </button>
              <button
                onClick={handleDownloadOnePdf}
                disabled={instClassMatrix.rows.length === 0 || downloadingPdf}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {downloadingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {isBn ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}
              </button>
            </div>
          </div>

          {/* Matrix Filters */}
          <div className={`px-5 py-3 border-b flex flex-col sm:flex-row sm:items-center gap-3 ${isDark ? "border-white/[0.04]" : "border-zinc-100"}`}>
            <div className="relative flex-1">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "প্রতিষ্ঠানের নাম বা কোড দিয়ে অনুসন্ধান..." : "Search by institution name or code..."}
                value={instSearch}
                onChange={(e) => setInstSearch(e.target.value)}
                className={`pl-10 ${inputCls}`}
              />
            </div>
            <Select
              options={[{ label: isBn ? 'সব পরীক্ষা' : 'All Exams', value: '' }, ...exams.map(e => ({ label: e.name, value: e.id }))]}
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className={`w-full sm:w-52 ${inputCls}`}
            />
            <Select
              options={[
                { label: isBn ? 'সব স্ট্যাটাস' : 'All Status', value: '' },
                { label: isBn ? 'অনুমোদিত' : 'Approved', value: 'APPROVED' },
                { label: isBn ? 'মুলতুবি' : 'Pending', value: 'PENDING' },
                { label: isBn ? 'প্রত্যাখ্যাত' : 'Rejected', value: 'REJECTED' },
              ]}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className={`w-full sm:w-36 ${inputCls}`}
            />
            <label className={`flex items-center gap-2 text-xs cursor-pointer select-none shrink-0 ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
              <input
                type="checkbox"
                checked={onlyWithApps}
                onChange={(e) => setOnlyWithApps(e.target.checked)}
                className="rounded border-zinc-400 accent-brand-accent"
              />
              {isBn ? 'শুধু আবেদনকৃত প্রতিষ্ঠান' : 'With applications only'}
            </label>
          </div>

          {instClassMatrix.rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12">
              <Building2 className={`h-8 w-8 mb-2 ${isDark ? "text-zinc-600" : "text-zinc-300"}`} />
              <p className={`text-sm font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {isBn ? 'কোনো প্রতিষ্ঠান পাওয়া যায়নি' : 'No institutions found'}
              </p>
            </div>
          ) : (
            <Table className="whitespace-nowrap">
              <TableHeader>
                <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                  <TableHead className={`w-12 text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ক্রমিক' : 'SN'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'প্রতিষ্ঠান' : 'Institution'}</TableHead>
                  {classColumns.map((cls) => (
                    <TableHead key={cls} className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                      {cls}
                    </TableHead>
                  ))}
                  <TableHead className={`text-[10px] font-semibold uppercase tracking-wider text-center ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                    {isBn ? 'মোট' : 'Total'}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {instClassMatrix.rows.map((row, idx) => (
                  <TableRow key={row.institution.id} className={isDark ? 'border-white/[0.04] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50/60'}>
                    <TableCell className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>{idx + 1}</TableCell>
                    <TableCell>
                      <Link href={`/super-admin/institutions/${row.institution.id}`} className="group block">
                        <p className={`text-sm font-medium group-hover:text-brand-accent transition-colors ${isDark ? 'text-zinc-100' : 'text-zinc-800'}`}>
                          {row.displayName}
                        </p>
                        {row.institution.code && (
                          <p className={`text-[10px] font-mono ${isDark ? 'text-zinc-500' : 'text-zinc-400'}`}>
                            {row.institution.code}
                          </p>
                        )}
                      </Link>
                    </TableCell>
                    {classColumns.map((cls) => {
                      const count = row.byClass[cls] || 0;
                      return (
                        <TableCell key={cls} className="text-center">
                          {count > 0 ? (
                            <span className={`inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded text-[11px] font-semibold ${isDark ? 'bg-white/[0.07] text-zinc-100' : 'bg-zinc-100 text-zinc-800'}`}>
                              {count}
                            </span>
                          ) : (
                            <span className={`text-[11px] ${isDark ? 'text-zinc-700' : 'text-zinc-300'}`}>0</span>
                          )}
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-center">
                      <span className={`inline-flex items-center justify-center min-w-[32px] px-2 py-0.5 rounded text-[11px] font-bold ${row.total > 0 ? 'bg-brand-accent-soft text-brand-accent' : (isDark ? 'bg-white/[0.04] text-zinc-500' : 'bg-zinc-100 text-zinc-400')}`}>
                        {row.total}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
                {/* Grand Total Row */}
                <TableRow className={isDark ? 'border-t border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.03]' : 'border-t border-zinc-200 bg-zinc-50 hover:bg-zinc-50'}>
                  <TableCell />
                  <TableCell className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-white' : 'text-zinc-900'}`}>
                    {isBn ? `সর্বমোট (${instClassMatrix.rows.length}টি প্রতিষ্ঠান)` : `Grand Total (${instClassMatrix.rows.length} institutions)`}
                  </TableCell>
                  {classColumns.map((cls) => (
                    <TableCell key={cls} className={`text-center text-xs font-bold ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                      {instClassMatrix.columnTotals[cls] || 0}
                    </TableCell>
                  ))}
                  <TableCell className="text-center">
                    <span className="inline-flex items-center justify-center min-w-[36px] px-2.5 py-0.5 rounded text-xs font-bold bg-brand-accent text-brand-accent-fg">
                      {instClassMatrix.grandTotal}
                    </span>
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Students */}
          <div className={`${card} p-5`}>
            <div className="flex items-center gap-2 mb-4">
              <Users className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'শিক্ষার্থী পরিসংখ্যান' : 'Student Statistics'}</h3>
            </div>
            <div className="space-y-3">
              {[
                { label: isBn ? 'মোট শিক্ষার্থী' : 'Total Students', value: totalStudents },
                { label: isBn ? 'পুরুষ' : 'Male', value: maleStudents },
                { label: isBn ? 'মহিলা' : 'Female', value: femaleStudents },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between">
                  <span className={`text-[11px] ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{item.label}</span>
                  <span className={`text-sm font-bold ${isDark ? "text-white" : "text-zinc-900"}`}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Institutions */}
          <div className={`${card} p-5`}>
            <div className="flex items-center gap-2 mb-4">
              <Building2 className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'প্রতিষ্ঠান পরিসংখ্যান' : 'Institution Statistics'}</h3>
            </div>
            <div className="space-y-3">
              {[
                { label: isBn ? 'মোট প্রতিষ্ঠান' : 'Total Institutions', value: totalInstitutions },
                { label: isBn ? 'সক্রিয়' : 'Active', value: activeInstitutions },
                { label: isBn ? 'অপেক্ষমাণ' : 'Pending', value: pendingInstitutions },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between">
                  <span className={`text-[11px] ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{item.label}</span>
                  <span className={`text-sm font-bold ${isDark ? "text-white" : "text-zinc-900"}`}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Exams */}
          <div className={`${card} p-5`}>
            <div className="flex items-center gap-2 mb-4">
              <Trophy className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'পরীক্ষা সারসংক্ষেপ' : 'Exam Summary'}</h3>
            </div>
            <div className="space-y-3">
              {[
                { label: isBn ? 'মোট পরীক্ষা' : 'Total Exams', value: totalExams },
                { label: isBn ? 'খোলা' : 'Open', value: openExams },
                { label: isBn ? 'সম্পন্ন' : 'Completed', value: completedExams },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between">
                  <span className={`text-[11px] ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{item.label}</span>
                  <span className={`text-sm font-bold ${isDark ? "text-white" : "text-zinc-900"}`}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Results */}
          <div className={`${card} p-5`}>
            <div className="flex items-center gap-2 mb-4">
              <BarChart3 className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'ফলাফল সারসংক্ষেপ' : 'Results Summary'}</h3>
            </div>
            <div className="space-y-3">
              {[
                { label: isBn ? 'মোট ফলাফল' : 'Total Results', value: totalResults },
                { label: isBn ? 'প্রকাশিত' : 'Published', value: publishedResults },
                { label: isBn ? 'অনুমোদিত' : 'Approved', value: approvedResults },
              ].map((item) => (
                <div key={item.label} className="flex items-center justify-between">
                  <span className={`text-[11px] ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{item.label}</span>
                  <span className={`text-sm font-bold ${isDark ? "text-white" : "text-zinc-900"}`}>{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <PdfExportModal
        open={showPdfModal}
        onClose={() => setShowPdfModal(false)}
        title={pdfTitle}
        subtitle={pdfSubtitle}
        columns={pdfColumns}
        data={pdfData}
        hasSummaryRow={instClassMatrix.rows.length > 0}
      />
    </div>
  );
}

function ReportsSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-zinc-200 border border-zinc-300 shadow-sm";
  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-12 mb-6`} />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className={`${card} rounded-md h-48`} />
          ))}
        </div>
      </div>
    </div>
  );
}
