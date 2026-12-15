"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { Pagination } from "@/components/ui/pagination";
import { useTableSelection } from "@/hooks/use-table-selection";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { cn } from "@/lib/utils/helpers";
import { LoadingBar } from "@/components/ui/loading-bar";
import { useAdmitCards } from "@/lib/storage/admit-cards";
import { useExams } from "@/lib/storage/exams";
import { useClasses } from "@/lib/storage/classes";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useBranding, BRANDING_DEFAULTS, type BrandingSettings } from "@/lib/storage/branding";
import { useInstitutionName } from "@/lib/storage/institutions";
import { openPrintWindow } from "@/lib/pdf/admit-card-pdf";
import { exportOmrSheetsPdf, printOmrSheets } from "@/lib/pdf/omr-sheet-canvas";
import { OmrSheetTemplate } from "@/components/omr/omr-sheet-template";
import { generateComplexUniqueSerials, type OmrSheetView } from "@/lib/omr/omr-spec";
import type { AdmitCard } from "@/lib/types";
import {
  FileSpreadsheet,
  Download,
  Printer,
  Eye,
  FileDown,
  Search,
  Loader2,
  CheckCircle2,
  XCircle,
  X,
  RotateCcw,
} from "lucide-react";

const MIN_OMR_DOWNLOAD = 1;
const MAX_OMR_DOWNLOAD = 200;
const DEFAULT_PAGE_SIZE = 50;

type SheetMode = "students" | "blank";

type OmrProgress = {
  action: "pdf" | "print";
  phase: "rendering" | "completed" | "error";
  percent: number;
  completed: number;
  total: number;
  message: string;
};

type PrintStaging = {
  items: Array<{ view: OmrSheetView; qrDataUrl: string }>;
  win: Window;
};

export default function ExamPapersOmrPage() {
  const { theme } = useTheme();
  const { lang: language } = useLang();
  const { toast } = useToast();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const bi = (bn: string, en: string) => (isBn ? bn : en);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id;
  const { data: cards = [], isFetching } = useAdmitCards(sessionId, 1, 1000);
  const { data: exams = [] } = useExams(sessionId, 1, 100);
  const { data: classes = [] } = useClasses();
  const { data: brandData } = useBranding();
  const brand: BrandingSettings = { ...BRANDING_DEFAULTS, ...(brandData ?? {}) };
  // Stored admit_cards carry Bangla institution_name; English UI renders name_en.
  const instName = useInstitutionName();

  const [mode, setMode] = useState<SheetMode>("students");
  const [examId, setExamId] = useState("");
  const [className, setClassName] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [search, setSearch] = useState("");
  const [fillBubbles, setFillBubbles] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  // Blank mode controls (1..200)
  const [blankCount, setBlankCount] = useState(50);
  const [blankCountText, setBlankCountText] = useState("50");

  // Editable 3 OMR header titles (auto-synced to brand + exam unless edited)
  const [title1, setTitle1] = useState("");
  const [title2, setTitle2] = useState("");
  const [title3, setTitle3] = useState("");
  const [titlesCustomized, setTitlesCustomized] = useState(false);

  const exam = useMemo(() => exams.find((e) => e.id === examId), [exams, examId]);
  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);
  const classOptions = exam
    ? exam.classes.map((id) => classMap.get(id) || "").filter(Boolean)
    : classes.map((c) => c.name);

  const selectedClassId = classes.find((c) => c.name === className)?.id || "";
  const subjectOptions = useMemo(() => {
    if (!exam) return [];
    const filtered = selectedClassId
      ? exam.subjects.filter(
          (s) => (s.classId || "") === selectedClassId || (!s.classId && exam.classes[0] === selectedClassId)
        )
      : exam.subjects;
    return filtered.map((s, idx) => ({
      id: s.id,
      code: String(101 + idx),
      name: s.name,
    }));
  }, [exam, selectedClassId]);

  const selectedSubject = useMemo(
    () => subjectOptions.find((s) => s.id === subjectId),
    [subjectOptions, subjectId]
  );

  const toBengaliDigits = (value: string) =>
    value.replace(/\d/g, (digit) => "০১২৩৪৫৬৭৮৯"[Number(digit)]);

  // Sync default 3 titles from Branding + Exam (Bengali header without English brand prefix)
  const defaultTitle1 = brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন";
  const defaultTitle2 = "পরীক্ষা নিয়ন্ত্রণ বিভাগ";
  const defaultTitle3 = exam
    ? `${exam.name}${exam.academicYear ? ` (${toBengaliDigits(exam.academicYear)})` : ""}`
    : currentSession?.name
    ? `পরীক্ষা ${toBengaliDigits(currentSession.name)}`
    : "পরীক্ষা ২০২৬";

  useEffect(() => {
    if (titlesCustomized) return;
    setTitle1(defaultTitle1);
    setTitle2(defaultTitle2);
    setTitle3(defaultTitle3);
  }, [defaultTitle1, defaultTitle2, defaultTitle3, titlesCustomized]);

  const resetTitles = () => {
    setTitlesCustomized(false);
    setTitle1(defaultTitle1);
    setTitle2(defaultTitle2);
    setTitle3(defaultTitle3);
  };

  // Filtered student admit-card rows
  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((c) => {
      if (exam && c.examName !== exam.name) return false;
      if (className && c.className !== className) return false;
      if (!q) return true;
      return `${c.studentName} ${c.registrationNumber} ${c.roll} ${c.institutionName} ${instName(c.institutionName)} ${c.examCenter}`
        .toLowerCase()
        .includes(q);
    });
  }, [cards, exam, className, search, instName]);

  const totalPages = Math.max(1, Math.ceil(filteredCards.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCards = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredCards.slice(start, start + pageSize);
  }, [filteredCards, safePage, pageSize]);

  const selection = useTableSelection(paginatedCards);
  const selectedCards = useMemo(
    () => filteredCards.filter((c) => selection.isSelected(c.id)),
    [filteredCards, selection]
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [search, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
    setSubjectId("");
    selection.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, className]);

  const handleToggleRow = (id: string) => {
    if (!selection.isSelected(id) && selection.selectedCount >= MAX_OMR_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি OMR শিট ডাউনলোড করা যাবে`,
          `Maximum ${MAX_OMR_DOWNLOAD} sheets can be selected at a time`
        )
      );
      return;
    }
    selection.toggle(id);
  };

  const handleToggleAllPage = () => {
    if (selection.allSelected) {
      selection.toggleAll();
      return;
    }
    if (paginatedCards.length > MAX_OMR_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি OMR শিট ডাউনলোড করা যাবে`,
          `Maximum ${MAX_OMR_DOWNLOAD} sheets can be selected at a time`
        )
      );
      return;
    }
    selection.toggleAll();
  };

  // Shared QR payload kept identical across every generated OMR page
  const getSharedQrText = () => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const base = origin ? `${origin}/result` : "/result";
    return exam?.code ? `${base}?exam=${encodeURIComponent(exam.code)}` : base;
  };

  // Assemble OmrSheetView list with fixed random outer digits + incrementing middle 3 digits
  const buildStudentOmrViews = (items: AdmitCard[], reserveBatch = true): OmrSheetView[] => {
    const sharedQrText = getSharedQrText();
    const serials = generateComplexUniqueSerials(items.length, { reserveBatch });
    return items.map((card, idx) => {
      const serial = serials[idx];
      return {
        key: `${card.id}-${serial}`,
        title1: title1 || defaultTitle1,
        title2: title2 || defaultTitle2,
        title3: title3 || defaultTitle3,
        serialNumber: serial,
        subjectCode: selectedSubject?.code || "",
        subjectName: selectedSubject?.name || "",
        roll: card.roll,
        registrationNumber: card.registrationNumber,
        studentName: card.studentName,
        className: card.className,
        studentMeta: `${card.className}${card.institutionName ? ` · ${instName(card.institutionName)}` : ""}`,
        fillBubbles,
        qrText: sharedQrText,
      };
    });
  };

  const buildBlankOmrViews = (count: number, reserveBatch = true): OmrSheetView[] => {
    const clamped = Math.max(MIN_OMR_DOWNLOAD, Math.min(MAX_OMR_DOWNLOAD, count));
    const serials = generateComplexUniqueSerials(clamped, { reserveBatch });
    const sharedQrText = getSharedQrText();
    return serials.map((serial, i) => ({
      key: `blank-${serial}-${i}`,
      title1: title1 || defaultTitle1,
      title2: title2 || defaultTitle2,
      title3: title3 || defaultTitle3,
      serialNumber: serial,
      className: className || "",
      subjectCode: selectedSubject?.code || "",
      subjectName: selectedSubject?.name || "",
      fillBubbles: Boolean(selectedSubject?.code && fillBubbles),
      qrText: sharedQrText,
    }));
  };

  // Preview + Export state
  const [preview, setPreview] = useState<{ view: OmrSheetView; qrDataUrl: string } | null>(null);
  const previewBodyRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(0.5);

  const [progress, setProgress] = useState<OmrProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [printStaging, setPrintStaging] = useState<PrintStaging | null>(null);
  const printRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isExporting = Boolean(progress && progress.phase === "rendering");

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (progress?.phase !== "completed") return;
    const t = window.setTimeout(() => {
      setProgress((prev) => (prev?.phase === "completed" ? null : prev));
    }, 6000);
    return () => window.clearTimeout(t);
  }, [progress?.phase]);

  useEffect(() => {
    if (!preview) return;
    const el = previewBodyRef.current;
    if (!el) return;
    const W = 793.7;
    const H = 1122.5;
    const compute = () => {
      const availW = el.clientWidth - 32;
      const availH = el.clientHeight - 32;
      if (availW <= 0 || availH <= 0) return;
      setPreviewScale(Math.max(0.15, Math.min(1, Math.min(availW / W, availH / H))));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    window.addEventListener("resize", compute);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", compute);
    };
  }, [preview]);

  const makeQrDataUrl = async (text: string): Promise<string> => {
    try {
      const { default: QRCode } = await import("qrcode");
      return await QRCode.toDataURL(text, {
        margin: 1,
        width: 200,
        color: { dark: "#000000", light: "#ffffff" },
      });
    } catch {
      return "";
    }
  };

  const handlePreviewView = async (view: OmrSheetView) => {
    const qrDataUrl = await makeQrDataUrl(view.qrText);
    setPreview({ view, qrDataUrl });
  };

  const handleDownloadPdf = async (views: OmrSheetView[], filename: string) => {
    if (views.length < MIN_OMR_DOWNLOAD || isExporting) return;
    if (views.length > MAX_OMR_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি শিট ডাউনলোড করা যাবে`,
          `Maximum ${MAX_OMR_DOWNLOAD} sheets can be downloaded at a time`
        )
      );
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setProgress({
      action: "pdf",
      phase: "rendering",
      percent: 5,
      completed: 0,
      total: views.length,
      message: bi(
        `OMR পিডিএফ তৈরি হচ্ছে: ০ / ${views.length}...`,
        `Generating OMR PDF: 0 / ${views.length}...`
      ),
    });

    try {
      await exportOmrSheetsPdf(views, filename, {
        signal: controller.signal,
        onProgress: (completed, total) => {
          if (controller.signal.aborted) return;
          const percent = Math.min(98, Math.max(5, Math.round((completed / total) * 98)));
          setProgress({
            action: "pdf",
            phase: "rendering",
            percent,
            completed,
            total,
            message: bi(
              `OMR পিডিএফ তৈরি হচ্ছে: ${completed} / ${total} পাতা`,
              `Generating OMR PDF: ${completed} / ${total} page(s)`
            ),
          });
        },
      });
      if (controller.signal.aborted) return;
      abortRef.current = null;
      setProgress({
        action: "pdf",
        phase: "completed",
        percent: 100,
        completed: views.length,
        total: views.length,
        message: bi(
          `${views.length}টি OMR ফ্রন্ট পেজ ডাউনলোড সম্পন্ন হয়েছে!`,
          `${views.length} OMR front page(s) downloaded!`
        ),
      });
      toast("success", bi("OMR পিডিএফ ডাউনলোড সম্পন্ন হয়েছে", "OMR PDF download complete"));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      abortRef.current = null;
      const msg =
        err instanceof Error
          ? bi(`এক্সপোর্ট ব্যর্থ: ${err.message}`, `Export failed: ${err.message}`)
          : bi("এক্সপোর্ট ব্যর্থ", "Export failed");
      toast("error", msg);
      setProgress({
        action: "pdf",
        phase: "error",
        percent: 0,
        completed: 0,
        total: views.length,
        message: msg,
      });
    }
  };

  const handlePrintViews = async (views: OmrSheetView[]) => {
    if (views.length < MIN_OMR_DOWNLOAD || isExporting) return;
    if (views.length > MAX_OMR_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি শিট প্রিন্ট করা যাবে`,
          `Maximum ${MAX_OMR_DOWNLOAD} sheets can be printed at a time`
        )
      );
      return;
    }
    const win = openPrintWindow();
    if (!win) {
      toast("error", bi("পপ-আপ ব্লক হয়েছে — প্রিন্টের জন্য অনুমতি দিন", "Popup blocked — allow popups to print"));
      return;
    }
    const items = await Promise.all(
      views.map(async (view) => ({ view, qrDataUrl: await makeQrDataUrl(view.qrText) }))
    );
    printRefs.current.clear();
    setPrintStaging({ items, win });
  };

  useEffect(() => {
    if (!printStaging) return;
    const els = printStaging.items
      .map((it) => printRefs.current.get(it.view.key) || null)
      .filter(Boolean) as HTMLElement[];
    if (els.length !== printStaging.items.length) return;
    let stale = false;
    (async () => {
      try {
        await printOmrSheets(printStaging.win, els);
      } catch {
        printStaging.win?.close?.();
        toast("error", bi("প্রিন্ট ব্যর্থ হয়েছে", "Print failed"));
      } finally {
        if (!stale) setPrintStaging(null);
      }
    })();
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printStaging]);

  const handleBulkStudentPdf = () => {
    if (selectedCards.length === 0) return;
    const views = buildStudentOmrViews(selectedCards);
    const fname = `omr-front-pages-${exam?.code || "exam"}-${views.length}.pdf`.replace(/[^\w.-]+/g, "-");
    selection.clear();
    void handleDownloadPdf(views, fname);
  };

  const handleBulkStudentPrint = () => {
    if (selectedCards.length === 0) return;
    const views = buildStudentOmrViews(selectedCards);
    selection.clear();
    void handlePrintViews(views);
  };

  const handleBlankPdf = () => {
    const count = Math.max(MIN_OMR_DOWNLOAD, Math.min(MAX_OMR_DOWNLOAD, blankCount || 1));
    const views = buildBlankOmrViews(count);
    const fname = `omr-blank-${exam?.code || "sheet"}-${count}.pdf`.replace(/[^\w.-]+/g, "-");
    void handleDownloadPdf(views, fname);
  };

  const handleBlankPrint = () => {
    const count = Math.max(MIN_OMR_DOWNLOAD, Math.min(MAX_OMR_DOWNLOAD, blankCount || 1));
    const views = buildBlankOmrViews(count);
    void handlePrintViews(views);
  };

  if (!mounted) return <ExamPapersSkeleton isDark={isDark} />;

  const cardCls = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const inputCls = isDark
    ? "bg-white/[0.04] border-white/[0.08] text-white"
    : "bg-zinc-50 border-zinc-200 text-zinc-900";
  const subtext = isDark ? "text-zinc-500" : "text-zinc-500";
  const labelCls = `block text-[11px] font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`;
  const headCls = `text-[10px] font-medium uppercase tracking-wider ${isDark ? "text-zinc-400" : "text-zinc-500"}`;
  const actionBtn = `p-1.5 rounded transition-colors ${isDark ? "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200" : "text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"}`;

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Header */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
              {bi("পরীক্ষার খাতা / OMR ফ্রন্ট পেজ", "Exam Papers (OMR Front Page)")}
            </h1>
            <p className={`text-sm mt-1 ${subtext}`}>
              {bi(
                `OMR উত্তরপত্রের কভার পেজ তৈরি ও ডাউনলোড করুন (একবারে সর্বনিম্ন ${MIN_OMR_DOWNLOAD} থেকে সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি পিডিএফ)`,
                `Generate & download A4 OMR exam paper front sheets (${MIN_OMR_DOWNLOAD} min to ${MAX_OMR_DOWNLOAD} max PDF pages at a time)`
              )}
            </p>
          </div>

          {/* Mode Toggle */}
          <div className={`inline-flex p-1 rounded-md border ${isDark ? "bg-[#141416] border-white/[0.06]" : "bg-white border-zinc-200"}`}>
            <button
              type="button"
              onClick={() => setMode("students")}
              className={cn(
                "px-3.5 py-1.5 rounded text-xs font-medium transition-colors",
                mode === "students"
                  ? "bg-brand-accent text-brand-accent-fg"
                  : isDark
                  ? "text-zinc-400 hover:text-zinc-200"
                  : "text-zinc-600 hover:text-zinc-900"
              )}
            >
              {bi("শিক্ষার্থীভিত্তিক (প্রি-ফিলড)", "Student Pre-filled")}
            </button>
            <button
              type="button"
              onClick={() => setMode("blank")}
              className={cn(
                "px-3.5 py-1.5 rounded text-xs font-medium transition-colors",
                mode === "blank"
                  ? "bg-brand-accent text-brand-accent-fg"
                  : isDark
                  ? "text-zinc-400 hover:text-zinc-200"
                  : "text-zinc-600 hover:text-zinc-900"
              )}
            >
              {bi("ফাঁকা OMR শিট", "Blank OMR Sheets")}
            </button>
          </div>
        </div>

        {/* Title Customization & Filters */}
        <div className={`${cardCls} p-5 mb-6 space-y-5`}>
          {/* Editable 3 Title Lines */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className={`text-xs font-semibold uppercase tracking-wider ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {bi("OMR শিরোনাম (৩ লাইন)", "OMR Header Titles (3 Lines)")}
              </h2>
              <button
                type="button"
                onClick={resetTitles}
                className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors ${isDark ? "text-zinc-400 hover:text-zinc-200" : "text-zinc-500 hover:text-zinc-800"}`}
              >
                <RotateCcw className="h-3 w-3" /> {bi("ডিফল্ট রিসেট", "Reset to brand/exam")}
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>{bi("শিরোনাম লাইন ১ (সংস্থা/বোর্ড)", "Title Line 1 (Association)")}</label>
                <Input
                  value={title1}
                  onChange={(e) => {
                    setTitlesCustomized(true);
                    setTitle1(e.target.value);
                  }}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>{bi("শিরোনাম লাইন ২ (বিভাগ/সাবটাইটেল)", "Title Line 2 (Department)")}</label>
                <Input
                  value={title2}
                  onChange={(e) => {
                    setTitlesCustomized(true);
                    setTitle2(e.target.value);
                  }}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>{bi("শিরোনাম লাইন ৩ (পরীক্ষার নাম ও সাল)", "Title Line 3 (Exam Title)")}</label>
                <Input
                  value={title3}
                  onChange={(e) => {
                    setTitlesCustomized(true);
                    setTitle3(e.target.value);
                  }}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          <div className={`border-t pt-4 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <div>
                <label className={labelCls}>{bi("পরীক্ষা নির্বাচন করুন", "Select Exam")}</label>
                <Select
                  value={examId}
                  onChange={(e) => setExamId(e.target.value)}
                  placeholder={bi("সব পরীক্ষা", "All exams")}
                  options={exams.map((e) => ({ value: e.id, label: `${e.name} (${e.code})` }))}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>{bi("শ্রেণী নির্বাচন করুন", "Select Class")}</label>
                <Select
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  placeholder={bi("সব শ্রেণী", "All classes")}
                  options={classOptions.map((n) => ({ value: n, label: n }))}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>{bi("বিষয় কোড (ঐচ্ছিক)", "Subject Code (optional)")}</label>
                <Select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  disabled={!exam || subjectOptions.length === 0}
                  placeholder={bi("ফাঁকা রাখুন / নির্বাচন করুন", "Leave blank / pick subject")}
                  options={subjectOptions.map((s) => ({
                    value: s.id,
                    label: `${s.code} — ${s.name}`,
                  }))}
                  className={inputCls}
                />
              </div>

              {mode === "students" ? (
                <div className={`flex items-center justify-between gap-3 h-10 px-3 rounded-md border ${isDark ? "border-white/[0.08]" : "border-zinc-200"}`}>
                  <span className={`text-xs font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                    {bi("বৃত্ত স্বয়ংক্রিয় ভরাট", "Auto-fill OMR bubbles")}
                  </span>
                  <Switch
                    checked={fillBubbles}
                    onCheckedChange={setFillBubbles}
                    label="Auto-fill OMR bubbles"
                  />
                </div>
              ) : (
                <div>
                  <label className={labelCls}>{bi("সিরিয়াল নম্বর মোড", "Serial Number Mode")}</label>
                  <div
                    className={`flex items-center justify-between h-10 px-3 rounded-md border text-xs ${
                      isDark ? "border-white/[0.08] bg-white/[0.03] text-zinc-300" : "border-zinc-200 bg-zinc-50 text-zinc-700"
                    }`}
                  >
                    <span className="font-medium truncate">
                      {bi("ব্যাচ অনন্য · মাঝের ৩ ডিজিট ক্রমিক", "Batch Unique · Middle 3 Digits Sequential")}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
                      AUTO
                    </span>
                  </div>
                </div>
              )}
            </div>

            {mode === "students" && cards.length > 0 && (
              <div className="relative mt-4 max-w-sm">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
                <Input
                  placeholder={bi("নাম, রেজি নং, রোল বা প্রতিষ্ঠান খুঁজুন...", "Search student, reg no, roll or institution...")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={cn("pl-9", inputCls)}
                />
              </div>
            )}
          </div>
        </div>

        {/* Mode Content */}
        {mode === "blank" ? (
          <div className={`${cardCls} p-6`}>
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <h3 className={`text-base font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {bi("ফাঁকা OMR উত্তরপত্র জেনারেটর", "Blank OMR Front Sheets")}
                </h3>
                <p className={`text-xs leading-relaxed ${subtext}`}>
                  {bi(
                    `হল ব্যবহারের জন্য ক্রমিক সিরিয়াল ও QR কোড সহ ফাঁকা OMR শিট তৈরি করুন। একবারে সর্বনিম্ন ${MIN_OMR_DOWNLOAD} এবং সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি শিট ডাউনলোড করা যাবে।`,
                    `Generate numbered blank OMR cover sheets with unique serial numbers and QR codes for exam hall distribution (${MIN_OMR_DOWNLOAD} min, ${MAX_OMR_DOWNLOAD} max per PDF).`
                  )}
                </p>
                <div className="pt-2 flex flex-wrap items-end gap-4">
                  <div className="w-48">
                    <label className={labelCls}>
                      {bi(`শিট সংখ্যা (${MIN_OMR_DOWNLOAD}–${MAX_OMR_DOWNLOAD})`, `Sheet Count (${MIN_OMR_DOWNLOAD}–${MAX_OMR_DOWNLOAD})`)}
                    </label>
                    <Input
                      type="number"
                      min={MIN_OMR_DOWNLOAD}
                      max={MAX_OMR_DOWNLOAD}
                      value={blankCountText}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBlankCountText(val);
                        if (val === "") return;
                        const raw = Number(val);
                        if (Number.isNaN(raw)) return;
                        if (raw > MAX_OMR_DOWNLOAD) {
                          toast(
                            "warning",
                            bi(
                              `সর্বোচ্চ ${MAX_OMR_DOWNLOAD}টি শিট একসাথে নেওয়া যাবে`,
                              `Maximum ${MAX_OMR_DOWNLOAD} sheets allowed at a time`
                            )
                          );
                          setBlankCount(MAX_OMR_DOWNLOAD);
                          setBlankCountText(String(MAX_OMR_DOWNLOAD));
                          return;
                        }
                        if (raw >= MIN_OMR_DOWNLOAD) {
                          setBlankCount(Math.floor(raw));
                        }
                      }}
                      onBlur={() => {
                        const raw = Number(blankCountText);
                        const clamped = Number.isNaN(raw)
                          ? MIN_OMR_DOWNLOAD
                          : Math.max(MIN_OMR_DOWNLOAD, Math.min(MAX_OMR_DOWNLOAD, Math.floor(raw)));
                        setBlankCount(clamped);
                        setBlankCountText(String(clamped));
                      }}
                      className={inputCls}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handlePreviewView(buildBlankOmrViews(1, false)[0])}
                  className={`inline-flex items-center gap-2 h-10 px-4 rounded-md text-xs font-medium border transition-colors ${
                    isDark
                      ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"
                      : "border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                  }`}
                >
                  <Eye className="h-4 w-4" /> {bi("প্রিভিউ", "Preview Sheet")}
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleBlankPrint}
                  className={`inline-flex items-center gap-2 h-10 px-4 rounded-md text-xs font-medium border transition-colors disabled:opacity-50 ${
                    isDark
                      ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"
                      : "border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                  }`}
                >
                  <Printer className="h-4 w-4" /> {bi("প্রিন্ট", "Print")}
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={handleBlankPdf}
                  className="inline-flex items-center gap-2 h-10 px-5 rounded-md text-xs font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-50"
                >
                  {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {bi(`${blankCount}টি PDF ডাউনলোড`, `Download ${blankCount} PDF`)}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className={cardCls}>
            <div className={`px-5 py-4 border-b flex items-center justify-between gap-3 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
              <div className="flex items-center gap-2">
                <FileSpreadsheet className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {bi("শিক্ষার্থীর OMR তালিকা", "Student OMR List")}
                </h3>
                <span className={`text-[11px] ${subtext}`}>({filteredCards.length})</span>
              </div>
              <span className={`text-[11px] hidden sm:block ${subtext}`}>
                {bi(
                  `একবারে সর্বনিম্ন ${MIN_OMR_DOWNLOAD} ও সর্বোচ্চ ${MAX_OMR_DOWNLOAD} জন নির্বাচন করে PDF নিন`,
                  `Select ${MIN_OMR_DOWNLOAD} to ${MAX_OMR_DOWNLOAD} students max per PDF download`
                )}
              </span>
            </div>

            {filteredCards.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 px-6">
                <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                  <FileSpreadsheet className={`h-7 w-7 text-brand-accent`} />
                </div>
                <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {bi("কোনো শিক্ষার্থীর রোল/প্রবেশপত্র পাওয়া যায়নি", "No student exam cards found")}
                </p>
                <p className={`text-xs mt-1 text-center ${subtext}`}>
                  {bi(
                    "আগে প্রবেশপত্র তৈরি করুন অথবা ফাঁকা OMR শিট মোড ব্যবহার করুন।",
                    "Generate admit cards first or switch to Blank OMR Sheets mode."
                  )}
                </p>
              </div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow className={isDark ? "border-white/[0.04] hover:bg-transparent" : "border-zinc-100 hover:bg-transparent"}>
                      <TableHead className="w-10">
                        <TableCheckbox
                          checked={selection.allSelected}
                          indeterminate={selection.someSelected}
                          onChange={handleToggleAllPage}
                        />
                      </TableHead>
                      <TableHead className={headCls}>{bi("শিক্ষার্থী", "Student")}</TableHead>
                      <TableHead className={cn(headCls, "hidden md:table-cell")}>{bi("প্রতিষ্ঠান", "Institution")}</TableHead>
                      <TableHead className={cn(headCls, "hidden lg:table-cell")}>{bi("রেজি নং", "Reg No")}</TableHead>
                      <TableHead className={headCls}>{bi("শ্রেণী", "Class")}</TableHead>
                      <TableHead className={headCls}>{bi("রোল", "Roll")}</TableHead>
                      <TableHead className={cn(headCls, "text-right")}>{bi("অ্যাকশন", "Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginatedCards.map((c) => {
                      return (
                      <TableRow key={c.id}>
                        <TableCell>
                          <TableCheckbox
                            checked={selection.isSelected(c.id)}
                            onChange={() => handleToggleRow(c.id)}
                          />
                        </TableCell>
                        <TableCell className={`font-medium ${isDark ? "text-zinc-100" : "text-zinc-800"}`}>
                          {c.studentName}
                        </TableCell>
                        <TableCell
                          title={instName(c.institutionName)}
                          className={`hidden md:table-cell max-w-[190px] truncate text-xs ${subtext}`}
                        >
                          {instName(c.institutionName)}
                        </TableCell>
                        <TableCell className="hidden lg:table-cell font-mono text-xs">
                          {c.registrationNumber}
                        </TableCell>
                        <TableCell className="text-xs">{c.className}</TableCell>
                        <TableCell>
                          <span className={`inline-block border px-2 py-0.5 text-xs font-bold font-mono ${isDark ? "border-white/15" : "border-zinc-300"}`}>
                            {c.roll}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end space-x-1">
                            <button
                              className={actionBtn}
                              title={bi("প্রিভিউ", "Preview")}
                              onClick={() => void handlePreviewView(buildStudentOmrViews([c], false)[0])}
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            <button
                              className={actionBtn}
                              disabled={isExporting}
                              title={bi("পিডিএফ ডাউনলোড", "Download PDF")}
                              onClick={() =>
                                void handleDownloadPdf(
                                  buildStudentOmrViews([c]),
                                  `omr-${c.registrationNumber || c.roll}.pdf`
                                )
                              }
                            >
                              <Download className="h-4 w-4" />
                            </button>
                            <button
                              className={actionBtn}
                              disabled={isExporting}
                              title={bi("প্রিন্ট", "Print")}
                              onClick={() => void handlePrintViews(buildStudentOmrViews([c]))}
                            >
                              <Printer className="h-4 w-4" />
                            </button>
                          </div>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>

                {/* Pagination Bar */}
                <div className={`px-5 py-3 border-t flex flex-col sm:flex-row items-center justify-between gap-4 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                      {bi("প্রতি পৃষ্ঠায়:", "Per page:")}
                    </span>
                    <Select
                      options={[
                        { label: "20", value: "20" },
                        { label: "50", value: "50" },
                        { label: "100", value: "100" },
                        { label: "200", value: "200" },
                      ]}
                      value={String(pageSize)}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      className={`h-8 w-20 text-xs ${inputCls}`}
                    />
                    <span className={`text-xs ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                      {bi(
                        `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filteredCards.length)} / ${filteredCards.length} (সর্বোচ্চ ${MAX_OMR_DOWNLOAD} জন ডাউনলোড)`,
                        `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filteredCards.length)} of ${filteredCards.length} (max ${MAX_OMR_DOWNLOAD} per download)`
                      )}
                    </span>
                  </div>
                  <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage} className="py-0" />
                </div>
              </>
            )}
          </div>
        )}

        {/* Floating Selection Bar */}
        {mode === "students" && selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? "bg-[#1a1a1c] border border-white/[0.1]" : "bg-white border border-zinc-200"}`}>
              <span className={`text-[11px] font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {selection.selectedCount} / {MAX_OMR_DOWNLOAD} {bi("টি নির্বাচিত", "selected")}
              </span>
              <button
                type="button"
                onClick={selection.clear}
                disabled={isExporting}
                title={bi("নির্বাচন মুছুন", "Clear selection")}
                className={`p-1.5 rounded transition-colors disabled:opacity-50 ${
                  isDark ? "text-zinc-400 hover:bg-white/[0.06]" : "text-zinc-500 hover:bg-zinc-100"
                }`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={handleBulkStudentPdf}
                disabled={isExporting}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-50"
              >
                {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {bi("পিডিএফ ডাউনলোড", "Download PDF")}
              </button>
              <button
                type="button"
                onClick={handleBulkStudentPrint}
                disabled={isExporting}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-md text-[11px] font-medium border transition-colors disabled:opacity-50 ${
                  isDark
                    ? "border-white/[0.12] text-zinc-200 hover:bg-white/[0.06]"
                    : "border-zinc-300 text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Printer className="h-3.5 w-3.5" /> {bi("প্রিন্ট", "Print")}
              </button>
            </div>
          </div>
        )}

        {/* Preview Modal */}
        {preview && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setPreview(null)} />
            <div className="on-light relative z-50 w-full max-w-[1180px] max-h-[92vh] flex flex-col rounded-md shadow-2xl bg-white overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3 border-b border-black/10 bg-black text-white">
                <span className="text-sm font-semibold">
                  {bi("OMR ফ্রন্ট পেজ প্রিভিউ", "OMR Front Page Preview")}
                  {preview.view.studentName ? ` — ${preview.view.studentName}` : ` — #${preview.view.serialNumber}`}
                </span>
                <button className="p-1 rounded hover:bg-white/10" onClick={() => setPreview(null)}>
                  ✕
                </button>
              </div>
              <div ref={previewBodyRef} className="flex-1 overflow-hidden bg-zinc-200 p-4 flex items-center justify-center">
                <div
                  style={{
                    width: `calc(210mm * ${previewScale})`,
                    height: `calc(297mm * ${previewScale})`,
                    overflow: "hidden",
                    boxShadow: "0 6px 30px rgba(0,0,0,.35)",
                    background: "#fff",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ transform: `scale(${previewScale})`, transformOrigin: "top left" }}>
                    <OmrSheetTemplate view={preview.view} qrDataUrl={preview.qrDataUrl} />
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-200 bg-white">
                <button
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md text-sm font-medium bg-zinc-900 text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
                  onClick={() =>
                    void handleDownloadPdf(
                      [preview.view],
                      `omr-${preview.view.registrationNumber || preview.view.serialNumber}.pdf`
                    )
                  }
                >
                  <Download className="h-4 w-4" /> {bi("ডাউনলোড", "Download PDF")}
                </button>
                <button
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-zinc-300 text-zinc-700 text-sm font-medium hover:bg-zinc-50 transition-colors disabled:opacity-50"
                  onClick={() => void handlePrintViews([preview.view])}
                >
                  <Printer className="h-4 w-4" /> {bi("প্রিন্ট", "Print")}
                </button>
                <button
                  className="h-9 px-4 rounded-md border border-zinc-300 text-zinc-700 text-sm font-medium hover:bg-zinc-50 transition-colors"
                  onClick={() => setPreview(null)}
                >
                  {bi("বন্ধ", "Close")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PDF Generation Progress Card */}
        {progress && (
          <div className="fixed bottom-6 right-6 z-[60] w-[340px] max-w-[calc(100vw-2rem)] animate-slideUp">
            <div
              className={`rounded-lg p-4 shadow-2xl border ${
                isDark ? "bg-[#141416] border-white/[0.1] text-white" : "bg-white border-zinc-200 text-zinc-900"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {progress.phase === "completed" ? (
                    <div className="h-8 w-8 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                  ) : progress.phase === "error" ? (
                    <div className="h-8 w-8 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0">
                      <XCircle className="h-5 w-5" />
                    </div>
                  ) : (
                    <div className="h-8 w-8 rounded-full bg-brand-accent-soft text-brand-accent flex items-center justify-center shrink-0">
                      <Loader2 className="h-4 w-4 animate-spin" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">
                      {progress.phase === "completed"
                        ? bi("OMR পিডিএফ সম্পন্ন", "OMR PDF Ready & Downloaded")
                        : progress.phase === "error"
                        ? bi("এক্সপোর্ট ব্যর্থ হয়েছে", "Export Failed")
                        : bi("OMR পিডিএফ তৈরি হচ্ছে...", "Creating OMR PDF")}
                    </p>
                    <p className={`text-[11px] truncate ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                      {progress.message}
                    </p>
                  </div>
                </div>
                {(progress.phase === "completed" || progress.phase === "error") && (
                  <button
                    onClick={() => setProgress(null)}
                    aria-label="Close"
                    className={`p-1 rounded transition-colors ${isDark ? "hover:bg-white/[0.06] text-zinc-400" : "hover:bg-zinc-100 text-zinc-500"}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="mt-3">
                <div className="flex items-center justify-between text-[10px] font-medium mb-1.5">
                  <span className={isDark ? "text-zinc-400" : "text-zinc-500"}>
                    {progress.completed} / {progress.total} {bi("পাতা", "sheets")}
                  </span>
                  <span
                    className={`font-bold tabular-nums ${
                      progress.phase === "completed"
                        ? "text-emerald-500"
                        : progress.phase === "error"
                        ? "text-rose-500"
                        : "text-brand-accent"
                    }`}
                  >
                    {progress.percent}%
                  </span>
                </div>
                <div className={`h-2 w-full rounded-full overflow-hidden ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${
                      progress.phase === "completed"
                        ? "bg-emerald-500"
                        : progress.phase === "error"
                        ? "bg-rose-500"
                        : "bg-brand-accent"
                    }`}
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>

              {isExporting && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      abortRef.current?.abort();
                      abortRef.current = null;
                      setProgress(null);
                      toast("info", bi("বাতিল করা হয়েছে", "Export cancelled"));
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                      isDark ? "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                    }`}
                  >
                    {bi("বাতিল করুন", "Cancel")}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Hidden print staging */}
        {printStaging && (
          <div aria-hidden style={{ position: "fixed", left: -10000, top: 0, background: "#fff", zIndex: -1 }}>
            {printStaging.items.map((item) => (
              <div
                key={item.view.key}
                ref={(el) => {
                  if (el) printRefs.current.set(item.view.key, el);
                  else printRefs.current.delete(item.view.key);
                }}
              >
                <OmrSheetTemplate view={item.view} qrDataUrl={item.qrDataUrl} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ExamPapersSkeleton({ isDark }: { isDark: boolean }) {
  const sk = isDark ? "bg-white/[0.05]" : "bg-zinc-200/70";
  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8 animate-pulse">
        <div className={`h-7 w-56 rounded-md ${sk} mb-2.5`} />
        <div className={`h-4 w-96 max-w-full rounded-md ${sk} mb-6`} />
        <div className={`h-48 rounded-md ${sk} mb-6`} />
        <div className={`h-80 rounded-md ${sk}`} />
      </div>
    </div>
  );
}
