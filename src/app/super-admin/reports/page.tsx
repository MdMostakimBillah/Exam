"use client";
import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pagination } from "@/components/ui/pagination";
import { PdfExportModal, type CustomPdfColumn, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { useExams } from "@/lib/storage/exams";
import { useStudents, useStudentPhotos } from "@/lib/storage/students";
import { useInstitutions, useInstitutionName } from "@/lib/storage/institutions";
import { useExamCenters } from "@/lib/storage/exam-centers";
import { useResults } from "@/lib/storage/results";
import { useClasses } from "@/lib/storage/classes";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useAllRegistrations, useRegistrationClassCounts, normalizeRegistrationStatus } from "@/lib/storage/registrations";
import { useBranding, BRANDING_DEFAULTS } from "@/lib/storage/branding";
import { accentPalette } from "@/lib/utils/generate-pdf";
import { downloadExcel, type ExcelColumn } from "@/lib/utils/export-excel";
import {
  UNASSIGNED_CENTER_FILTER,
  getOrderedClassColumns,
  buildInstitutionClassMatrix,
  buildMatrixPdfColumns,
  buildMatrixPdfRows,
  buildCenterWisePdfSections,
  buildAttendanceRows,
  buildAttendancePdfColumns,
  buildAttendancePdfRows,
  buildCenterAttendancePdfSections,
  type AttendanceSortMode,
} from "@/lib/reports/center-class-report";
import { BarChart3, Users, Building2, Trophy, Search, Download, FileDown, GraduationCap, Eye, Loader2, School, Plus, X, ClipboardCheck } from "lucide-react";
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
  const [activeReportTab, setActiveReportTab] = useState<"summary" | "attendance">("summary");
  const [examFilter, setExamFilter] = useState("");
  const [centerFilter, setCenterFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [instSearch, setInstSearch] = useState("");
  const [onlyWithApps, setOnlyWithApps] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingCenterWisePdf, setDownloadingCenterWisePdf] = useState(false);
  const [customPdfColumns, setCustomPdfColumns] = useState<CustomPdfColumn[]>([]);
  const [showAddColBar, setShowAddColBar] = useState(false);
  const [quickColHeader, setQuickColHeader] = useState("");
  const [quickColDefault, setQuickColDefault] = useState("");

  // Attendance & Signature Sheet state
  const [attCenterFilter, setAttCenterFilter] = useState("");
  const [attClassFilter, setAttClassFilter] = useState("");
  const [attExamFilter, setAttExamFilter] = useState("");
  const [attInstFilter, setAttInstFilter] = useState("");
  const [attStatusFilter, setAttStatusFilter] = useState("");
  const [attSort, setAttSort] = useState<AttendanceSortMode>("roll");
  const [attSearch, setAttSearch] = useState("");
  const [attPage, setAttPage] = useState(1);
  const attPageSize = 30;
  const [attCustomCols, setAttCustomCols] = useState<CustomPdfColumn[]>([
    { key: "custom_signature_default", header: "Signature", defaultValue: "", minCellWidth: 34 },
  ]);
  const [attNewColHeader, setAttNewColHeader] = useState("");
  const [attNewColDefault, setAttNewColDefault] = useState("");
  const [showAttPdfModal, setShowAttPdfModal] = useState(false);
  const [downloadingAttPdf, setDownloadingAttPdf] = useState(false);
  const [downloadingAttCenterWisePdf, setDownloadingAttCenterWisePdf] = useState(false);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      const centerParam = params.get("center");
      const examParam = params.get("exam");
      const classParam = params.get("class");
      if (tabParam === "attendance") setActiveReportTab("attendance");
      if (centerParam) {
        setCenterFilter(centerParam);
        setAttCenterFilter(centerParam);
      }
      if (examParam) {
        setExamFilter(examParam);
        setAttExamFilter(examParam);
      }
      if (classParam) setAttClassFilter(classParam);
    }
  }, []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id;
  const { data: branding } = useBranding();
  const { data: exams = [], isFetching: examsFetching } = useExams(sessionId);
  const { data: students = [] } = useStudents(sessionId);
  const { data: institutions = [] } = useInstitutions();
  const { data: examCenters = [], isFetching: centersFetching } = useExamCenters(sessionId);
  const { data: allResults = [] } = useResults(sessionId);
  const { data: allClasses = [] } = useClasses();
  const { data: regClassRows = [], isFetching: regCountsFetching } = useRegistrationClassCounts(sessionId);
  const { data: allRegistrations = [], isFetching: attRegsFetching } = useAllRegistrations(
    sessionId,
    activeReportTab === "attendance"
  );

  const isFetching = examsFetching || regCountsFetching || centersFetching || (activeReportTab === "attendance" && attRegsFetching);
  const examCenterMap = useMemo(() => new Map(examCenters.map((c) => [c.id, c])), [examCenters]);
  const selectedCenter = useMemo(
    () => (centerFilter && centerFilter !== UNASSIGNED_CENTER_FILTER ? examCenterMap.get(centerFilter) : undefined),
    [centerFilter, examCenterMap]
  );

  // Count institutions per exam center for filter labels
  const centerInstCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;
    for (const inst of institutions) {
      if (inst.examCenterId && examCenterMap.has(inst.examCenterId)) {
        counts.set(inst.examCenterId, (counts.get(inst.examCenterId) || 0) + 1);
      } else {
        unassigned += 1;
      }
    }
    return { counts, unassigned };
  }, [institutions, examCenterMap]);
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
  const classColumns = useMemo(
    () => getOrderedClassColumns(allClasses, filteredRegRows),
    [allClasses, filteredRegRows]
  );

  // Aggregate counts: institutionId -> (className -> count)
  const instClassMatrix = useMemo(
    () =>
      buildInstitutionClassMatrix({
        institutions,
        regRows: filteredRegRows,
        classColumns,
        examCenterMap,
        getInstitutionName: instName,
        centerFilter,
        search: instSearch,
        onlyWithApps,
      }),
    [filteredRegRows, institutions, instName, classColumns, examCenterMap, centerFilter, instSearch, onlyWithApps]
  );

  const excelColumns: ExcelColumn[] = useMemo(() => [
    { header: isBn ? 'ক্রমিক' : 'SN', key: 'sn', width: 7 },
    { header: isBn ? 'প্রতিষ্ঠান' : 'Institution', key: 'institution', width: 32 },
    { header: isBn ? 'কোড' : 'Code', key: 'code', width: 12 },
    { header: isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Center', key: 'center', width: 26 },
    ...classColumns.map((c) => ({ header: c, key: `cls_${c}`, width: 12 })),
    { header: isBn ? 'মোট' : 'Total', key: 'total', width: 12 },
    ...customPdfColumns.map((c) => ({ header: c.header, key: c.key, width: 18 })),
  ], [isBn, classColumns, customPdfColumns]);

  const handleExportExcel = () => {
    if (instClassMatrix.rows.length === 0) return;
    const rows = instClassMatrix.rows.map((row, idx) => {
      const record: Record<string, string | number> = {
        sn: idx + 1,
        institution: row.displayName,
        code: row.institution.code || '-',
        center: row.centerName || '-',
        total: row.total,
      };
      for (const cls of classColumns) {
        record[`cls_${cls}`] = row.byClass[cls] || 0;
      }
      for (const col of customPdfColumns) {
        record[col.key] = col.defaultValue;
      }
      return record;
    });
    const totalRecord: Record<string, string | number> = {
      sn: '',
      institution: isBn ? 'সর্বমোট' : 'Grand Total',
      code: '',
      center: '',
      total: instClassMatrix.grandTotal,
    };
    for (const cls of classColumns) {
      totalRecord[`cls_${cls}`] = instClassMatrix.columnTotals[cls] || 0;
    }
    for (const col of customPdfColumns) {
      totalRecord[col.key] = '';
    }
    rows.push(totalRecord);
    const centerSlug = selectedCenter
      ? `-${selectedCenter.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
      : '';
    downloadExcel({
      filename: `institution-class-applications${centerSlug}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: isBn ? 'প্রতিষ্ঠান-শ্রেণী' : 'Class-wise Applications',
      columns: excelColumns,
      rows,
    });
  };

  const pdfColumns: PdfColumn[] = useMemo(
    () =>
      buildMatrixPdfColumns({
        classColumns,
        isBn,
        includeCenterColumn: true,
        centerColumnVisibleByDefault: !selectedCenter,
        includeCodeColumn: true,
      }),
    [isBn, classColumns, selectedCenter]
  );

  const pdfData = useMemo(
    () =>
      buildMatrixPdfRows({
        matrix: instClassMatrix,
        classColumns,
        isBn,
      }),
    [instClassMatrix, classColumns, isBn]
  );

  const pdfTitle = useMemo(() => {
    if (selectedCenter) {
      return isBn
        ? `${selectedCenter.name} — প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন`
        : `${selectedCenter.name} — Class-wise Student Report`;
    }
    if (centerFilter === UNASSIGNED_CENTER_FILTER) {
      return isBn
        ? 'কেন্দ্রবিহীন প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন'
        : 'Unassigned Institutions — Class-wise Report';
    }
    return isBn ? 'প্রতিষ্ঠান ও শ্রেণীভিত্তিক আবেদন' : 'Institution Class-wise Applications';
  }, [selectedCenter, centerFilter, isBn]);

  const baseSubtitleParts = useMemo(() => {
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
    return parts;
  }, [currentSession?.name, examFilter, exams, statusFilter, isBn]);

  const pdfSubtitle = useMemo(() => {
    const parts = [...baseSubtitleParts];
    if (selectedCenter) {
      const label = selectedCenter.address
        ? `${selectedCenter.name} (${selectedCenter.address})`
        : selectedCenter.name;
      parts.push(isBn ? `কেন্দ্র: ${label}` : `Center: ${label}`);
    } else if (centerFilter === UNASSIGNED_CENTER_FILTER) {
      parts.push(isBn ? 'কেন্দ্র: নির্ধারিত নয়' : 'Center: Unassigned');
    }
    return parts.join('  |  ');
  }, [baseSubtitleParts, selectedCenter, centerFilter, isBn]);

  const handleAddQuickColumn = () => {
    const header = quickColHeader.trim();
    if (!header) return;
    setCustomPdfColumns((prev) => [
      ...prev,
      {
        key: `custom_${Date.now()}_${prev.length + 1}`,
        header,
        defaultValue: quickColDefault.trim(),
      },
    ]);
    setQuickColHeader("");
    setQuickColDefault("");
  };

  const handleDownloadOnePdf = async () => {
    if (instClassMatrix.rows.length === 0 || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const brand = { ...BRANDING_DEFAULTS, ...(branding ?? {}) };
      const pal = accentPalette((branding?.accentColor || "").trim());
      const companyName = (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
      const companySubtitle = isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন");
      const activeCols = [
        ...pdfColumns.filter((c) => c.visible !== false),
        ...customPdfColumns.map((c) => ({ header: c.header, key: c.key })),
      ];
      const rowsWithCustom = buildMatrixPdfRows({
        matrix: instClassMatrix,
        classColumns,
        isBn,
        customColumns: customPdfColumns,
      });
      const { generatePdf } = await import("@/lib/utils/generate-pdf");
      await generatePdf({
        title: pdfTitle,
        subtitle: pdfSubtitle,
        columns: activeCols.map((c) => ({ header: c.header, key: c.key })),
        data: rowsWithCustom,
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

  const handleDownloadCenterWisePdf = async () => {
    if (instClassMatrix.rows.length === 0 || downloadingCenterWisePdf) return;
    const sections = buildCenterWisePdfSections({
      centers: examCenters,
      matrix: instClassMatrix,
      classColumns,
      isBn,
      baseSubtitleParts,
      customColumns: customPdfColumns,
      includeUnassigned: true,
    });
    if (sections.length === 0) return;

    setDownloadingCenterWisePdf(true);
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
        fileName: `center-wise-class-report_${new Date().toISOString().slice(0, 10)}`,
      });
    } finally {
      setDownloadingCenterWisePdf(false);
    }
  };

  // ---- Attendance & Signature Sheet computations ----
  const attSelectedCenter = useMemo(
    () => (attCenterFilter && attCenterFilter !== UNASSIGNED_CENTER_FILTER ? examCenterMap.get(attCenterFilter) : undefined),
    [attCenterFilter, examCenterMap]
  );

  // All class names for the Attendance class dropdown (active classes + registration classes)
  const attClassOptions = useMemo(() => {
    const names = new Set<string>(classColumns);
    for (const r of allRegistrations) {
      if (r.className) names.add(r.className.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [classColumns, allRegistrations]);

  // Institutions dropdown scoped to the selected Exam Center
  const attInstitutionOptions = useMemo(() => {
    return institutions
      .filter((inst) => {
        if (attCenterFilter === UNASSIGNED_CENTER_FILTER) return !inst.examCenterId;
        if (attCenterFilter) return inst.examCenterId === attCenterFilter;
        return true;
      })
      .map((inst) => ({ id: inst.id, name: instName(inst.name, inst.id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [institutions, attCenterFilter, instName]);

  // Clear institution filter if the center changed and that institution isn't in the new center
  useEffect(() => {
    if (attInstFilter && !attInstitutionOptions.some((i) => i.id === attInstFilter)) {
      setAttInstFilter("");
    }
  }, [attInstFilter, attInstitutionOptions]);

  useEffect(() => {
    setAttPage(1);
  }, [attCenterFilter, attClassFilter, attExamFilter, attInstFilter, attStatusFilter, attSort, attSearch, attPageSize]);

  const attRows = useMemo(
    () =>
      buildAttendanceRows({
        registrations: allRegistrations,
        students,
        institutions,
        examCenterMap,
        getInstitutionName: instName,
        centerFilter: attCenterFilter,
        classFilter: attClassFilter,
        examFilter: attExamFilter,
        institutionFilter: attInstFilter,
        statusFilter: attStatusFilter,
        search: attSearch,
        sortBy: attSort,
      }),
    [
      allRegistrations,
      students,
      institutions,
      examCenterMap,
      instName,
      attCenterFilter,
      attClassFilter,
      attExamFilter,
      attInstFilter,
      attStatusFilter,
      attSearch,
      attSort,
    ]
  );

  const attTotalPages = Math.max(1, Math.ceil(attRows.length / attPageSize));
  const safeAttPage = Math.min(Math.max(1, attPage), attTotalPages);
  const paginatedAttRows = useMemo(() => {
    const start = (safeAttPage - 1) * attPageSize;
    return attRows.slice(start, start + attPageSize);
  }, [attRows, safeAttPage, attPageSize]);

  // Fetch student photos lazily ONLY when PDF Preview modal is opened for Attendance
  const attPhotoStudentIds = useMemo(
    () => (showAttPdfModal ? attRows.map((r) => r.studentId) : []),
    [showAttPdfModal, attRows]
  );
  const { data: attPhotoMap = {}, isFetching: isAttPhotosFetching } = useStudentPhotos(attPhotoStudentIds);

  // Subjects available on the selected exam (filtered by selected class if matched)
  const attExamSubjectNames = useMemo(() => {
    if (!attExamFilter) return [];
    const exam = exams.find((e) => e.id === attExamFilter);
    if (!exam || !Array.isArray(exam.subjects)) return [];
    const selectedClassObj = attClassFilter
      ? allClasses.find((c) => c.name.trim().toLowerCase() === attClassFilter.trim().toLowerCase())
      : undefined;
    const filteredSubs = selectedClassObj
      ? exam.subjects.filter((s) => !s.classId || s.classId === selectedClassObj.id)
      : exam.subjects;
    const seen = new Set<string>();
    const names: string[] = [];
    for (const s of filteredSubs) {
      const n = (s.name || "").trim();
      if (n && !seen.has(n.toLowerCase())) {
        seen.add(n.toLowerCase());
        names.push(n);
      }
    }
    return names;
  }, [attExamFilter, exams, attClassFilter, allClasses]);

  const handleAddAttColumn = (headerText?: string, defaultVal = "", minWidth = 32) => {
    const raw = (headerText ?? attNewColHeader).trim();
    if (!raw) return;
    setAttCustomCols((prev) => [
      ...prev,
      {
        key: `custom_${Date.now()}_${prev.length + 1}`,
        header: raw,
        defaultValue: headerText !== undefined ? defaultVal : attNewColDefault.trim(),
        minCellWidth: minWidth,
      },
    ]);
    if (headerText === undefined) {
      setAttNewColHeader("");
      setAttNewColDefault("");
    }
  };

  const handleAddNextSignatureCol = () => {
    const sigBase = isBn ? "স্বাক্ষর" : "Signature";
    const existingCount = attCustomCols.filter((c) =>
      c.header.toLowerCase().startsWith(sigBase.toLowerCase()) ||
      c.header.toLowerCase().startsWith("signature")
    ).length;
    const label = existingCount === 0 ? sigBase : `${sigBase} ${existingCount + 1}`;
    handleAddAttColumn(label, "", 34);
  };

  const handleAddExamSubjectCols = () => {
    if (attExamSubjectNames.length === 0) return;
    setAttCustomCols((prev) => {
      const existingHeaders = new Set(prev.map((c) => c.header.trim().toLowerCase()));
      const additions: CustomPdfColumn[] = [];
      let seq = prev.length + 1;
      for (const name of attExamSubjectNames) {
        if (existingHeaders.has(name.toLowerCase())) continue;
        additions.push({
          key: `custom_${Date.now()}_${seq++}`,
          header: name,
          defaultValue: "",
          minCellWidth: 26,
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  };

  const attPdfColumns: PdfColumn[] = useMemo(
    () =>
      buildAttendancePdfColumns({
        isBn,
        showClassCol: !attClassFilter,
        showCenterCol: !attSelectedCenter,
      }),
    [isBn, attClassFilter, attSelectedCenter]
  );

  const attPdfData = useMemo(
    () =>
      buildAttendancePdfRows({
        rows: attRows,
        photoMap: attPhotoMap,
      }),
    [attRows, attPhotoMap]
  );

  const attPdfTitle = useMemo(() => {
    const centerPart = attSelectedCenter
      ? attSelectedCenter.name
      : attCenterFilter === UNASSIGNED_CENTER_FILTER
        ? (isBn ? "কেন্দ্রবিহীন" : "Unassigned Center")
        : (isBn ? "সকল পরীক্ষা কেন্দ্র" : "All Exam Centers");
    const classPart = attClassFilter ? ` (${attClassFilter})` : "";
    return isBn
      ? `${centerPart}${classPart} — উপস্থিতি ও স্বাক্ষর শীট`
      : `${centerPart}${classPart} — Attendance & Signature Sheet`;
  }, [attSelectedCenter, attCenterFilter, attClassFilter, isBn]);

  const attBaseSubtitleParts = useMemo(() => {
    const parts: string[] = [];
    if (currentSession?.name) {
      parts.push(isBn ? `সেশন: ${currentSession.name}` : `Session: ${currentSession.name}`);
    }
    const examName = attExamFilter ? exams.find((e) => e.id === attExamFilter)?.name : undefined;
    parts.push(isBn ? `পরীক্ষা: ${examName || "সব পরীক্ষা"}` : `Exam: ${examName || "All Exams"}`);
    if (attClassFilter) {
      parts.push(isBn ? `শ্রেণী: ${attClassFilter}` : `Class: ${attClassFilter}`);
    }
    if (attStatusFilter) {
      parts.push(isBn ? `স্ট্যাটাস: ${attStatusFilter}` : `Status: ${attStatusFilter}`);
    }
    return parts;
  }, [currentSession?.name, attExamFilter, exams, attClassFilter, attStatusFilter, isBn]);

  const attPdfSubtitle = useMemo(() => {
    const parts = [...attBaseSubtitleParts];
    if (attSelectedCenter) {
      const label = attSelectedCenter.address
        ? `${attSelectedCenter.name} (${attSelectedCenter.address})`
        : attSelectedCenter.name;
      parts.push(isBn ? `কেন্দ্র: ${label}` : `Center: ${label}`);
    } else if (attCenterFilter === UNASSIGNED_CENTER_FILTER) {
      parts.push(isBn ? "কেন্দ্র: নির্ধারিত নয়" : "Center: Unassigned");
    }
    if (attInstFilter) {
      const instObj = institutions.find((i) => i.id === attInstFilter);
      if (instObj) {
        parts.push(isBn ? `প্রতিষ্ঠান: ${instName(instObj.name, instObj.id)}` : `Institution: ${instName(instObj.name, instObj.id)}`);
      }
    }
    return parts.join("  |  ");
  }, [attBaseSubtitleParts, attSelectedCenter, attCenterFilter, attInstFilter, institutions, instName, isBn]);

  const attDefaultOrientation: "portrait" | "landscape" =
    attPdfColumns.filter((c) => c.visible !== false).length + attCustomCols.length <= 6
      ? "portrait"
      : "landscape";

  const handleExportAttendanceExcel = () => {
    if (attRows.length === 0) return;
    const cols: ExcelColumn[] = [
      { header: isBn ? "ক্রমিক" : "SN", key: "sn", width: 7 },
      { header: isBn ? "রোল নম্বর" : "Exam Roll", key: "roll", width: 14 },
      { header: isBn ? "রেজি. নম্বর" : "Reg. Number", key: "regNumber", width: 16 },
      { header: isBn ? "শিক্ষার্থীর নাম" : "Student Name", key: "name", width: 28 },
      { header: isBn ? "প্রতিষ্ঠান" : "Institution", key: "institution", width: 30 },
      { header: isBn ? "শ্রেণী" : "Class", key: "class", width: 12 },
      { header: isBn ? "পরীক্ষা কেন্দ্র" : "Exam Center", key: "center", width: 24 },
      ...attCustomCols.map((c) => ({ header: c.header, key: c.key, width: 22 })),
    ];
    const rows = attRows.map((r, idx) => {
      const rec: Record<string, string | number> = {
        sn: idx + 1,
        roll: r.examRoll || "-",
        regNumber: r.registrationNumber || "-",
        name: r.studentName || "-",
        institution: r.institutionName || "-",
        class: r.className || "-",
        center: r.centerName || "-",
      };
      for (const col of attCustomCols) {
        rec[col.key] = col.defaultValue;
      }
      return rec;
    });
    const centerSlug = attSelectedCenter
      ? `-${attSelectedCenter.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
      : "";
    const classSlug = attClassFilter
      ? `-${attClassFilter.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
      : "";
    downloadExcel({
      filename: `attendance-sheet${centerSlug}${classSlug}-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: isBn ? "উপস্থিতি শীট" : "Attendance Sheet",
      columns: cols,
      rows,
    });
  };

  const handleDownloadAttendancePdf = async () => {
    if (attRows.length === 0 || downloadingAttPdf) return;
    setDownloadingAttPdf(true);
    try {
      const brand = { ...BRANDING_DEFAULTS, ...(branding ?? {}) };
      const pal = accentPalette((branding?.accentColor || "").trim());
      const companyName = (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
      const companySubtitle = isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন");
      const activeCols = [
        ...attPdfColumns.filter((c) => c.visible !== false).map((c) => ({ header: c.header, key: c.key })),
        ...attCustomCols.map((c) => ({
          header: c.header,
          key: c.key,
          minCellWidth: c.minCellWidth ?? 30,
        })),
      ];
      const rows = buildAttendancePdfRows({
        rows: attRows,
        customColumns: attCustomCols,
      });
      const centerSlug = attSelectedCenter
        ? `-${attSelectedCenter.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
        : "";
      const classSlug = attClassFilter
        ? `-${attClassFilter.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
        : "";
      const { generatePdf } = await import("@/lib/utils/generate-pdf");
      await generatePdf({
        title: attPdfTitle,
        subtitle: attPdfSubtitle,
        columns: activeCols,
        data: rows,
        orientation: attDefaultOrientation,
        companyName,
        companySubtitle,
        logo: brand.brandLogo || "",
        logoText: brand.brandShort || "BMA",
        accent: pal.hex,
        watermark: branding?.brandWatermark || undefined,
        watermarkText: branding?.brandShort || undefined,
        minRowHeight: 11,
        fileName: `attendance-signature${centerSlug}${classSlug}_${new Date().toISOString().slice(0, 10)}`,
      });
    } finally {
      setDownloadingAttPdf(false);
    }
  };

  const handleDownloadCenterWiseAttPdf = async () => {
    if (attRows.length === 0 || downloadingAttCenterWisePdf) return;
    const sections = buildCenterAttendancePdfSections({
      centers: examCenters,
      rows: attRows,
      classFilter: attClassFilter,
      isBn,
      baseSubtitleParts: attBaseSubtitleParts,
      customColumns: attCustomCols,
      includeUnassigned: true,
    });
    if (sections.length === 0) return;

    setDownloadingAttCenterWisePdf(true);
    try {
      const brand = { ...BRANDING_DEFAULTS, ...(branding ?? {}) };
      const pal = accentPalette((branding?.accentColor || "").trim());
      const companyName = (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
      const companySubtitle = isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন");
      const classSlug = attClassFilter
        ? `-${attClassFilter.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
        : "";
      const { generateMultiSectionPdf } = await import("@/lib/utils/generate-pdf");
      await generateMultiSectionPdf({
        sections,
        orientation: attDefaultOrientation,
        companyName,
        companySubtitle,
        logo: brand.brandLogo || "",
        logoText: brand.brandShort || "BMA",
        accent: pal.hex,
        watermark: branding?.brandWatermark || undefined,
        watermarkText: branding?.brandShort || undefined,
        minRowHeight: 11,
        fileName: `center-wise-attendance${classSlug}_${new Date().toISOString().slice(0, 10)}`,
      });
    } finally {
      setDownloadingAttCenterWisePdf(false);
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

        {/* Report Mode Tabs */}
        <div className={`inline-flex items-center gap-1 p-1 rounded-md mb-4 border ${isDark ? "bg-[#141416] border-white/[0.06]" : "bg-white border-zinc-200 shadow-sm"}`}>
          <button
            type="button"
            onClick={() => setActiveReportTab("summary")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded text-xs font-medium transition-colors ${
              activeReportTab === "summary"
                ? "bg-brand-accent text-brand-accent-fg"
                : isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
            }`}
          >
            <GraduationCap className="h-3.5 w-3.5" />
            {isBn ? "প্রতিষ্ঠান ও শ্রেণীভিত্তিক সংখ্যা" : "Class-wise Summary"}
          </button>
          <button
            type="button"
            onClick={() => setActiveReportTab("attendance")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded text-xs font-medium transition-colors ${
              activeReportTab === "attendance"
                ? "bg-brand-accent text-brand-accent-fg"
                : isDark
                  ? "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
                  : "text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100"
            }`}
          >
            <ClipboardCheck className="h-3.5 w-3.5" />
            {isBn ? "কেন্দ্রভিত্তিক উপস্থিতি ও স্বাক্ষর শীট" : "Center Attendance & Signature Sheet"}
          </button>
        </div>

        {/* Tab 1: Institution-wise Class Applications Matrix */}
        {activeReportTab === "summary" && (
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
                onClick={() => setShowAddColBar((v) => !v)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors ${showAddColBar || customPdfColumns.length > 0 ? "bg-brand-accent-soft text-brand-accent" : isDark ? "bg-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900 hover:bg-zinc-200"}`}
              >
                <Plus className="h-3.5 w-3.5" />
                {isBn ? 'কলাম যোগ' : 'Add Column'}
                {customPdfColumns.length > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-brand-accent text-brand-accent-fg">
                    {customPdfColumns.length}
                  </span>
                )}
              </button>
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
              {!centerFilter && examCenters.length > 0 && (
                <button
                  onClick={handleDownloadCenterWisePdf}
                  disabled={instClassMatrix.rows.length === 0 || downloadingCenterWisePdf}
                  title={isBn ? 'প্রতিটি পরীক্ষা কেন্দ্রের জন্য আলাদা পৃষ্ঠা সহ পিডিএফ ডাউনলোড' : 'Download one PDF with a separate section per exam center'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.08] text-zinc-100 hover:bg-white/[0.14]" : "bg-zinc-900 text-white hover:bg-zinc-800"}`}
                >
                  {downloadingCenterWisePdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <School className="h-3.5 w-3.5" />}
                  {isBn ? 'কেন্দ্রভিত্তিক পিডিএফ' : 'Center-wise PDF'}
                </button>
              )}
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

          {/* Quick Add Custom PDF Column Bar */}
          {(showAddColBar || customPdfColumns.length > 0) && (
            <div className={`px-5 py-3 border-b flex flex-col gap-2.5 ${isDark ? "border-white/[0.04] bg-white/[0.015]" : "border-zinc-100 bg-zinc-50/70"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-[11px] font-medium ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                  {isBn ? 'পিডিএফ/এক্সেলে নতুন কলাম যোগ করুন:' : 'Add new column for PDF/Excel:'}
                </span>
                <Input
                  value={quickColHeader}
                  onChange={(e) => setQuickColHeader(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddQuickColumn();
                    }
                  }}
                  placeholder={isBn ? 'কলামের নাম (যেমন: মন্তব্য, স্বাক্ষর)' : 'Column title (e.g. Remarks, Signature)'}
                  className={`w-52 h-8 text-xs ${inputCls}`}
                />
                <Input
                  value={quickColDefault}
                  onChange={(e) => setQuickColDefault(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddQuickColumn();
                    }
                  }}
                  placeholder={isBn ? 'ডিফল্ট মান (খালি রাখতে পারেন)' : 'Default text (optional)'}
                  className={`w-44 h-8 text-xs ${inputCls}`}
                />
                <button
                  type="button"
                  onClick={handleAddQuickColumn}
                  disabled={!quickColHeader.trim()}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" /> {isBn ? 'যোগ করুন' : 'Add'}
                </button>
              </div>
              {customPdfColumns.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {customPdfColumns.map((col) => (
                    <span
                      key={col.key}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium ${isDark ? "bg-white/[0.06] text-zinc-200 border border-white/[0.08]" : "bg-white text-zinc-700 border border-zinc-200"}`}
                    >
                      <span>{col.header}</span>
                      {col.defaultValue && (
                        <span className={`text-[10px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                          ({col.defaultValue})
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setCustomPdfColumns((prev) => prev.filter((c) => c.key !== col.key))}
                        className="opacity-70 hover:opacity-100"
                        title={isBn ? 'সরান' : 'Remove'}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Matrix Filters */}
          <div className={`px-5 py-3 border-b flex flex-col lg:flex-row lg:items-center gap-3 ${isDark ? "border-white/[0.04]" : "border-zinc-100"}`}>
            <div className="relative flex-1 min-w-[200px]">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "প্রতিষ্ঠানের নাম বা কোড দিয়ে অনুসন্ধান..." : "Search by institution name or code..."}
                value={instSearch}
                onChange={(e) => setInstSearch(e.target.value)}
                className={`pl-10 ${inputCls}`}
              />
            </div>
            <Select
              options={[
                { label: isBn ? 'সব পরীক্ষা কেন্দ্র' : 'All Exam Centers', value: '' },
                ...examCenters.map((c) => ({
                  label: `${c.name} (${centerInstCounts.counts.get(c.id) || 0})`,
                  value: c.id,
                })),
                ...(centerInstCounts.unassigned > 0
                  ? [{
                      label: isBn
                        ? `কেন্দ্র নির্ধারিত নয় (${centerInstCounts.unassigned})`
                        : `Unassigned (${centerInstCounts.unassigned})`,
                      value: UNASSIGNED_CENTER_FILTER,
                    }]
                  : []),
              ]}
              value={centerFilter}
              onChange={(e) => setCenterFilter(e.target.value)}
              className={`w-full lg:w-56 ${inputCls}`}
            />
            <Select
              options={[{ label: isBn ? 'সব পরীক্ষা' : 'All Exams', value: '' }, ...exams.map(e => ({ label: e.name, value: e.id }))]}
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className={`w-full lg:w-52 ${inputCls}`}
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
              className={`w-full lg:w-36 ${inputCls}`}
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
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'পরীক্ষা কেন্দ্র' : 'Exam Center'}</TableHead>
                  {classColumns.map((cls) => (
                    <TableHead key={cls} className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                      {cls}
                    </TableHead>
                  ))}
                  <TableHead className={`text-[10px] font-semibold uppercase tracking-wider text-center ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`}>
                    {isBn ? 'মোট' : 'Total'}
                  </TableHead>
                  {customPdfColumns.map((col) => (
                    <TableHead key={col.key} className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-brand-accent' : 'text-brand-accent'}`}>
                      {col.header}
                    </TableHead>
                  ))}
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
                    <TableCell className={`text-[11px] ${isDark ? 'text-zinc-300' : 'text-zinc-600'}`}>
                      {row.centerName ? (
                        <span className={`inline-flex items-center rounded px-2 py-0.5 text-[10px] font-medium ${isDark ? 'bg-white/[0.07] text-zinc-200' : 'bg-zinc-100 text-zinc-700'}`}>
                          {row.centerName}
                        </span>
                      ) : (
                        <span className={isDark ? 'text-zinc-600' : 'text-zinc-400'}>—</span>
                      )}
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
                    {customPdfColumns.map((col) => (
                      <TableCell key={col.key} className={`text-center text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>
                        {col.defaultValue || '—'}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {/* Grand Total Row */}
                <TableRow className={isDark ? 'border-t border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.03]' : 'border-t border-zinc-200 bg-zinc-50 hover:bg-zinc-50'}>
                  <TableCell />
                  <TableCell className={`text-xs font-bold uppercase tracking-wider ${isDark ? 'text-white' : 'text-zinc-900'}`}>
                    {isBn ? `সর্বমোট (${instClassMatrix.rows.length}টি প্রতিষ্ঠান)` : `Grand Total (${instClassMatrix.rows.length} institutions)`}
                  </TableCell>
                  <TableCell />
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
                  {customPdfColumns.map((col) => (
                    <TableCell key={col.key} />
                  ))}
                </TableRow>
              </TableBody>
            </Table>
          )}
        </div>
        )}

        {/* Tab 2: Exam Center Student Attendance & Signature Sheet */}
        {activeReportTab === "attendance" && (
        <div id="center-attendance" className={`${card} mb-6`}>
          <div className={`px-5 py-4 border-b flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center gap-2.5">
              <div className={`h-8 w-8 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <ClipboardCheck className={`h-4 w-4 ${iconColor}`} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? "পরীক্ষা কেন্দ্র শিক্ষার্থী উপস্থিতি ও স্বাক্ষর শীট" : "Exam Center Student Attendance & Signature Sheet"}
                  </h3>
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${isDark ? "bg-white/[0.06] text-zinc-300" : "bg-zinc-100 text-zinc-600"}`}>
                    {attRows.length} {isBn ? "জন শিক্ষার্থী" : "students"}
                  </span>
                </div>
                <p className={`text-[11px] mt-0.5 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                  {isBn
                    ? "কেন্দ্র ও শ্রেণী নির্বাচন করুন, স্বাক্ষরের কলাম যোগ করুন এবং উপস্থিতি পিডিএফ ডাউনলোড করুন"
                    : "Select an exam center and class, add signature column(s), and download the attendance PDF"}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={handleExportAttendanceExcel}
                disabled={attRows.length === 0}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900 hover:bg-zinc-200"}`}
              >
                <Download className="h-3.5 w-3.5" /> {isBn ? "এক্সেল" : "Excel"}
              </button>
              <button
                onClick={() => setShowAttPdfModal(true)}
                disabled={attRows.length === 0}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.06] text-zinc-300 hover:text-white hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:text-zinc-900 hover:bg-zinc-200"}`}
              >
                <Eye className="h-3.5 w-3.5" /> {isBn ? "পিডিএফ প্রিভিউ" : "PDF Preview"}
              </button>
              {!attCenterFilter && examCenters.length > 0 && (
                <button
                  onClick={handleDownloadCenterWiseAttPdf}
                  disabled={attRows.length === 0 || downloadingAttCenterWisePdf}
                  title={isBn ? "প্রতিটি কেন্দ্রের জন্য আলাদা পৃষ্ঠায় উপস্থিতি পিডিএফ" : "Download one PDF with a separate attendance sheet per exam center"}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${isDark ? "bg-white/[0.08] text-zinc-100 hover:bg-white/[0.14]" : "bg-zinc-900 text-white hover:bg-zinc-800"}`}
                >
                  {downloadingAttCenterWisePdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <School className="h-3.5 w-3.5" />}
                  {isBn ? "কেন্দ্রভিত্তিক পিডিএফ" : "Center-wise PDF"}
                </button>
              )}
              <button
                onClick={handleDownloadAttendancePdf}
                disabled={attRows.length === 0 || downloadingAttPdf}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {downloadingAttPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {isBn ? "ডাউনলোড পিডিএফ" : "Download PDF"}
              </button>
            </div>
          </div>

          {/* Attendance Filters */}
          <div className={`px-5 py-3 border-b grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5 ${isDark ? "border-white/[0.04]" : "border-zinc-100"}`}>
            <Select
              options={[
                { label: isBn ? "সব পরীক্ষা কেন্দ্র" : "All Exam Centers", value: "" },
                ...examCenters.map((c) => ({
                  label: `${c.name} (${centerInstCounts.counts.get(c.id) || 0})`,
                  value: c.id,
                })),
                ...(centerInstCounts.unassigned > 0
                  ? [{
                      label: isBn
                        ? `কেন্দ্র নির্ধারিত নয় (${centerInstCounts.unassigned})`
                        : `Unassigned (${centerInstCounts.unassigned})`,
                      value: UNASSIGNED_CENTER_FILTER,
                    }]
                  : []),
              ]}
              value={attCenterFilter}
              onChange={(e) => setAttCenterFilter(e.target.value)}
              className={inputCls}
            />
            <Select
              options={[
                { label: isBn ? "সব শ্রেণী" : "All Classes", value: "" },
                ...attClassOptions.map((c) => ({ label: c, value: c })),
              ]}
              value={attClassFilter}
              onChange={(e) => setAttClassFilter(e.target.value)}
              className={inputCls}
            />
            <Select
              options={[
                { label: isBn ? "সব পরীক্ষা" : "All Exams", value: "" },
                ...exams.map((e) => ({ label: e.name, value: e.id })),
              ]}
              value={attExamFilter}
              onChange={(e) => setAttExamFilter(e.target.value)}
              className={inputCls}
            />
            <Select
              options={[
                { label: isBn ? "সব প্রতিষ্ঠান" : "All Institutions", value: "" },
                ...attInstitutionOptions.map((i) => ({ label: i.name, value: i.id })),
              ]}
              value={attInstFilter}
              onChange={(e) => setAttInstFilter(e.target.value)}
              className={inputCls}
            />
            <Select
              options={[
                { label: isBn ? "সব স্ট্যাটাস" : "All Status", value: "" },
                { label: isBn ? "অনুমোদিত" : "Approved", value: "APPROVED" },
                { label: isBn ? "মুলতুবি" : "Pending", value: "PENDING" },
                { label: isBn ? "প্রত্যাখ্যাত" : "Rejected", value: "REJECTED" },
              ]}
              value={attStatusFilter}
              onChange={(e) => setAttStatusFilter(e.target.value)}
              className={inputCls}
            />
            <Select
              options={[
                { label: isBn ? "সাজানো: রোল নম্বর" : "Sort: Exam Roll", value: "roll" },
                { label: isBn ? "সাজানো: প্রতিষ্ঠান" : "Sort: Institution", value: "institution" },
              ]}
              value={attSort}
              onChange={(e) => setAttSort(e.target.value as AttendanceSortMode)}
              className={inputCls}
            />
            <div className="relative">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "নাম, রোল বা রেজি..." : "Name, roll, reg..."}
                value={attSearch}
                onChange={(e) => setAttSearch(e.target.value)}
                className={`pl-9 ${inputCls}`}
              />
            </div>
          </div>

          {/* Signature / Custom Column Builder */}
          <div className={`px-5 py-3 border-b flex flex-col gap-2.5 ${isDark ? "border-white/[0.04] bg-white/[0.015]" : "border-zinc-100 bg-zinc-50/70"}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-[11px] font-medium ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {isBn ? "স্বাক্ষর / কলাম যোগ করুন:" : "Signature / Extra Columns:"}
              </span>
              <button
                type="button"
                onClick={handleAddNextSignatureCol}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${isDark ? "border-white/[0.1] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100"}`}
              >
                <Plus className="h-3 w-3" /> {isBn ? "স্বাক্ষর কলাম" : "Add Signature"}
              </button>
              <button
                type="button"
                onClick={() => handleAddAttColumn(isBn ? "মন্তব্য" : "Remarks", "", 26)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${isDark ? "border-white/[0.1] bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]" : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100"}`}
              >
                <Plus className="h-3 w-3" /> {isBn ? "মন্তব্য" : "Remarks"}
              </button>
              {attExamSubjectNames.length > 0 && (
                <button
                  type="button"
                  onClick={handleAddExamSubjectCols}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-brand-accent-soft text-brand-accent hover:opacity-90 transition-colors"
                >
                  <Plus className="h-3 w-3" />
                  {isBn
                    ? `বিষয়সমূহ যোগ করুন (${attExamSubjectNames.length})`
                    : `Add Exam Subjects (${attExamSubjectNames.length})`}
                </button>
              )}
              <div className="flex flex-wrap items-center gap-1.5 ml-auto">
                <Input
                  value={attNewColHeader}
                  onChange={(e) => setAttNewColHeader(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddAttColumn();
                    }
                  }}
                  placeholder={isBn ? "নতুন কলাম (যেমন: তারিখ, কক্ষ)" : "Custom column (e.g. Paper 1, Room)"}
                  className={`w-48 h-8 text-xs ${inputCls}`}
                />
                <Input
                  value={attNewColDefault}
                  onChange={(e) => setAttNewColDefault(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddAttColumn();
                    }
                  }}
                  placeholder={isBn ? "ডিফল্ট মান (খালি)" : "Default text (blank)"}
                  className={`w-36 h-8 text-xs ${inputCls}`}
                />
                <button
                  type="button"
                  onClick={() => handleAddAttColumn()}
                  disabled={!attNewColHeader.trim()}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" /> {isBn ? "যোগ" : "Add"}
                </button>
              </div>
            </div>
            {attCustomCols.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {attCustomCols.map((col) => (
                  <span
                    key={col.key}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium ${isDark ? "bg-brand-accent-soft text-brand-accent border border-white/[0.08]" : "bg-brand-accent-soft text-brand-accent border border-zinc-200"}`}
                  >
                    <span>{col.header}</span>
                    {col.defaultValue && (
                      <span className="text-[10px] opacity-80">({col.defaultValue})</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setAttCustomCols((prev) => prev.filter((c) => c.key !== col.key))}
                      className="opacity-75 hover:opacity-100"
                      title={isBn ? "সরান" : "Remove"}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {attRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12">
              <Users className={`h-8 w-8 mb-2 ${isDark ? "text-zinc-600" : "text-zinc-300"}`} />
              <p className={`text-sm font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {attRegsFetching
                  ? (isBn ? "শিক্ষার্থীর তথ্য লোড হচ্ছে..." : "Loading students...")
                  : (isBn ? "এই ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি" : "No students found for the selected filters")}
              </p>
            </div>
          ) : (
            <>
              <Table className="whitespace-nowrap">
                <TableHeader>
                  <TableRow className={isDark ? "border-white/[0.04] hover:bg-transparent" : "border-zinc-100 hover:bg-transparent"}>
                    <TableHead className={`w-12 text-[10px] font-medium uppercase tracking-wider ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "ক্রমিক" : "SN"}</TableHead>
                    <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "রোল নম্বর" : "Exam Roll"}</TableHead>
                    <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "রেজি. নম্বর" : "Reg. Number"}</TableHead>
                    <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "শিক্ষার্থীর নাম" : "Student Name"}</TableHead>
                    <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "প্রতিষ্ঠান" : "Institution"}</TableHead>
                    {!attClassFilter && (
                      <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "শ্রেণী" : "Class"}</TableHead>
                    )}
                    {!attSelectedCenter && (
                      <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{isBn ? "পরীক্ষা কেন্দ্র" : "Exam Center"}</TableHead>
                    )}
                    {attCustomCols.map((col) => (
                      <TableHead key={col.key} className="text-[10px] font-semibold uppercase tracking-wider text-center text-brand-accent min-w-[110px]">
                        {col.header}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedAttRows.map((row, idx) => (
                    <TableRow key={row.studentId} className={isDark ? "border-white/[0.04] hover:bg-white/[0.02]" : "border-zinc-100 hover:bg-zinc-50/60"}>
                      <TableCell className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                        {(safeAttPage - 1) * attPageSize + idx + 1}
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs font-semibold">
                        {row.examRoll ? (
                          <span className={`inline-flex items-center px-2 py-0.5 rounded ${isDark ? "bg-white/[0.07] text-zinc-100" : "bg-zinc-100 text-zinc-800"}`}>
                            {row.examRoll}
                          </span>
                        ) : (
                          <span className={isDark ? "text-zinc-600" : "text-zinc-400"}>-</span>
                        )}
                      </TableCell>
                      <TableCell className={`text-center font-mono text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                        {row.registrationNumber || "-"}
                      </TableCell>
                      <TableCell className={`text-sm font-medium ${isDark ? "text-zinc-100" : "text-zinc-800"}`}>
                        {row.studentName || "-"}
                      </TableCell>
                      <TableCell className={`text-xs ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                        {row.institutionName}
                      </TableCell>
                      {!attClassFilter && (
                        <TableCell className={`text-center text-xs ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                          {row.className || "-"}
                        </TableCell>
                      )}
                      {!attSelectedCenter && (
                        <TableCell className={`text-[11px] ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                          {row.centerName || <span className={isDark ? "text-zinc-600" : "text-zinc-400"}>—</span>}
                        </TableCell>
                      )}
                      {attCustomCols.map((col) => (
                        <TableCell key={col.key} className={`text-center text-[11px] border-l ${isDark ? "border-white/[0.04] text-zinc-500" : "border-zinc-100 text-zinc-400"}`}>
                          {col.defaultValue || ""}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {attTotalPages > 1 && (
                <div className={`px-5 border-t ${isDark ? "border-white/[0.04]" : "border-zinc-100"}`}>
                  <Pagination
                    currentPage={safeAttPage}
                    totalPages={attTotalPages}
                    onPageChange={setAttPage}
                  />
                </div>
              )}
            </>
          )}
        </div>
        )}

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
        customColumns={customPdfColumns}
        onCustomColumnsChange={setCustomPdfColumns}
      />

      <PdfExportModal
        open={showAttPdfModal}
        onClose={() => setShowAttPdfModal(false)}
        title={attPdfTitle}
        subtitle={attPdfSubtitle}
        columns={attPdfColumns}
        data={attPdfData}
        imageKey="photo"
        imageHeader={isBn ? "ছবি" : "Photo"}
        loading={isAttPhotosFetching}
        defaultOrientation={attDefaultOrientation}
        minRowHeight={11}
        customColumns={attCustomCols}
        onCustomColumnsChange={setAttCustomCols}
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
