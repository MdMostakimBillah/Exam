"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Select } from "@/components/ui/select";
import { Pagination } from "@/components/ui/pagination";
import { LoadingBar } from "@/components/ui/loading-bar";
import { useToast } from "@/components/ui/toast";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useInstitutions, useInstitutionName } from "@/lib/storage/institutions";
import { useExams } from "@/lib/storage/exams";
import { useClasses } from "@/lib/storage/classes";
import { downloadExcel } from "@/lib/utils/export-excel";
import {
  BULK_STUDENT_PHOTO_MAX_BYTES,
  compressImageToWebP,
  getBase64SizeInBytes,
} from "@/lib/utils/helpers";
import {
  type BulkStudentDraft,
  type BulkRowValidation,
  createEmptyBulkDraft,
  validateBulkRow,
  parseDelimitedText,
  parseXlsxBuffer,
  rowsToBulkDrafts,
  downloadBulkCsvTemplate,
  downloadBulkExcelTemplate,
} from "@/lib/bulk/bulk-student-import";
import {
  bulkRegisterStudents,
  fetchNextGlobalRegSeq,
  formatGlobalRegNumber,
  type BulkRegisterResult,
  type PreparedBulkItem,
} from "@/lib/bulk/bulk-register-service";
import {
  UserPlus,
  Upload,
  FileSpreadsheet,
  ClipboardPaste,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  Download,
  Sparkles,
  X,
  ImagePlus,
  Images,
} from "lucide-react";

const MAX_PHOTO_SOURCE_BYTES = 20 * 1024 * 1024;

function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif|svg)$/i.test(file.name);
}

function formatPhotoKb(dataUrl: string): string {
  const bytes = getBase64SizeInBytes(dataUrl);
  return `${Math.max(1, Math.round(bytes / 1000))}KB`;
}

type FilterMode = "all" | "valid" | "invalid";
const GRID_PAGE_SIZE = 25;

export default function BulkRegistrationPage() {
  const { theme } = useTheme();
  const { lang: language } = useLang();
  const { toast } = useToast();
  const qc = useQueryClient();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const bi = (bn: string, en: string) => (isBn ? bn : en);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id || "";
  const { data: institutions = [], isFetching: instFetching } = useInstitutions();
  const { data: exams = [], isFetching: examsFetching } = useExams(sessionId, 1, 100);
  const { data: classes = [] } = useClasses();
  const instName = useInstitutionName();

  const currentYear = String(new Date().getFullYear());
  const { data: nextRegSeq = 1 } = useQuery({
    queryKey: ["registrations", "next-number", currentYear],
    queryFn: () => fetchNextGlobalRegSeq(currentYear),
    staleTime: 15 * 1000,
  });

  // Defaults applied to rows missing explicit Institution or Class
  const [defaultInstitutionId, setDefaultInstitutionId] = useState("");
  const [selectedExamId, setSelectedExamId] = useState("");
  const [defaultClassName, setDefaultClassName] = useState("");
  const [initialStatus, setInitialStatus] = useState<"APPROVED" | "PENDING">("APPROVED");

  // Auto-select sensible initial exam & institution once loaded
  useEffect(() => {
    if (!selectedExamId && exams.length > 0) {
      const openExam = exams.find((e) => e.status === "OPEN") || exams[0];
      setSelectedExamId(openExam.id);
    }
  }, [exams, selectedExamId]);

  const sortedInstitutions = useMemo(() => {
    return [...institutions].sort((a, b) => {
      if (a.status === "ACTIVE" && b.status !== "ACTIVE") return -1;
      if (a.status !== "ACTIVE" && b.status === "ACTIVE") return 1;
      return instName(a.name, a.id).localeCompare(instName(b.name, b.id));
    });
  }, [institutions, instName]);

  const selectedExam = useMemo(
    () => exams.find((e) => e.id === selectedExamId),
    [exams, selectedExamId]
  );

  const knownClasses = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c.name]));
    const examClasses = selectedExam
      ? selectedExam.classes.map((id) => classById.get(id) || "").filter(Boolean)
      : [];
    const list = examClasses.length > 0 ? examClasses : classes.map((c) => c.name);
    return Array.from(new Set(list)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [classes, selectedExam]);

  // Staging grid rows (start with 5 blank rows ready for quick typing)
  const [rows, setRows] = useState<BulkStudentDraft[]>(() =>
    Array.from({ length: 5 }, () => createEmptyBulkDraft())
  );
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [currentPage, setCurrentPage] = useState(1);

  // Paste modal state
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  // Submission progress & results
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [resultSummary, setResultSummary] = useState<BulkRegisterResult | null>(null);
  const [bulkPhotoBusy, setBulkPhotoBusy] = useState(false);
  const [photoBusyKeys, setPhotoBusyKeys] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bulkPhotoInputRef = useRef<HTMLInputElement>(null);
  const rowPhotoInputRef = useRef<HTMLInputElement>(null);
  const rowPhotoTargetKeyRef = useRef<string | null>(null);

  const validatedRows = useMemo(() => {
    let validOffset = 0;
    return rows.map((draft, index) => {
      const hasAnyValue = Boolean(
        draft.studentName.trim() ||
          draft.studentNameBn.trim() ||
          draft.roll.trim() ||
          draft.fatherName.trim() ||
          draft.motherName.trim() ||
          draft.phone.trim() ||
          draft.address.trim() ||
          draft.dateOfBirth.trim() ||
          draft.photo
      );
      const validation: BulkRowValidation = validateBulkRow(draft, {
        institutions,
        defaultInstitutionId,
        knownClasses,
        defaultClassName,
        isBn,
      });
      const previewRegNumber =
        hasAnyValue && validation.valid
          ? formatGlobalRegNumber(currentYear, nextRegSeq + validOffset++)
          : "";
      return {
        rowNumber: index + 1,
        hasAnyValue,
        draft,
        validation,
        previewRegNumber,
      };
    });
  }, [rows, institutions, defaultInstitutionId, knownClasses, defaultClassName, isBn, currentYear, nextRegSeq]);

  const populatedRows = useMemo(
    () => validatedRows.filter((r) => r.hasAnyValue),
    [validatedRows]
  );
  const readyRows = useMemo(
    () => populatedRows.filter((r) => r.validation.valid),
    [populatedRows]
  );
  const invalidRows = useMemo(
    () => populatedRows.filter((r) => !r.validation.valid),
    [populatedRows]
  );

  const visibleRows = useMemo(() => {
    if (filterMode === "valid") return readyRows;
    if (filterMode === "invalid") return invalidRows;
    return validatedRows;
  }, [filterMode, validatedRows, readyRows, invalidRows]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterMode, rows.length]);

  const totalPages = Math.max(1, Math.ceil(visibleRows.length / GRID_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * GRID_PAGE_SIZE;
    return visibleRows.slice(start, start + GRID_PAGE_SIZE);
  }, [visibleRows, safePage]);

  const addRows = (count: number) => {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () =>
        createEmptyBulkDraft({ className: defaultClassName })
      ),
    ]);
  };

  const updateRowField = <K extends keyof BulkStudentDraft>(
    rowKey: string,
    field: K,
    value: BulkStudentDraft[K]
  ) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, [field]: value } : r)));
  };

  const removeRow = (rowKey: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.rowKey !== rowKey);
      return next.length > 0 ? next : [createEmptyBulkDraft()];
    });
  };

  const removeInvalidRows = () => {
    setRows((prev) => {
      const validKeys = new Set(readyRows.map((r) => r.draft.rowKey));
      const kept = prev.filter((r) => validKeys.has(r.rowKey));
      return kept.length > 0 ? kept : [createEmptyBulkDraft()];
    });
    setFilterMode("all");
  };

  const applyDefaultsToBlankRows = () => {
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        className: r.className.trim() ? r.className : defaultClassName,
        institutionHint: r.institutionHint.trim() ? r.institutionHint : "",
      }))
    );
    toast("info", bi("খালি সারিগুলোতে ডিফল্ট শ্রেণি ও প্রতিষ্ঠান প্রয়োগ হয়েছে", "Applied defaults to blank cells"));
  };

  const importMatrixIntoGrid = (matrix: string[][]) => {
    const imported = rowsToBulkDrafts(matrix, {
      className: defaultClassName,
    });
    if (imported.length === 0) {
      toast("error", bi("ফাইলে কোনো শিক্ষার্থীর তথ্য পাওয়া যায়নি", "No student rows found in file"));
      return;
    }
    setRows((prev) => {
      const hasEnteredData = prev.some((r) => r.studentName.trim() || r.fatherName.trim());
      return hasEnteredData ? [...prev, ...imported] : imported;
    });
    setFilterMode("all");
    toast(
      "success",
      bi(
        `${imported.length} জন শিক্ষার্থীর তথ্য লোড হয়েছে`,
        `Loaded ${imported.length} student row(s) for review`
      )
    );
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".xlsx")) {
        const buffer = await file.arrayBuffer();
        const matrix = parseXlsxBuffer(buffer);
        importMatrixIntoGrid(matrix);
      } else if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) {
        const text = await file.text();
        const matrix = parseDelimitedText(text);
        importMatrixIntoGrid(matrix);
      } else {
        toast("error", bi("শুধুমাত্র .csv বা .xlsx ফাইল আপলোড করুন", "Please upload a .csv or .xlsx file"));
      }
    } catch (err: any) {
      console.error("[bulk-import] parse failed:", err);
      toast("error", bi("ফাইলটি পড়া যায়নি। টেমপ্লেট ফরম্যাট ব্যবহার করুন।", "Could not read file. Use the CSV or Excel template."));
    }
  };

  const compressBulkStudentPhoto = async (file: File): Promise<string> => {
    if (!isImageFile(file)) {
      throw new Error("NOT_IMAGE");
    }
    if (file.size > MAX_PHOTO_SOURCE_BYTES) {
      throw new Error("TOO_LARGE");
    }
    return compressImageToWebP(file, {
      maxSide: 600,
      maxSizeBytes: BULK_STUDENT_PHOTO_MAX_BYTES,
      initialQuality: 0.85,
      minQuality: 0.15,
      minSide: 140,
    });
  };

  const triggerRowPhotoPicker = (rowKey: string) => {
    rowPhotoTargetKeyRef.current = rowKey;
    rowPhotoInputRef.current?.click();
  };

  const handleRowPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetKey = rowPhotoTargetKeyRef.current;
    rowPhotoTargetKeyRef.current = null;
    e.target.value = "";
    if (!file || !targetKey) return;

    setPhotoBusyKeys((prev) => ({ ...prev, [targetKey]: true }));
    try {
      const webpDataUrl = await compressBulkStudentPhoto(file);
      updateRowField(targetKey, "photo", webpDataUrl);
      toast(
        "success",
        bi(
          `ছবি WebP ফরম্যাটে কমপ্রেস হয়েছে (${formatPhotoKb(webpDataUrl)})`,
          `Photo converted to WebP (${formatPhotoKb(webpDataUrl)})`
        )
      );
    } catch (err: any) {
      const msg =
        err?.message === "TOO_LARGE"
          ? bi("ছবিটি ২০MB এর বেশি — ছোট ছবি দিন", "Image exceeds 20MB limit")
          : err?.message === "NOT_IMAGE"
          ? bi("অনুগ্রহ করে একটি বৈধ ছবি ফাইল বাছুন", "Please select a valid image file")
          : bi("ছবি প্রসেস করা যায়নি", "Could not process image");
      toast("error", msg);
    } finally {
      setPhotoBusyKeys((prev) => {
        const next = { ...prev };
        delete next[targetKey];
        return next;
      });
    }
  };

  const handleBulkPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    if (picked.length === 0) return;

    picked.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    setBulkPhotoBusy(true);

    try {
      const processed: Array<{ stem: string; dataUrl: string }> = [];
      let failedCount = 0;

      for (const file of picked) {
        try {
          const dataUrl = await compressBulkStudentPhoto(file);
          const stem = file.name.replace(/\.[^.]+$/, "").trim().toLowerCase();
          processed.push({ stem, dataUrl });
        } catch {
          failedCount += 1;
        }
      }

      if (processed.length === 0) {
        toast(
          "error",
          bi("কোনো বৈধ ছবি প্রক্রিয়া করা যায়নি", "No valid image files could be processed")
        );
        return;
      }

      setRows((prev) => {
        const next = prev.map((r) => ({ ...r }));
        const assignedRowIndexes = new Set<number>();
        const leftovers: Array<{ stem: string; dataUrl: string }> = [];

        // Pass 1: Match filenames to row Roll or Student Name when possible
        for (const item of processed) {
          const matchedIdx = next.findIndex((r, idx) => {
            if (assignedRowIndexes.has(idx) || r.photo) return false;
            const roll = r.roll.trim().toLowerCase();
            const name = r.studentName.trim().toLowerCase();
            return (roll && roll === item.stem) || (name && name === item.stem);
          });
          if (matchedIdx !== -1) {
            next[matchedIdx].photo = item.dataUrl;
            assignedRowIndexes.add(matchedIdx);
          } else {
            leftovers.push(item);
          }
        }

        // Pass 2: Assign remaining photos sequentially to rows missing a photo
        let cursor = 0;
        for (const item of leftovers) {
          while (cursor < next.length && next[cursor].photo) {
            cursor += 1;
          }
          if (cursor < next.length) {
            next[cursor].photo = item.dataUrl;
            cursor += 1;
          } else {
            next.push(
              createEmptyBulkDraft({
                className: defaultClassName,
                photo: item.dataUrl,
              })
            );
            cursor = next.length;
          }
        }
        return next;
      });

      toast(
        failedCount > 0 ? "info" : "success",
        bi(
          `${processed.length}টি ছবি WebP (<= ৬০KB) হিসেবে যুক্ত হয়েছে${failedCount ? ` · ${failedCount}টি স্কিপড` : ""}`,
          `Added ${processed.length} WebP photo(s) compressed to <= 60 KB${failedCount ? ` · ${failedCount} skipped` : ""}`
        )
      );
    } finally {
      setBulkPhotoBusy(false);
    }
  };

  const handlePasteImport = () => {
    if (!pasteText.trim()) return;
    const matrix = parseDelimitedText(pasteText);
    importMatrixIntoGrid(matrix);
    setPasteText("");
    setPasteOpen(false);
  };

  const handleSubmitBatch = async () => {
    if (!sessionId) {
      toast("error", bi("কোনো সক্রিয় সেশন পাওয়া যায়নি", "No active academic session found"));
      return;
    }
    if (!selectedExam) {
      toast("error", bi("দয়া করে একটি পরীক্ষা নির্বাচন করুন", "Please select a target exam"));
      return;
    }
    if (readyRows.length === 0) {
      toast("error", bi("নিবন্ধনের জন্য অন্তত ১টি সঠিক সারি প্রয়োজন", "At least 1 valid student row is required"));
      return;
    }

    const prepared: PreparedBulkItem[] = readyRows.map((r) => ({
      rowNumber: r.rowNumber,
      draft: r.draft,
      validation: r.validation,
    }));

    setSubmitting(true);
    setProgress({ completed: 0, total: prepared.length });
    setResultSummary(null);

    try {
      const result = await bulkRegisterStudents({
        items: prepared,
        sessionId,
        exam: selectedExam,
        institutions,
        initialStatus,
        onProgress: (completed, total) => setProgress({ completed, total }),
      });

      setResultSummary(result);

      if (result.created.length > 0) {
        await Promise.all([
          qc.invalidateQueries({ queryKey: ["students"] }),
          qc.invalidateQueries({ queryKey: ["registrations"] }),
          qc.invalidateQueries({ queryKey: ["institutions"] }),
          qc.invalidateQueries({ queryKey: ["dashboard"] }),
        ]);

        // Keep only failed rows in the editor for easy correction
        const createdKeys = new Set(
          prepared
            .filter((p) => result.created.some((c) => c.rowNumber === p.rowNumber))
            .map((p) => p.draft.rowKey)
        );
        setRows((prev) => {
          const remaining = prev.filter((r) => !createdKeys.has(r.rowKey));
          return remaining.length > 0 ? remaining : [createEmptyBulkDraft()];
        });

        toast(
          result.failed.length > 0 ? "info" : "success",
          bi(
            `${result.created.length} জন শিক্ষার্থী সফলভাবে নিবন্ধিত হয়েছে${result.failed.length ? ` (${result.failed.length} টি ব্যর্থ)` : ""}`,
            `Registered ${result.created.length} student(s) successfully${result.failed.length ? ` (${result.failed.length} failed)` : ""}`
          )
        );
      } else {
        toast("error", bi("কোনো শিক্ষার্থী নিবন্ধন করা যায়নি", "Bulk registration failed for all rows"));
      }
    } catch (err: any) {
      console.error("[bulk-register] submit failed:", err);
      toast("error", err?.message || bi("বাল্ক নিবন্ধন ব্যর্থ হয়েছে", "Bulk registration failed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadResultExcel = () => {
    if (!resultSummary || resultSummary.created.length === 0) return;
    downloadExcel({
      filename: `bulk-registered-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: "Registered Students",
      columns: [
        { header: "SN", key: "sn", width: 6 },
        { header: "Student ID", key: "studentCode", width: 16 },
        { header: "Registration Number", key: "registrationNumber", width: 18 },
        { header: "Student Name", key: "studentName", width: 24 },
        { header: "Institution", key: "institutionName", width: 26 },
        { header: "Class", key: "className", width: 12 },
        { header: "Roll", key: "roll", width: 10 },
        { header: "Status", key: "status", width: 12 },
      ],
      rows: resultSummary.created.map((r, i) => ({
        sn: i + 1,
        studentCode: r.studentCode,
        registrationNumber: r.registrationNumber,
        studentName: r.studentName,
        institutionName: r.institutionName,
        className: r.className,
        roll: r.roll || "-",
        status: r.status,
      })),
    });
  };

  if (!mounted) return null;

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const inputCls = isDark
    ? "bg-white/[0.04] border-white/[0.08] text-white placeholder:text-zinc-600"
    : "bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400";
  const cellInputCls = `w-full h-8 px-2 rounded text-xs border transition-colors focus:outline-none focus:ring-1 focus:ring-brand-accent ${
    isDark
      ? "bg-white/[0.03] border-white/[0.08] text-zinc-100 placeholder:text-zinc-600"
      : "bg-white border-zinc-200 text-zinc-900 placeholder:text-zinc-400"
  }`;
  const cellSelectCls = `w-full h-8 px-2 rounded text-xs border transition-colors focus:outline-none focus:ring-1 focus:ring-brand-accent ${
    isDark
      ? "bg-[#18181b] border-white/[0.1] text-zinc-100"
      : "bg-white border-zinc-200 text-zinc-900"
  }`;
  const defaultInstObj = defaultInstitutionId
    ? institutions.find((i) => i.id === defaultInstitutionId)
    : undefined;
  const defaultInstLabel = defaultInstObj
    ? instName(defaultInstObj.name, defaultInstObj.id)
    : "";

  const canSubmit = !submitting && !!sessionId && !!selectedExam && readyRows.length > 0;

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={instFetching || examsFetching || submitting} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <Link
                href="/super-admin/registrations"
                className={`inline-flex items-center gap-1 text-xs font-medium transition-colors ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {bi("নিবন্ধন তালিকা", "Registrations")}
              </Link>
              <span className={isDark ? "text-zinc-700" : "text-zinc-300"}>/</span>
              <Link
                href="/super-admin/students"
                className={`text-xs font-medium transition-colors ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                {bi("শিক্ষার্থী", "Students")}
              </Link>
            </div>
            <h1 className={`text-2xl font-bold tracking-tight flex items-center gap-2.5 ${isDark ? "text-white" : "text-zinc-900"}`}>
              <UserPlus className="h-6 w-6 text-brand-accent" />
              {bi("বাল্ক শিক্ষার্থী নিবন্ধন", "Bulk Student Registration")}
            </h1>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {bi(
                "CSV/Excel আপলোড করে অথবা সারণিতে সরাসরি টাইপ করে একসাথে অনেক শিক্ষার্থী নিবন্ধন করুন।",
                "Upload a CSV/Excel sheet or enter rows inline to register many students and exam entries in one batch."
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadBulkCsvTemplate}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors ${
                isDark
                  ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              {bi("CSV টেমপ্লেট", "CSV Template")}
            </button>
            <button
              type="button"
              onClick={downloadBulkExcelTemplate}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors ${
                isDark
                  ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {bi("Excel (.xlsx) টেমপ্লেট", "Excel (.xlsx) Template")}
            </button>
          </div>
        </div>

        {/* Step 1: Batch Defaults + Import Controls */}
        <div className={`${card} p-5 space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                {bi("১. ব্যাচ সেটিংস এবং ডেটা ইমপোর্ট", "1. Batch Defaults & Data Import")}
              </h2>
              <p className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                {currentSession
                  ? bi(`সক্রিয় সেশন: ${currentSession.name}`, `Active Session: ${currentSession.name}`)
                  : bi("সেশন লোড হচ্ছে...", "Loading session...")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.tsv,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-opacity"
              >
                <Upload className="h-3.5 w-3.5" />
                {bi("CSV / Excel আপলোড", "Upload CSV / Excel")}
              </button>
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors ${
                  isDark
                    ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                {bi("Excel থেকে পেস্ট করুন", "Paste from Excel")}
              </button>
              <input
                ref={bulkPhotoInputRef}
                type="file"
                accept="image/*"
                multiple
                onChange={handleBulkPhotoUpload}
                className="hidden"
              />
              <input
                ref={rowPhotoInputRef}
                type="file"
                accept="image/*"
                onChange={handleRowPhotoUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={bulkPhotoBusy}
                onClick={() => bulkPhotoInputRef.current?.click()}
                title={bi(
                  "ঐচ্ছিক: একাধিক শিক্ষার্থীর ছবি একসাথে নির্বাচন করুন (WebP সর্বোচ্চ ৬০KB)",
                  "Optional: Select multiple photos at once — auto-converted to WebP <= 60 KB"
                )}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors disabled:opacity-50 ${
                  isDark
                    ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                {bulkPhotoBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Images className="h-3.5 w-3.5" />}
                {bi("একাধিক ছবি (ঐচ্ছিক)", "Add Photos (Optional)")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("ডিফল্ট প্রতিষ্ঠান *", "Default Institution *")}
              </label>
              <Select
                value={defaultInstitutionId}
                onChange={(e) => setDefaultInstitutionId(e.target.value)}
                options={[
                  { label: bi("প্রতিষ্ঠান নির্বাচন করুন...", "Select institution..."), value: "" },
                  ...sortedInstitutions.map((i) => ({
                    label: `${instName(i.name, i.id)}${i.code ? ` (${i.code})` : ""}`,
                    value: i.id,
                  })),
                ]}
                className={inputCls}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("পরীক্ষা নির্বাচন *", "Target Exam *")}
              </label>
              <Select
                value={selectedExamId}
                onChange={(e) => setSelectedExamId(e.target.value)}
                options={[
                  { label: bi("পরীক্ষা নির্বাচন করুন...", "Select exam..."), value: "" },
                  ...exams.map((ex) => ({
                    label: `${ex.name} (${ex.code}) — ৳${ex.registrationFee || 0}`,
                    value: ex.id,
                  })),
                ]}
                className={inputCls}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("ডিফল্ট শ্রেণী", "Default Class")}
              </label>
              <Select
                value={defaultClassName}
                onChange={(e) => setDefaultClassName(e.target.value)}
                options={[
                  { label: bi("সারিতে নির্দিষ্ট করুন", "Specify per row"), value: "" },
                  ...knownClasses.map((cls) => ({ label: cls, value: cls })),
                ]}
                className={inputCls}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("নিবন্ধন স্ট্যাটাস", "Initial Registration Status")}
              </label>
              <Select
                value={initialStatus}
                onChange={(e) => setInitialStatus(e.target.value as "APPROVED" | "PENDING")}
                options={[
                  { label: bi("অনুমোদিত ও পরিশোধিত (Approved & Paid)", "Approved & Paid"), value: "APPROVED" },
                  { label: bi("মুলতুবি (Pending Review)", "Pending Review"), value: "PENDING" },
                ]}
                className={inputCls}
              />
            </div>
          </div>
        </div>

        {/* Completion Banner */}
        {resultSummary && (
          <div
            className={`${card} p-5 border-l-4 ${
              resultSummary.created.length > 0 ? "border-l-emerald-500" : "border-l-rose-500"
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-500 mt-0.5 shrink-0" />
                <div>
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {bi(
                      `ব্যাচ সম্পন্ন: ${resultSummary.created.length} জন নিবন্ধিত হয়েছে`,
                      `Batch Complete: ${resultSummary.created.length} Student(s) Registered`
                    )}
                  </h3>
                  <p className={`text-xs mt-0.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                    {resultSummary.created.length > 0
                      ? bi(
                          `প্রথম রেজিস্ট্রেশন নম্বর: ${resultSummary.created[0].registrationNumber}${
                            resultSummary.created.length > 1
                              ? ` থেকে ${resultSummary.created[resultSummary.created.length - 1].registrationNumber}`
                              : ""
                          }`,
                          `Registration numbers assigned: ${resultSummary.created[0].registrationNumber}${
                            resultSummary.created.length > 1
                              ? ` to ${resultSummary.created[resultSummary.created.length - 1].registrationNumber}`
                              : ""
                          }`
                        )
                      : ""}
                    {resultSummary.failed.length > 0
                      ? ` · ${resultSummary.failed.length} failed`
                      : ""}
                  </p>
                  {resultSummary.failed.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {resultSummary.failed.slice(0, 5).map((f) => (
                        <p key={`${f.rowNumber}-${f.studentName}`} className="text-xs text-rose-500">
                          Row #{f.rowNumber} ({f.studentName}): {f.reason}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {resultSummary.created.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadResultExcel}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium border ${
                      isDark
                        ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {bi("তালিকা এক্সেল (.xlsx)", "Export Created (.xlsx)")}
                  </button>
                )}
                <Link
                  href="/super-admin/registrations"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90"
                >
                  {bi("নিবন্ধন দেখুন", "View Registrations")}
                </Link>
              </div>
            </div>

            {resultSummary.created.length > 0 && (
              <div className={`mt-4 pt-4 border-t overflow-x-auto ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>
                <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                  <thead>
                    <tr className={`border-b text-[10px] font-semibold uppercase tracking-wider ${isDark ? "border-white/[0.08] text-zinc-400" : "border-zinc-200 text-zinc-500"}`}>
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">{bi("রেজিস্ট্রেশন নম্বর (স্বয়ংক্রিয়)", "Registration No (Auto)")}</th>
                      <th className="py-2 pr-3">{bi("শিক্ষার্থী আইডি", "Student ID")}</th>
                      <th className="py-2 pr-3">{bi("শিক্ষার্থীর নাম", "Student Name")}</th>
                      <th className="py-2 pr-3">{bi("শ্রেণী", "Class")}</th>
                      <th className="py-2 pr-3">{bi("রোল", "Roll")}</th>
                      <th className="py-2">{bi("প্রতিষ্ঠান", "Institution")}</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? "divide-white/[0.05]" : "divide-zinc-100"}`}>
                    {resultSummary.created.slice(0, 50).map((item, idx) => (
                      <tr key={item.registrationId}>
                        <td className={`py-2 pr-3 font-mono ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{idx + 1}</td>
                        <td className="py-2 pr-3">
                          <span className="inline-flex items-center px-2 py-0.5 rounded font-mono font-semibold text-[11px] bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                            {item.registrationNumber}
                          </span>
                        </td>
                        <td className={`py-2 pr-3 font-mono ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>{item.studentCode}</td>
                        <td className={`py-2 pr-3 font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{item.studentName}</td>
                        <td className={`py-2 pr-3 ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>{item.className}</td>
                        <td className={`py-2 pr-3 font-mono ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{item.roll || "-"}</td>
                        <td className={`py-2 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{item.institutionName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {resultSummary.created.length > 50 && (
                  <p className={`text-[11px] mt-2 ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                    {bi(
                      `প্রথম ৫০ জন দেখানো হচ্ছে (মোট ${resultSummary.created.length} জনের সম্পূর্ণ তালিকা দেখতে Excel ডাউনলোড করুন)।`,
                      `Showing first 50 of ${resultSummary.created.length} created students (export Excel for the complete list).`
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Step 2: Interactive Staging & Validation Grid */}
        <div className={card}>
          <div
            className={`px-5 py-4 border-b flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
              isDark ? "border-white/[0.06]" : "border-zinc-100"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={`text-sm font-semibold mr-2 ${isDark ? "text-white" : "text-zinc-900"}`}>
                {bi("২. শিক্ষার্থী তালিকা যাচাই ও সম্পাদনা", "2. Staging & Validation Grid")}
              </h2>
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  filterMode === "all"
                    ? "bg-brand-accent text-brand-accent-fg"
                    : isDark
                    ? "bg-white/[0.05] text-zinc-400 hover:text-white"
                    : "bg-zinc-100 text-zinc-600 hover:text-zinc-900"
                }`}
              >
                {bi(`সব (${validatedRows.length})`, `All (${validatedRows.length})`)}
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("valid")}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  filterMode === "valid"
                    ? "bg-emerald-600 text-white"
                    : isDark
                    ? "bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                    : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                }`}
              >
                {bi(`প্রস্তুত (${readyRows.length})`, `Ready (${readyRows.length})`)}
              </button>
              {invalidRows.length > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode("invalid")}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    filterMode === "invalid"
                      ? "bg-rose-600 text-white"
                      : isDark
                      ? "bg-rose-500/10 text-rose-400 hover:bg-rose-500/20"
                      : "bg-rose-50 text-rose-700 hover:bg-rose-100"
                  }`}
                >
                  {bi(`ত্রুটি (${invalidRows.length})`, `Needs Fix (${invalidRows.length})`)}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {defaultClassName && (
                <button
                  type="button"
                  onClick={applyDefaultsToBlankRows}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium border ${
                    isDark
                      ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                      : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  {bi("ডিফল্ট শ্রেণি বসান", "Fill Blank Class")}
                </button>
              )}
              <button
                type="button"
                onClick={() => addRows(1)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium border ${
                  isDark
                    ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                    : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Plus className="h-3.5 w-3.5" /> 1 Row
              </button>
              <button
                type="button"
                onClick={() => addRows(5)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium border ${
                  isDark
                    ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                    : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Plus className="h-3.5 w-3.5" /> +5 Rows
              </button>
              <button
                type="button"
                onClick={() => addRows(10)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium border ${
                  isDark
                    ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                    : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Plus className="h-3.5 w-3.5" /> +10 Rows
              </button>
              {invalidRows.length > 0 && (
                <button
                  type="button"
                  onClick={removeInvalidRows}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                >
                  {bi("ত্রুটিপূর্ণ সারি বাদ দিন", "Remove Invalid")}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setRows([createEmptyBulkDraft()]);
                  setFilterMode("all");
                }}
                className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {bi("সব মুছুন", "Clear All")}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1890px] text-left border-collapse">
              <thead>
                <tr
                  className={`border-b text-[10px] font-semibold uppercase tracking-wider ${
                    isDark
                      ? "border-white/[0.06] bg-white/[0.02] text-zinc-400"
                      : "border-zinc-200 bg-zinc-50 text-zinc-500"
                  }`}
                >
                  <th className="px-3 py-2.5 w-10">#</th>
                  <th className="px-2 py-2.5 min-w-[140px]">{bi("অবস্থা", "Status")}</th>
                  <th className="px-2 py-2.5 min-w-[120px]">{bi("রেজি নং (স্বয়ংক্রিয়)", "Reg No (Auto)")}</th>
                  <th className="px-2 py-2.5 min-w-[110px]">{bi("ছবি (ঐচ্ছিক)", "Photo (Opt.)")}</th>
                  <th className="px-2 py-2.5 min-w-[170px]">{bi("শিক্ষার্থীর নাম (EN) *", "Student Name (EN) *")}</th>
                  <th className="px-2 py-2.5 min-w-[150px]">{bi("বাংলা নাম", "Bangla Name")}</th>
                  <th className="px-2 py-2.5 min-w-[125px]">{bi("শ্রেণী *", "Class *")}</th>
                  <th className="px-2 py-2.5 min-w-[72px]">{bi("রোল", "Roll")}</th>
                  <th className="px-2 py-2.5 min-w-[100px]">{bi("লিঙ্গ", "Gender")}</th>
                  <th className="px-2 py-2.5 min-w-[115px]">{bi("জন্ম তারিখ", "DOB")}</th>
                  <th className="px-2 py-2.5 min-w-[160px]">{bi("পিতার নাম *", "Father Name *")}</th>
                  <th className="px-2 py-2.5 min-w-[150px]">{bi("মাতার নাম", "Mother Name")}</th>
                  <th className="px-2 py-2.5 min-w-[115px]">{bi("ফোন", "Phone")}</th>
                  <th className="px-2 py-2.5 min-w-[145px]">{bi("ঠিকানা", "Address")}</th>
                  <th className="px-2 py-2.5 min-w-[205px]">{bi("প্রতিষ্ঠান *", "Institution *")}</th>
                  <th className="px-2 py-2.5 w-10"></th>
                </tr>
              </thead>
              <tbody className={`divide-y ${isDark ? "divide-white/[0.05]" : "divide-zinc-100"}`}>
                {paginatedRows.map(({ rowNumber, hasAnyValue, draft, validation, previewRegNumber }) => (
                  <tr
                    key={draft.rowKey}
                    className={
                      hasAnyValue && !validation.valid
                        ? isDark
                          ? "bg-rose-500/[0.04]"
                          : "bg-rose-50/50"
                        : isDark
                        ? "hover:bg-white/[0.02]"
                        : "hover:bg-zinc-50/60"
                    }
                  >
                    <td className={`px-3 py-2 text-xs font-mono ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                      {rowNumber}
                    </td>
                    <td className="px-2 py-2">
                      {!hasAnyValue ? (
                        <span className={`text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                          {bi("খালি", "Empty")}
                        </span>
                      ) : validation.valid ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" /> {bi("প্রস্তুত", "Ready")}
                        </span>
                      ) : (
                        <span
                          title={validation.errors.join(" · ")}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-600 dark:text-rose-400 whitespace-nowrap"
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {validation.errors[0]}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs">
                      {previewRegNumber ? (
                        <span className={`px-2 py-0.5 rounded font-semibold ${isDark ? "bg-white/[0.06] text-emerald-400" : "bg-emerald-50 text-emerald-700"}`}>
                          {previewRegNumber}
                        </span>
                      ) : (
                        <span className={`text-[11px] ${isDark ? "text-zinc-600" : "text-zinc-400"}`}>
                          {bi("স্বয়ংক্রিয়", "Auto")}
                        </span>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5">
                      {photoBusyKeys[draft.rowKey] ? (
                        <div className="inline-flex items-center gap-1 h-8 px-2 text-[11px] text-zinc-400">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        </div>
                      ) : draft.photo ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => triggerRowPhotoPicker(draft.rowKey)}
                            title={bi("ছবি পরিবর্তন করুন", "Change photo")}
                            className="relative h-8 w-8 rounded overflow-hidden border border-emerald-500/40 shrink-0 hover:opacity-85"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={draft.photo} alt="" className="h-full w-full object-cover" />
                          </button>
                          <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                            {formatPhotoKb(draft.photo)}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateRowField(draft.rowKey, "photo", "")}
                            title={bi("ছবি সরান", "Remove photo")}
                            aria-label="Remove photo"
                            className={`p-0.5 rounded ${
                              isDark ? "text-zinc-500 hover:text-rose-400" : "text-zinc-400 hover:text-rose-600"
                            }`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => triggerRowPhotoPicker(draft.rowKey)}
                          className={`inline-flex items-center gap-1 h-8 px-2 rounded text-[11px] border border-dashed transition-colors ${
                            isDark
                              ? "border-white/[0.14] text-zinc-400 hover:text-white hover:border-white/30"
                              : "border-zinc-300 text-zinc-500 hover:text-zinc-800 hover:border-zinc-400"
                          }`}
                        >
                          <ImagePlus className="h-3 w-3" />
                          {bi("ছবি", "Add")}
                        </button>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.studentName}
                        onChange={(e) => updateRowField(draft.rowKey, "studentName", e.target.value)}
                        onBlur={(e) =>
                          updateRowField(draft.rowKey, "studentName", e.target.value.trim().toUpperCase())
                        }
                        placeholder="STUDENT NAME"
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.studentNameBn}
                        onChange={(e) => updateRowField(draft.rowKey, "studentNameBn", e.target.value)}
                        placeholder={bi("বাংলা নাম", "Bangla name")}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <select
                        value={
                          draft.className.trim()
                            ? knownClasses.includes(validation.resolvedClassName)
                              ? validation.resolvedClassName
                              : draft.className
                            : ""
                        }
                        onChange={(e) => updateRowField(draft.rowKey, "className", e.target.value)}
                        className={cellSelectCls}
                      >
                        <option value="">
                          {defaultClassName ? `${defaultClassName} (${bi("ডিফল্ট", "default")})` : bi("শ্রেণী বাছুন", "Select class")}
                        </option>
                        {knownClasses.map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                        {draft.className.trim() && !knownClasses.includes(validation.resolvedClassName) && (
                          <option value={draft.className}>{draft.className}</option>
                        )}
                      </select>
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.roll}
                        onChange={(e) => updateRowField(draft.rowKey, "roll", e.target.value)}
                        placeholder="1"
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <select
                        value={draft.gender}
                        onChange={(e) =>
                          updateRowField(draft.rowKey, "gender", e.target.value as BulkStudentDraft["gender"])
                        }
                        className={cellSelectCls}
                      >
                        <option value="MALE">{bi("পুরুষ", "MALE")}</option>
                        <option value="FEMALE">{bi("মহিলা", "FEMALE")}</option>
                        <option value="OTHER">{bi("অন্যান্য", "OTHER")}</option>
                      </select>
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.dateOfBirth}
                        onChange={(e) => updateRowField(draft.rowKey, "dateOfBirth", e.target.value)}
                        placeholder="YYYY-MM-DD"
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.fatherName}
                        onChange={(e) => updateRowField(draft.rowKey, "fatherName", e.target.value)}
                        onBlur={(e) =>
                          updateRowField(draft.rowKey, "fatherName", e.target.value.trim().toUpperCase())
                        }
                        placeholder="FATHER NAME"
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.motherName}
                        onChange={(e) => updateRowField(draft.rowKey, "motherName", e.target.value)}
                        onBlur={(e) =>
                          updateRowField(draft.rowKey, "motherName", e.target.value.trim().toUpperCase())
                        }
                        placeholder="MOTHER NAME"
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.phone}
                        onChange={(e) => updateRowField(draft.rowKey, "phone", e.target.value)}
                        placeholder="017..."
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <input
                        value={draft.address}
                        onChange={(e) => updateRowField(draft.rowKey, "address", e.target.value)}
                        placeholder={bi("ঠিকানা", "Address")}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1.5 py-1.5">
                      <select
                        value={
                          draft.institutionHint.trim()
                            ? validation.resolvedInstitutionId || draft.institutionHint
                            : ""
                        }
                        onChange={(e) => updateRowField(draft.rowKey, "institutionHint", e.target.value)}
                        className={`${cellSelectCls} ${
                          draft.institutionHint.trim() && !validation.resolvedInstitutionId
                            ? "border-rose-500 text-rose-500"
                            : ""
                        }`}
                      >
                        <option value="">
                          {defaultInstLabel
                            ? `${defaultInstLabel} (${bi("ডিফল্ট", "default")})`
                            : bi("প্রতিষ্ঠান বাছুন", "Select institution")}
                        </option>
                        {sortedInstitutions.map((inst) => (
                          <option key={inst.id} value={inst.id}>
                            {instName(inst.name, inst.id)}{inst.code ? ` (${inst.code})` : ""}
                          </option>
                        ))}
                        {draft.institutionHint.trim() && !validation.resolvedInstitutionId && (
                          <option value={draft.institutionHint}>
                            {draft.institutionHint} ({bi("মেলেনি", "not found")})
                          </option>
                        )}
                      </select>
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => removeRow(draft.rowKey)}
                        aria-label="Remove row"
                        className={`p-1 rounded transition-colors ${
                          isDark
                            ? "text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                            : "text-zinc-400 hover:text-rose-600 hover:bg-rose-50"
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div
              className={`px-5 py-3 border-t flex items-center justify-between ${
                isDark ? "border-white/[0.06]" : "border-zinc-100"
              }`}
            >
              <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi(
                  `পৃষ্ঠা ${safePage} / ${totalPages}`,
                  `Page ${safePage} of ${totalPages}`
                )}
              </span>
              <Pagination
                currentPage={safePage}
                totalPages={totalPages}
                onPageChange={setCurrentPage}
                className="py-0"
              />
            </div>
          )}

          {/* Action Footer */}
          <div
            className={`px-5 py-4 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
              isDark ? "border-white/[0.06] bg-white/[0.02]" : "border-zinc-100 bg-zinc-50/70"
            }`}
          >
            <div className="text-xs space-y-0.5">
              <p className={`font-medium ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>
                {bi(
                  `মোট পূরণকৃত সারি: ${populatedRows.length} · প্রস্তুত: ${readyRows.length} · ত্রুটি: ${invalidRows.length} · ছবি: ${rows.filter((r) => Boolean(r.photo)).length}`,
                  `Populated: ${populatedRows.length} · Ready to register: ${readyRows.length} · Needs fix: ${invalidRows.length} · Photos: ${rows.filter((r) => Boolean(r.photo)).length}`
                )}
              </p>
              <p className={isDark ? "text-zinc-500" : "text-zinc-500"}>
                {invalidRows.length > 0
                  ? bi(
                      "ত্রুটিপূর্ণ সারিগুলো বাদ রেখে প্রস্তুত সারি নিবন্ধন হবে, অথবা আগে ঠিক করে নিন।",
                      "Only valid rows are submitted; invalid rows stay in the editor for correction."
                    )
                  : bi(
                      "প্রতিটি শিক্ষার্থীর জন্য স্বয়ংক্রিয়ভাবে Student ID এবং গ্লোবাল Registration Number তৈরি হবে।",
                      "Automatic sequential Student IDs and global Registration Numbers will be generated."
                    )}
              </p>
            </div>

            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSubmitBatch}
              className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-md text-sm font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity shrink-0"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {progress
                    ? bi(
                        `নিবন্ধন হচ্ছে (${progress.completed}/${progress.total})...`,
                        `Registering (${progress.completed}/${progress.total})...`
                      )
                    : bi("নিবন্ধন হচ্ছে...", "Registering...")}
                </>
              ) : (
                <>
                  <UserPlus className="h-4 w-4" />
                  {bi(
                    `${readyRows.length} জন শিক্ষার্থী নিবন্ধন করুন`,
                    `Register ${readyRows.length} Student(s)`
                  )}
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Paste from Excel / Google Sheets Modal */}
      {pasteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setPasteOpen(false)} />
          <div
            className={`relative z-50 w-full max-w-2xl rounded-md p-6 shadow-2xl border ${
              isDark ? "bg-[#141416] border-white/[0.1] text-white" : "bg-white border-zinc-200 text-zinc-900"
            }`}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold">
                {bi("Excel বা Google Sheets থেকে কপি করে পেস্ট করুন", "Paste Rows from Excel or Google Sheets")}
              </h3>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className={`p-1 rounded ${isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-zinc-900"}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className={`text-xs mb-3 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {bi(
                "শিরোনামসহ বা ছাড়া কলাম পেস্ট করুন (Student Name, Bangla Name, Class, Roll, Gender, DOB, Father Name, Mother Name, Phone, Address, Institution)।",
                "Paste tab-separated or comma-separated rows (with or without headers: Student Name, Bangla Name, Class, Roll, Gender, DOB, Father Name, Mother Name, Phone, Address, Institution)."
              )}
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={9}
              placeholder={"Student Name\tClass\tRoll\tGender\tDate of Birth\tFather Name\nMD. RAKIBUL ISLAM\tFive\t10\tMALE\t2014-03-11\tMD. HASAN ALI"}
              className={`w-full rounded-md border p-3 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-brand-accent ${inputCls}`}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className={`h-9 px-4 rounded-md text-xs font-medium border ${
                  isDark ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]" : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                {bi("বাতিল", "Cancel")}
              </button>
              <button
                type="button"
                disabled={!pasteText.trim()}
                onClick={handlePasteImport}
                className="h-9 px-4 rounded-md text-xs font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40"
              >
                {bi("সারণিতে যোগ করুন", "Import Rows")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
