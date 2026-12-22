"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import { LoadingBar } from "@/components/ui/loading-bar";
import { useToast } from "@/components/ui/toast";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useInstitutions, useInstitutionName } from "@/lib/storage/institutions";
import { useClasses } from "@/lib/storage/classes";
import { useStudentPhotos } from "@/lib/storage/students";
import { downloadExcel } from "@/lib/utils/export-excel";
import {
  BULK_STUDENT_PHOTO_MAX_BYTES,
  compressImageToWebP,
  getBase64SizeInBytes,
} from "@/lib/utils/helpers";
import { parseDelimitedText, parseXlsxBuffer } from "@/lib/bulk/bulk-student-import";
import {
  type BulkUpdateDraft,
  type BulkUpdateResult,
  type BulkUpdateStatus,
  type BulkUpdateValidation,
  type PreparedBulkUpdateItem,
  bulkUpdateStudents,
  downloadBulkUpdateTemplate,
  exportBulkUpdateExcel,
  fetchSessionStudentsForBulkUpdate,
  matchMatrixToBulkUpdateDrafts,
  revertBulkUpdateDraft,
  studentToBulkUpdateDraft,
  validateBulkUpdateDraft,
} from "@/lib/bulk/bulk-update-service";
import {
  UserCog,
  Upload,
  FileSpreadsheet,
  ClipboardPaste,
  Search,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  Loader2,
  Download,
  RotateCcw,
  X,
  ImagePlus,
  Images,
  RefreshCw,
  Check,
} from "lucide-react";

const MAX_PHOTO_SOURCE_BYTES = 20 * 1024 * 1024;
const GRID_PAGE_SIZE = 25;

type FilterMode = "all" | "modified" | "invalid" | "unchanged";

function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|bmp|avif|svg)$/i.test(file.name);
}

function formatPhotoKb(dataUrl: string): string {
  const bytes = getBase64SizeInBytes(dataUrl);
  return `${Math.max(1, Math.round(bytes / 1000))}KB`;
}

/** Compact inline text input + 1-click Apply button for setting an entire column. */
function ColumnBulkTextSetter({
  placeholder,
  applyTitle,
  inputClassName,
  isDark,
  uppercase,
  onApply,
}: {
  placeholder: string;
  applyTitle: string;
  inputClassName: string;
  isDark: boolean;
  uppercase?: boolean;
  onApply: (value: string) => void;
}) {
  const [val, setVal] = useState("");
  const submit = () => {
    const clean = uppercase ? val.trim().toUpperCase() : val.trim();
    if (!clean) return;
    onApply(clean);
    setVal("");
  };
  return (
    <div className="flex items-center gap-1">
      <input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={placeholder}
        className={inputClassName}
      />
      <button
        type="button"
        disabled={!val.trim()}
        onClick={submit}
        title={applyTitle}
        aria-label={applyTitle}
        className={`h-7 w-7 shrink-0 rounded inline-flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
          isDark
            ? "bg-brand-accent/20 text-brand-accent hover:bg-brand-accent hover:text-brand-accent-fg"
            : "bg-brand-accent-soft text-brand-accent hover:bg-brand-accent hover:text-brand-accent-fg"
        }`}
      >
        <Check className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default function BulkUpdateStudentsPage() {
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
  const { data: classes = [] } = useClasses();
  const instName = useInstitutionName();

  // Load filters
  const [filterInstitutionId, setFilterInstitutionId] = useState("");
  const [filterClassName, setFilterClassName] = useState("");
  const [searchText, setSearchText] = useState("");

  const [rows, setRows] = useState<BulkUpdateDraft[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [currentPage, setCurrentPage] = useState(1);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);
  const [resultSummary, setResultSummary] = useState<BulkUpdateResult | null>(null);
  const [bulkPhotoBusy, setBulkPhotoBusy] = useState(false);
  const [photoBusyKeys, setPhotoBusyKeys] = useState<Record<string, boolean>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const bulkPhotoInputRef = useRef<HTMLInputElement>(null);
  const rowPhotoInputRef = useRef<HTMLInputElement>(null);
  const rowPhotoTargetKeyRef = useRef<string | null>(null);

  const sortedInstitutions = useMemo(() => {
    return [...institutions].sort((a, b) => {
      if (a.status === "ACTIVE" && b.status !== "ACTIVE") return -1;
      if (a.status !== "ACTIVE" && b.status === "ACTIVE") return 1;
      return instName(a.name, a.id).localeCompare(instName(b.name, b.id));
    });
  }, [institutions, instName]);

  const knownClasses = useMemo(() => {
    return Array.from(new Set(classes.map((c) => c.name))).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  }, [classes]);

  const validatedRows = useMemo(() => {
    return rows.map((draft, index) => {
      const validation: BulkUpdateValidation = validateBulkUpdateDraft(draft, {
        institutions,
        knownClasses,
        isBn,
      });
      return {
        rowNumber: index + 1,
        draft,
        validation,
      };
    });
  }, [rows, institutions, knownClasses, isBn]);

  const modifiedRows = useMemo(
    () => validatedRows.filter((r) => r.validation.dirty && r.validation.valid),
    [validatedRows]
  );
  const invalidRows = useMemo(
    () => validatedRows.filter((r) => !r.validation.valid),
    [validatedRows]
  );
  const unchangedRows = useMemo(
    () => validatedRows.filter((r) => !r.validation.dirty && r.validation.valid),
    [validatedRows]
  );

  // Also apply client-side search filter when rows are already loaded
  const searchedRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const base =
      filterMode === "modified"
        ? modifiedRows
        : filterMode === "invalid"
        ? invalidRows
        : filterMode === "unchanged"
        ? unchangedRows
        : validatedRows;
    if (!q) return base;
    return base.filter(({ draft }) =>
      `${draft.studentName} ${draft.studentNameBn} ${draft.studentCode} ${draft.registrationNumber} ${draft.examRoll} ${draft.roll} ${draft.phone}`
        .toLowerCase()
        .includes(q)
    );
  }, [filterMode, validatedRows, modifiedRows, invalidRows, unchangedRows, searchText]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterMode, searchText, rows.length]);

  const totalPages = Math.max(1, Math.ceil(searchedRows.length / GRID_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * GRID_PAGE_SIZE;
    return searchedRows.slice(start, start + GRID_PAGE_SIZE);
  }, [searchedRows, safePage]);

  const visiblePhotoIds = useMemo(
    () =>
      paginatedRows
        .filter(({ draft }) => draft.photoAction === "keep")
        .map(({ draft }) => draft.studentUuid),
    [paginatedRows]
  );

  const { data: existingPhotoMap = {} } = useStudentPhotos(visiblePhotoIds, {
    variant: "thumb",
    enabled: visiblePhotoIds.length > 0,
  });

  const handleLoadStudents = async () => {
    if (!sessionId) {
      toast("error", bi("সক্রিয় সেশন পাওয়া যায়নি", "No active academic session found"));
      return;
    }
    setLoadingStudents(true);
    try {
      const list = await fetchSessionStudentsForBulkUpdate({
        sessionId,
        institutionId: filterInstitutionId || undefined,
        className: filterClassName || undefined,
      });
      const drafts = list.map(studentToBulkUpdateDraft);
      setRows(drafts);
      setFilterMode("all");
      setResultSummary(null);
      if (drafts.length === 0) {
        toast("info", bi("নির্বাচিত ফিল্টারে কোনো শিক্ষার্থী পাওয়া যায়নি", "No students matched the selected filter"));
      } else {
        toast("success", bi(`${drafts.length} জন শিক্ষার্থী লোড হয়েছে`, `Loaded ${drafts.length} student(s) for editing`));
      }
    } catch (err: any) {
      toast("error", err?.message || bi("শিক্ষার্থী লোড ব্যর্থ হয়েছে", "Failed to load students"));
    } finally {
      setLoadingStudents(false);
    }
  };

  const updateRowField = <K extends keyof BulkUpdateDraft>(
    rowKey: string,
    field: K,
    value: BulkUpdateDraft[K]
  ) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, [field]: value } : r)));
  };

  const handleRevertRow = (rowKey: string) => {
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? revertBulkUpdateDraft(r) : r)));
  };

  const handleRevertAll = () => {
    setRows((prev) => prev.map(revertBulkUpdateDraft));
    setFilterMode("all");
    toast("info", bi("সব পরিবর্তন পূর্বের অবস্থায় ফেরানো হয়েছে", "Reverted all unsaved changes"));
  };

  /** One-click update of an entire column across all currently filtered/loaded rows. */
  const applyColumnValue = (
    columnLabel: string,
    displayValue: string,
    updater: (draft: BulkUpdateDraft) => BulkUpdateDraft
  ) => {
    if (searchedRows.length === 0) return;
    const targetKeys = new Set(searchedRows.map((r) => r.draft.rowKey));
    setRows((prev) => prev.map((r) => (targetKeys.has(r.rowKey) ? updater(r) : r)));
    toast(
      "success",
      bi(
        `${targetKeys.size}টি সারির "${columnLabel}" → "${displayValue}" করা হয়েছে`,
        `Set "${columnLabel}" to "${displayValue}" for ${targetKeys.size} row(s)`
      )
    );
  };

  const importMatrixIntoUpdateGrid = async (matrix: string[][]) => {
    if (!sessionId) {
      toast("error", bi("সক্রিয় সেশন পাওয়া যায়নি", "No active academic session found"));
      return;
    }
    if (matrix.length === 0) {
      toast("error", bi("কোনো তথ্য পাওয়া যায়নি", "No rows found in import"));
      return;
    }
    setLoadingStudents(true);
    try {
      const sessionStudents = await fetchSessionStudentsForBulkUpdate({ sessionId });
      const { matched, unmatched } = matchMatrixToBulkUpdateDrafts({
        matrix,
        sessionStudents,
        institutions,
      });

      if (matched.length === 0) {
        toast(
          "error",
          bi(
            "Student ID, Reg No বা Exam Roll এর সাথে কোনো শিক্ষার্থী মেলেনি",
            "No rows matched an existing student by Student ID, Reg No, or Exam Roll"
          )
        );
        return;
      }

      // Merge into existing grid if rows already loaded, otherwise populate with matched rows
      setRows((prev) => {
        if (prev.length === 0) return matched;
        const byUuid = new Map(matched.map((m) => [m.studentUuid, m]));
        const updatedExisting = prev.map((r) => byUuid.get(r.studentUuid) ?? r);
        const existingSet = new Set(prev.map((r) => r.studentUuid));
        const additions = matched.filter((m) => !existingSet.has(m.studentUuid));
        return [...updatedExisting, ...additions];
      });
      setFilterMode("modified");

      toast(
        unmatched.length > 0 ? "info" : "success",
        bi(
          `${matched.length} জন শিক্ষার্থীর তথ্য লোড হয়েছে${unmatched.length ? ` · ${unmatched.length}টি মেলেনি` : ""}`,
          `Matched ${matched.length} student(s)${unmatched.length ? ` · ${unmatched.length} unmatched` : ""}`
        )
      );
    } catch (err: any) {
      toast("error", err?.message || bi("ফাইল ইমপোর্ট ব্যর্থ হয়েছে", "Failed to import updates"));
    } finally {
      setLoadingStudents(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith(".xlsx")) {
        const buffer = await file.arrayBuffer();
        await importMatrixIntoUpdateGrid(parseXlsxBuffer(buffer));
      } else if (lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt")) {
        const text = await file.text();
        await importMatrixIntoUpdateGrid(parseDelimitedText(text));
      } else {
        toast("error", bi("শুধুমাত্র .csv বা .xlsx ফাইল আপলোড করুন", "Please upload a .csv or .xlsx file"));
      }
    } catch {
      toast("error", bi("ফাইলটি পড়া যায়নি", "Could not read file"));
    }
  };

  const handlePasteImport = async () => {
    if (!pasteText.trim()) return;
    const matrix = parseDelimitedText(pasteText);
    setPasteText("");
    setPasteOpen(false);
    await importMatrixIntoUpdateGrid(matrix);
  };

  const compressBulkStudentPhoto = async (file: File): Promise<string> => {
    if (!isImageFile(file)) throw new Error("NOT_IMAGE");
    if (file.size > MAX_PHOTO_SOURCE_BYTES) throw new Error("TOO_LARGE");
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
      setRows((prev) =>
        prev.map((r) =>
          r.rowKey === targetKey ? { ...r, newPhoto: webpDataUrl, photoAction: "set" } : r
        )
      );
      toast(
        "success",
        bi(
          `ছবি WebP ফরম্যাটে যুক্ত হয়েছে (${formatPhotoKb(webpDataUrl)})`,
          `Photo attached as WebP (${formatPhotoKb(webpDataUrl)})`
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
    if (rows.length === 0) {
      toast("warning", bi("আগে শিক্ষার্থী লোড করুন", "Load students first before adding photos"));
      return;
    }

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
        toast("error", bi("কোনো বৈধ ছবি প্রক্রিয়া করা যায়নি", "No valid image files could be processed"));
        return;
      }

      let matchedCount = 0;
      setRows((prev) => {
        const next = prev.map((r) => ({ ...r }));
        const assignedIndexes = new Set<number>();
        const leftovers: Array<{ stem: string; dataUrl: string }> = [];

        for (const item of processed) {
          const idx = next.findIndex((r, i) => {
            if (assignedIndexes.has(i)) return false;
            const code = r.studentCode.trim().toLowerCase();
            const reg = r.registrationNumber.trim().toLowerCase();
            const examRoll = r.examRoll.trim().toLowerCase();
            const roll = r.roll.trim().toLowerCase();
            const name = r.studentName.trim().toLowerCase();
            return (
              (code && code === item.stem) ||
              (reg && reg === item.stem) ||
              (examRoll && examRoll === item.stem) ||
              (roll && roll === item.stem) ||
              (name && name === item.stem)
            );
          });
          if (idx !== -1) {
            next[idx].newPhoto = item.dataUrl;
            next[idx].photoAction = "set";
            assignedIndexes.add(idx);
            matchedCount += 1;
          } else {
            leftovers.push(item);
          }
        }

        let cursor = 0;
        for (const item of leftovers) {
          while (cursor < next.length && (assignedIndexes.has(cursor) || next[cursor].photoAction === "set")) {
            cursor += 1;
          }
          if (cursor < next.length) {
            next[cursor].newPhoto = item.dataUrl;
            next[cursor].photoAction = "set";
            assignedIndexes.add(cursor);
            matchedCount += 1;
            cursor += 1;
          }
        }
        return next;
      });

      toast(
        failedCount > 0 ? "info" : "success",
        bi(
          `${matchedCount}টি ছবি যুক্ত হয়েছে${failedCount ? ` · ${failedCount}টি স্কিপড` : ""}`,
          `Attached ${matchedCount} WebP photo(s)${failedCount ? ` · ${failedCount} skipped` : ""}`
        )
      );
    } finally {
      setBulkPhotoBusy(false);
    }
  };

  const handleSubmitUpdates = async () => {
    if (modifiedRows.length === 0) {
      toast("info", bi("আপডেট করার মতো কোনো পরিবর্তন নেই", "No modified rows to update"));
      return;
    }
    const prepared: PreparedBulkUpdateItem[] = modifiedRows.map((r) => ({
      rowNumber: r.rowNumber,
      draft: r.draft,
      validation: r.validation,
    }));

    setSubmitting(true);
    setProgress({ completed: 0, total: prepared.length });
    setResultSummary(null);

    try {
      const result = await bulkUpdateStudents({
        items: prepared,
        institutions,
        onProgress: (completed, total) => setProgress({ completed, total }),
      });

      setResultSummary(result);

      if (result.updated.length > 0) {
        const updatedIds = new Set(result.updated.map((u) => u.studentUuid));
        // Promote saved values to `original` so those rows become Unchanged
        setRows((prev) =>
          prev.map((d) => {
            if (!updatedIds.has(d.studentUuid)) return d;
            const v = validateBulkUpdateDraft(d, { institutions, knownClasses, isBn });
            return {
              ...d,
              studentName: d.studentName.trim().toUpperCase(),
              studentNameBn: d.studentNameBn.trim(),
              className: v.resolvedClassName,
              institutionId: v.resolvedInstitutionId,
              institutionHint: "",
              gender: v.normalizedGender,
              dateOfBirth: v.normalizedDob,
              fatherName: d.fatherName.trim().toUpperCase(),
              motherName: d.motherName.trim().toUpperCase(),
              status: v.normalizedStatus,
              newPhoto: undefined,
              photoAction: "keep",
              classOutOfSync: false,
              original: {
                studentName: d.studentName.trim().toUpperCase(),
                studentNameBn: d.studentNameBn.trim(),
                className: v.resolvedClassName,
                section: d.section.trim(),
                roll: d.roll.trim(),
                gender: v.normalizedGender,
                dateOfBirth: v.normalizedDob,
                fatherName: d.fatherName.trim().toUpperCase(),
                motherName: d.motherName.trim().toUpperCase(),
                phone: d.phone.trim(),
                address: d.address.trim(),
                institutionId: v.resolvedInstitutionId,
                status: v.normalizedStatus,
              },
            };
          })
        );

        await Promise.all([
          qc.invalidateQueries({ queryKey: ["students"] }),
          qc.invalidateQueries({ queryKey: ["registrations"] }),
          qc.invalidateQueries({ queryKey: ["registration-class-names"] }),
          qc.invalidateQueries({ queryKey: ["payments"] }),
          qc.invalidateQueries({ queryKey: ["results"] }),
          qc.invalidateQueries({ queryKey: ["certificates"] }),
          qc.invalidateQueries({ queryKey: ["admit_cards"] }),
          qc.invalidateQueries({ queryKey: ["admit-cards"] }),
          qc.invalidateQueries({ queryKey: ["dashboard"] }),
          qc.invalidateQueries({ queryKey: ["institutions"] }),
        ]);

        toast(
          result.failed.length > 0 ? "info" : "success",
          bi(
            `${result.updated.length} জন শিক্ষার্থীর তথ্য আপডেট হয়েছে${result.failed.length ? ` (${result.failed.length}টি ব্যর্থ)` : ""}`,
            `Updated ${result.updated.length} student(s)${result.failed.length ? ` (${result.failed.length} failed)` : ""}`
          )
        );
      } else {
        toast("error", bi("কোনো শিক্ষার্থী আপডেট করা যায়নি", "Failed to update any student"));
      }
    } catch (err: any) {
      toast("error", err?.message || bi("বাল্ক আপডেট ব্যর্থ হয়েছে", "Bulk update failed"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadUpdatedExcel = () => {
    if (!resultSummary || resultSummary.updated.length === 0) return;
    downloadExcel({
      filename: `bulk-updated-students-${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: "Updated Students",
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
      rows: resultSummary.updated.map((r, i) => ({
        sn: i + 1,
        studentCode: r.studentCode,
        registrationNumber: r.registrationNumber || "-",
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

  const canSubmit = !submitting && modifiedRows.length > 0;

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={instFetching || loadingStudents || submitting} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <Link
                href="/super-admin/students"
                className={`inline-flex items-center gap-1 text-xs font-medium transition-colors ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {bi("শিক্ষার্থী তালিকা", "Students")}
              </Link>
              <span className={isDark ? "text-zinc-700" : "text-zinc-300"}>/</span>
              <Link
                href="/super-admin/bulk-registration"
                className={`text-xs font-medium transition-colors ${
                  isDark ? "text-zinc-400 hover:text-white" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                {bi("বাল্ক নিবন্ধন", "Bulk Registration")}
              </Link>
            </div>
            <h1 className={`text-2xl font-bold tracking-tight flex items-center gap-2.5 ${isDark ? "text-white" : "text-zinc-900"}`}>
              <UserCog className="h-6 w-6 text-brand-accent" />
              {bi("বাল্ক শিক্ষার্থী আপডেট", "Bulk Student Update")}
            </h1>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {bi(
                "বিদ্যমান শিক্ষার্থীদের তালিকা লোড করে সরাসরি সম্পাদনা করুন অথবা Excel/CSV আপলোড করে একসাথে অনেক শিক্ষার্থীর তথ্য ও ছবি আপডেট করুন।",
                "Load existing students to edit inline, or upload/paste a CSV/Excel file matched by Student ID, Reg No, or Exam Roll to update many records at once."
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={downloadBulkUpdateTemplate}
              className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors ${
                isDark
                  ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {bi("আপডেট টেমপ্লেট (.xlsx)", "Update Template (.xlsx)")}
            </button>
            {rows.length > 0 && (
              <button
                type="button"
                onClick={() => exportBulkUpdateExcel(rows, institutions, instName)}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors ${
                  isDark
                    ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Download className="h-3.5 w-3.5" />
                {bi("লোডকৃত তালিকা এক্সেল (.xlsx)", "Export Loaded (.xlsx)")}
              </button>
            )}
          </div>
        </div>

        {/* Step 1: Load Students & Import Controls */}
        <div className={`${card} p-5 space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                {bi("১. শিক্ষার্থী লোড এবং ফাইল ইমপোর্ট", "1. Load Students & Import Updates")}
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
                disabled={bulkPhotoBusy || rows.length === 0}
                onClick={() => bulkPhotoInputRef.current?.click()}
                title={bi(
                  "ছবির ফাইলের নাম Student ID, Exam Roll, Reg No বা নামের সাথে মিলিয়ে যুক্ত হবে",
                  "Matches filenames to Student ID, Reg No, Exam Roll, Roll, or Student Name (WebP <= 60 KB)"
                )}
                className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md text-xs font-medium border transition-colors disabled:opacity-50 ${
                  isDark
                    ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                {bulkPhotoBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Images className="h-3.5 w-3.5" />}
                {bi("একাধিক ছবি আপলোড", "Upload Photos")}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("প্রতিষ্ঠান ফিল্টার", "Filter by Institution")}
              </label>
              <Select
                value={filterInstitutionId}
                onChange={(e) => setFilterInstitutionId(e.target.value)}
                options={[
                  { label: bi("সকল প্রতিষ্ঠান", "All Institutions"), value: "" },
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
                {bi("শ্রেণী ফিল্টার", "Filter by Class")}
              </label>
              <Select
                value={filterClassName}
                onChange={(e) => setFilterClassName(e.target.value)}
                options={[
                  { label: bi("সকল শ্রেণী", "All Classes"), value: "" },
                  ...knownClasses.map((cls) => ({ label: cls, value: cls })),
                ]}
                className={inputCls}
              />
            </div>

            <div>
              <label className={`block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                {bi("খুঁজুন (লোডের পর)", "Search Loaded Rows")}
              </label>
              <div className="relative">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 ${isDark ? "text-zinc-500" : "text-zinc-400"}`} />
                <Input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder={bi("নাম, আইডি, রোল, রেজি নং...", "Name, Student ID, roll, reg no...")}
                  className={`pl-8 ${inputCls}`}
                />
              </div>
            </div>

            <button
              type="button"
              disabled={loadingStudents || !sessionId}
              onClick={handleLoadStudents}
              className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md text-xs font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {loadingStudents ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {bi("শিক্ষার্থী লোড করুন", "Load Students")}
            </button>
          </div>
        </div>

        {/* Completion Banner */}
        {resultSummary && (
          <div
            className={`${card} p-5 border-l-4 ${
              resultSummary.updated.length > 0 ? "border-l-emerald-500" : "border-l-rose-500"
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-emerald-500 mt-0.5 shrink-0" />
                <div>
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {bi(
                      `আপডেট সম্পন্ন: ${resultSummary.updated.length} জন শিক্ষার্থী আপডেট হয়েছে`,
                      `Update Complete: ${resultSummary.updated.length} Student(s) Updated`
                    )}
                  </h3>
                  {resultSummary.failed.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {resultSummary.failed.slice(0, 5).map((f) => (
                        <p key={`${f.rowNumber}-${f.studentCode}`} className="text-xs text-rose-500">
                          Row #{f.rowNumber} ({f.studentCode} · {f.studentName}): {f.reason}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {resultSummary.updated.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadUpdatedExcel}
                    className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium border ${
                      isDark
                        ? "border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {bi("আপডেট তালিকা (.xlsx)", "Export Updated (.xlsx)")}
                  </button>
                )}
                <Link
                  href="/super-admin/students"
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90"
                >
                  {bi("শিক্ষার্থী দেখুন", "View Students")}
                </Link>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Editable Grid */}
        <div className={card}>
          <div
            className={`px-5 py-4 border-b flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 ${
              isDark ? "border-white/[0.06]" : "border-zinc-100"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <h2 className={`text-sm font-semibold mr-2 ${isDark ? "text-white" : "text-zinc-900"}`}>
                {bi("২. শিক্ষার্থী তথ্য সম্পাদনা ও যাচাই", "2. Review & Edit Students")}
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
                onClick={() => setFilterMode("modified")}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  filterMode === "modified"
                    ? "bg-amber-600 text-white"
                    : isDark
                    ? "bg-amber-500/10 text-amber-400 hover:bg-amber-500/20"
                    : "bg-amber-50 text-amber-700 hover:bg-amber-100"
                }`}
              >
                {bi(`পরিবর্তিত (${modifiedRows.length})`, `Modified (${modifiedRows.length})`)}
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
              <button
                type="button"
                onClick={() => setFilterMode("unchanged")}
                className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  filterMode === "unchanged"
                    ? "bg-zinc-700 text-white"
                    : isDark
                    ? "bg-white/[0.05] text-zinc-400 hover:text-white"
                    : "bg-zinc-100 text-zinc-600 hover:text-zinc-900"
                }`}
              >
                {bi(`অপরিবর্তিত (${unchangedRows.length})`, `Unchanged (${unchangedRows.length})`)}
              </button>
            </div>

            {rows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {modifiedRows.length + invalidRows.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRevertAll}
                    className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium border ${
                      isDark
                        ? "border-white/[0.1] text-zinc-300 hover:bg-white/[0.06]"
                        : "border-zinc-200 text-zinc-700 hover:bg-zinc-50"
                    }`}
                  >
                    <RotateCcw className="h-3 w-3" />
                    {bi("পরিবর্তন বাতিল", "Revert All")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setRows([]);
                    setFilterMode("all");
                  }}
                  className={`inline-flex items-center gap-1 h-8 px-2.5 rounded text-xs font-medium ${
                    isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {bi("তালিকা খালি করুন", "Clear Grid")}
                </button>
              </div>
            )}
          </div>

          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
              <div className="h-14 w-14 rounded-md flex items-center justify-center mb-4 bg-brand-accent-soft">
                <UserCog className="h-7 w-7 text-brand-accent" />
              </div>
              <p className={`text-sm font-medium ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>
                {bi("শিক্ষার্থী লোড করুন বা CSV/Excel আপলোড করুন", "Load students or upload a CSV/Excel file")}
              </p>
              <p className={`text-xs mt-1 max-w-md ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                {bi(
                  "উপর থেকে প্রতিষ্ঠান/শ্রেণী নির্বাচন করে 'শিক্ষার্থী লোড করুন' ক্লিক করুন, অথবা Student ID / Reg No / Exam Roll সহ Excel ফাইল আপলোড করুন।",
                  "Select an institution/class above and click Load Students, or upload an Excel/CSV file containing Student ID, Reg No, or Exam Roll."
                )}
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[2050px] text-left border-collapse">
                  <thead>
                    <tr
                      className={`border-b text-[10px] font-semibold uppercase tracking-wider ${
                        isDark
                          ? "border-white/[0.06] bg-white/[0.02] text-zinc-400"
                          : "border-zinc-200 bg-zinc-50 text-zinc-500"
                      }`}
                    >
                      <th className="px-3 py-2.5 w-10">#</th>
                      <th className="px-2 py-2.5 min-w-[130px]">{bi("অবস্থা", "State")}</th>
                      <th className="px-2 py-2.5 min-w-[155px]">{bi("আইডি / রেজি / রোল", "Student ID / Reg")}</th>
                      <th className="px-2 py-2.5 min-w-[110px]">{bi("ছবি", "Photo")}</th>
                      <th className="px-2 py-2.5 min-w-[170px]">{bi("শিক্ষার্থীর নাম (EN) *", "Student Name (EN) *")}</th>
                      <th className="px-2 py-2.5 min-w-[150px]">{bi("বাংলা নাম", "Bangla Name")}</th>
                      <th className="px-2 py-2.5 min-w-[125px]">{bi("শ্রেণী *", "Class *")}</th>
                      <th className="px-2 py-2.5 min-w-[80px]">{bi("সেকশন", "Section")}</th>
                      <th className="px-2 py-2.5 min-w-[75px]">{bi("রোল", "Roll")}</th>
                      <th className="px-2 py-2.5 min-w-[100px]">{bi("লিঙ্গ", "Gender")}</th>
                      <th className="px-2 py-2.5 min-w-[115px]">{bi("জন্ম তারিখ", "DOB")}</th>
                      <th className="px-2 py-2.5 min-w-[160px]">{bi("পিতার নাম *", "Father Name *")}</th>
                      <th className="px-2 py-2.5 min-w-[150px]">{bi("মাতার নাম", "Mother Name")}</th>
                      <th className="px-2 py-2.5 min-w-[115px]">{bi("ফোন", "Phone")}</th>
                      <th className="px-2 py-2.5 min-w-[145px]">{bi("ঠিকানা", "Address")}</th>
                      <th className="px-2 py-2.5 min-w-[205px]">{bi("প্রতিষ্ঠান *", "Institution *")}</th>
                      <th className="px-2 py-2.5 min-w-[115px]">{bi("স্ট্যাটাস", "Status")}</th>
                      <th className="px-2 py-2.5 w-10"></th>
                    </tr>
                    {/* One-click whole-column setter row */}
                    <tr
                      className={`border-b ${
                        isDark
                          ? "border-white/[0.08] bg-white/[0.03]"
                          : "border-zinc-200 bg-zinc-100/70"
                      }`}
                    >
                      <td className="px-3 py-1.5" />
                      <td colSpan={3} className="px-2 py-1.5">
                        <span className="text-[10px] font-semibold text-brand-accent whitespace-nowrap">
                          {bi(
                            `এক ক্লিকে কলাম বদলান (${searchedRows.length} সারি):`,
                            `Set whole column (${searchedRows.length} rows):`
                          )}
                        </span>
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব নাম...", "All names...")}
                          applyTitle={bi("সব সারির নাম বদলান", "Set Student Name for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          uppercase
                          onApply={(v) =>
                            applyColumnValue(bi("শিক্ষার্থীর নাম", "Student Name"), v, (d) => ({
                              ...d,
                              studentName: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব বাংলা নাম...", "All Bangla...")}
                          applyTitle={bi("সব সারির বাংলা নাম বদলান", "Set Bangla Name for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("বাংলা নাম", "Bangla Name"), v, (d) => ({
                              ...d,
                              studentNameBn: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <select
                          value=""
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            applyColumnValue(bi("শ্রেণী", "Class"), val, (d) => ({
                              ...d,
                              className: val,
                            }));
                          }}
                          className={`h-7 ${cellSelectCls}`}
                        >
                          <option value="">{bi("সব শ্রেণী...", "Set all class...")}</option>
                          {knownClasses.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব সেকশন", "Section")}
                          applyTitle={bi("সব সারির সেকশন বদলান", "Set Section for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("সেকশন", "Section"), v, (d) => ({
                              ...d,
                              section: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("রোল", "Roll")}
                          applyTitle={bi("সব সারির রোল বদলান", "Set Roll for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("রোল", "Roll"), v, (d) => ({
                              ...d,
                              roll: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <select
                          value=""
                          onChange={(e) => {
                            const val = e.target.value as BulkUpdateDraft["gender"] | "";
                            if (!val) return;
                            applyColumnValue(bi("লিঙ্গ", "Gender"), val, (d) => ({
                              ...d,
                              gender: val,
                            }));
                          }}
                          className={`h-7 ${cellSelectCls}`}
                        >
                          <option value="">{bi("সব লিঙ্গ...", "Set gender...")}</option>
                          <option value="MALE">{bi("পুরুষ", "MALE")}</option>
                          <option value="FEMALE">{bi("মহিলা", "FEMALE")}</option>
                          <option value="OTHER">{bi("অন্যান্য", "OTHER")}</option>
                        </select>
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder="YYYY-MM-DD"
                          applyTitle={bi("সব সারির জন্ম তারিখ বদলান", "Set DOB for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("জন্ম তারিখ", "DOB"), v, (d) => ({
                              ...d,
                              dateOfBirth: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব পিতা...", "All father...")}
                          applyTitle={bi("সব সারির পিতার নাম বদলান", "Set Father Name for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          uppercase
                          onApply={(v) =>
                            applyColumnValue(bi("পিতার নাম", "Father Name"), v, (d) => ({
                              ...d,
                              fatherName: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব মাতা...", "All mother...")}
                          applyTitle={bi("সব সারির মাতার নাম বদলান", "Set Mother Name for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          uppercase
                          onApply={(v) =>
                            applyColumnValue(bi("মাতার নাম", "Mother Name"), v, (d) => ({
                              ...d,
                              motherName: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব ফোন...", "All phone...")}
                          applyTitle={bi("সব সারির ফোন বদলান", "Set Phone for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("ফোন", "Phone"), v, (d) => ({
                              ...d,
                              phone: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <ColumnBulkTextSetter
                          placeholder={bi("সব ঠিকানা...", "All address...")}
                          applyTitle={bi("সব সারির ঠিকানা বদলান", "Set Address for all matching rows")}
                          inputClassName={`h-7 ${cellInputCls}`}
                          isDark={isDark}
                          onApply={(v) =>
                            applyColumnValue(bi("ঠিকানা", "Address"), v, (d) => ({
                              ...d,
                              address: v,
                            }))
                          }
                        />
                      </td>
                      <td className="px-1.5 py-1.5">
                        <select
                          value=""
                          onChange={(e) => {
                            const id = e.target.value;
                            if (!id) return;
                            const found = institutions.find((inst) => inst.id === id);
                            const label = found ? instName(found.name, found.id) : id;
                            applyColumnValue(bi("প্রতিষ্ঠান", "Institution"), label, (d) => ({
                              ...d,
                              institutionId: id,
                              institutionHint: "",
                            }));
                          }}
                          className={`h-7 ${cellSelectCls}`}
                        >
                          <option value="">{bi("এক ক্লিকে প্রতিষ্ঠান...", "Set all institution...")}</option>
                          {sortedInstitutions.map((inst) => (
                            <option key={inst.id} value={inst.id}>
                              {instName(inst.name, inst.id)}{inst.code ? ` (${inst.code})` : ""}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1.5 py-1.5">
                        <select
                          value=""
                          onChange={(e) => {
                            const val = e.target.value as BulkUpdateStatus | "";
                            if (!val) return;
                            applyColumnValue(bi("স্ট্যাটাস", "Status"), val, (d) => ({
                              ...d,
                              status: val,
                            }));
                          }}
                          className={`h-7 ${cellSelectCls}`}
                        >
                          <option value="">{bi("সব স্ট্যাটাস...", "Set status...")}</option>
                          <option value="ACTIVE">ACTIVE</option>
                          <option value="INACTIVE">INACTIVE</option>
                          <option value="PENDING">PENDING</option>
                          <option value="SUSPENDED">SUSPENDED</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5" />
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${isDark ? "divide-white/[0.05]" : "divide-zinc-100"}`}>
                    {paginatedRows.map(({ rowNumber, draft, validation }) => {
                      const shownPhoto =
                        draft.photoAction === "set"
                          ? draft.newPhoto
                          : draft.photoAction === "clear"
                          ? ""
                          : existingPhotoMap[draft.studentUuid] || "";

                      return (
                        <tr
                          key={draft.rowKey}
                          className={
                            !validation.valid
                              ? isDark
                                ? "bg-rose-500/[0.04]"
                                : "bg-rose-50/50"
                              : validation.dirty
                              ? isDark
                                ? "bg-amber-500/[0.04]"
                                : "bg-amber-50/40"
                              : isDark
                              ? "hover:bg-white/[0.02]"
                              : "hover:bg-zinc-50/60"
                          }
                        >
                          <td className={`px-3 py-2 text-xs font-mono ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                            {rowNumber}
                          </td>
                          <td className="px-2 py-2">
                            {!validation.valid ? (
                              <span
                                title={validation.errors.join(" · ")}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-600 dark:text-rose-400 whitespace-nowrap"
                              >
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                {validation.errors[0]}
                              </span>
                            ) : validation.dirty ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                {bi("পরিবর্তিত", "Modified")}
                              </span>
                            ) : (
                              <span className={`text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                                {bi("অপরিবর্তিত", "Unchanged")}
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 font-mono text-[11px]">
                            <div className={isDark ? "text-zinc-200 font-semibold" : "text-zinc-800 font-semibold"}>
                              {draft.studentCode}
                            </div>
                            <div className={`text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                              {draft.registrationNumber || "-"}
                              {draft.examRoll ? ` · ${draft.examRoll}` : ""}
                            </div>
                          </td>
                          <td className="px-1.5 py-1.5">
                            {photoBusyKeys[draft.rowKey] ? (
                              <div className="inline-flex items-center gap-1 h-8 px-2 text-[11px] text-zinc-400">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              </div>
                            ) : shownPhoto ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => triggerRowPhotoPicker(draft.rowKey)}
                                  title={bi("ছবি পরিবর্তন করুন", "Change photo")}
                                  className="relative h-8 w-8 rounded overflow-hidden border border-white/15 shrink-0 hover:opacity-85"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={shownPhoto} alt="" className="h-full w-full object-cover" />
                                </button>
                                {draft.photoAction === "set" && draft.newPhoto && (
                                  <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                                    {formatPhotoKb(draft.newPhoto)}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRows((prev) =>
                                      prev.map((r) =>
                                        r.rowKey === draft.rowKey
                                          ? { ...r, newPhoto: undefined, photoAction: "clear" }
                                          : r
                                      )
                                    )
                                  }
                                  title={bi("ছবি মুছুন", "Clear photo")}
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
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              value={draft.studentNameBn}
                              onChange={(e) => updateRowField(draft.rowKey, "studentNameBn", e.target.value)}
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={
                                knownClasses.includes(validation.resolvedClassName)
                                  ? validation.resolvedClassName
                                  : draft.className
                              }
                              onChange={(e) => updateRowField(draft.rowKey, "className", e.target.value)}
                              className={cellSelectCls}
                            >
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
                              value={draft.section}
                              onChange={(e) => updateRowField(draft.rowKey, "section", e.target.value)}
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              value={draft.roll}
                              onChange={(e) => updateRowField(draft.rowKey, "roll", e.target.value)}
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={draft.gender}
                              onChange={(e) =>
                                updateRowField(draft.rowKey, "gender", e.target.value as BulkUpdateDraft["gender"])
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
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              value={draft.phone}
                              onChange={(e) => updateRowField(draft.rowKey, "phone", e.target.value)}
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <input
                              value={draft.address}
                              onChange={(e) => updateRowField(draft.rowKey, "address", e.target.value)}
                              className={cellInputCls}
                            />
                          </td>
                          <td className="px-1.5 py-1.5">
                            <select
                              value={validation.resolvedInstitutionId || draft.institutionHint}
                              onChange={(e) => {
                                const id = e.target.value;
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.rowKey === draft.rowKey
                                      ? { ...r, institutionId: id, institutionHint: "" }
                                      : r
                                  )
                                );
                              }}
                              className={`${cellSelectCls} ${
                                !validation.resolvedInstitutionId ? "border-rose-500 text-rose-500" : ""
                              }`}
                            >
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
                          <td className="px-1.5 py-1.5">
                            <select
                              value={draft.status}
                              onChange={(e) =>
                                updateRowField(draft.rowKey, "status", e.target.value as BulkUpdateStatus)
                              }
                              className={cellSelectCls}
                            >
                              <option value="ACTIVE">ACTIVE</option>
                              <option value="INACTIVE">INACTIVE</option>
                              <option value="PENDING">PENDING</option>
                              <option value="SUSPENDED">SUSPENDED</option>
                            </select>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            {validation.dirty && (
                              <button
                                type="button"
                                onClick={() => handleRevertRow(draft.rowKey)}
                                title={bi("পূর্বের অবস্থায় ফেরান", "Revert row")}
                                className={`p-1 rounded transition-colors ${
                                  isDark
                                    ? "text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                                    : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                                }`}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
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
                    {bi(`পৃষ্ঠা ${safePage} / ${totalPages}`, `Page ${safePage} of ${totalPages}`)}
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
                      `লোডকৃত: ${validatedRows.length} · পরিবর্তিত (প্রস্তুত): ${modifiedRows.length} · ত্রুটি: ${invalidRows.length}`,
                      `Loaded: ${validatedRows.length} · Modified (Ready): ${modifiedRows.length} · Needs fix: ${invalidRows.length}`
                    )}
                  </p>
                  <p className={isDark ? "text-zinc-500" : "text-zinc-500"}>
                    {bi(
                      "শুধুমাত্র পরিবর্তিত ও বৈধ সারিগুলো আপডেট হবে এবং নিবন্ধন, ফলাফল, সার্টিফিকেট ও প্রবেশপত্রে নাম/শ্রেণী/প্রতিষ্ঠান সিঙ্ক হবে।",
                      "Only valid modified rows are saved; name, class, and institution changes sync to registrations, results, certificates, and admit cards."
                    )}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={handleSubmitUpdates}
                  className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-md text-sm font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity shrink-0"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {progress
                        ? bi(
                            `আপডেট হচ্ছে (${progress.completed}/${progress.total})...`,
                            `Updating (${progress.completed}/${progress.total})...`
                          )
                        : bi("আপডেট হচ্ছে...", "Updating...")}
                    </>
                  ) : (
                    <>
                      <UserCog className="h-4 w-4" />
                      {bi(
                        `${modifiedRows.length} জন শিক্ষার্থী আপডেট করুন`,
                        `Update ${modifiedRows.length} Student(s)`
                      )}
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Paste Modal */}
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
                {bi("Excel / Google Sheets থেকে আপডেট পেস্ট করুন", "Paste Update Rows from Excel or Google Sheets")}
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
                "প্রতিটি সারিতে ম্যাচিংয়ের জন্য Student ID, Reg No বা Exam Roll কলাম দিন — বাকি যে কলামগুলো দেবেন শুধুমাত্র সেগুলোই আপডেট হবে।",
                "Include Student ID, Reg No, or Exam Roll to match each student. Only columns included in your pasted sheet will be updated."
              )}
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={9}
              placeholder={"Student ID\tStudent Name\tClass\tPhone\nSTU-2026-0001\tMD. ABDUR RAHMAN\tSix\t01711000001"}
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
                {bi("মিলিয়ে লোড করুন", "Match & Load Rows")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
