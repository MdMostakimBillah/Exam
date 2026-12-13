"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableHead } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { Pagination } from "@/components/ui/pagination";
import { useTableSelection } from "@/hooks/use-table-selection";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { cn } from "@/lib/utils/helpers";
import { LoadingBar } from "@/components/ui/loading-bar";
import { useAdmitCards, useGenerateAdmitCards, DEFAULT_INSTRUCTIONS } from "@/lib/storage/admit-cards";
import { useExams } from "@/lib/storage/exams";
import { useClasses } from "@/lib/storage/classes";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useAllRegistrations, normalizeRegistrationStatus } from "@/lib/storage/registrations";
import { useStudentsByClass, fetchStudentById, fetchStudentsByIds } from "@/lib/storage/students";
import { useExamCenters } from "@/lib/storage/exam-centers";
import { useInstitutions } from "@/lib/storage/institutions";
import { useBranding, BRANDING_DEFAULTS, type BrandingSettings } from "@/lib/storage/branding";
import { formatDate } from "@/lib/storage/storage";
import {
  AdmitCardTemplate,
  CardView,
  CardSubject,
} from "@/components/admit-card/admit-card-template";
import {
  waitForImages,
  openPrintWindow,
  printAdmitCards,
  yieldToBrowser,
} from "@/lib/pdf/admit-card-pdf";
import { exportAdmitCardViewsPdf } from "@/lib/pdf/admit-card-canvas";
import {
  FileCheck,
  Download,
  Printer,
  Eye,
  FileDown,
  AlertTriangle,
  Search,
  Sparkles,
  Loader2,
  CheckCircle2,
  XCircle,
  X,
} from "lucide-react";
import type { AdmitCard, Student } from "@/lib/types";

const MAX_BULK_DOWNLOAD = 20;
const DEFAULT_PAGE_SIZE = 20;

type Staging = {
  views: CardView[];
  win: Window;
};

type ExportProgress = {
  action: "pdf" | "print";
  phase: "preparing" | "rendering" | "saving" | "completed" | "error";
  percent: number;
  completed: number;
  total: number;
  currentPage: number;
  totalPages: number;
  message: string;
};

export interface AdmitCardsPageProps {
  /** "super" — the full page (generate + download, every institution).
   *  "institution" — ONE institution's download-only page; the route gates
   *  it on the super-admin permission (migration 0033) before rendering. */
  mode?: "super" | "institution";
  /** List scope for "institution" mode — cards of this institution only. */
  institutionId?: string;
}

export function AdmitCardsPage({ mode = "super", institutionId }: AdmitCardsPageProps) {
  const isSuper = mode === "super";
  const { theme } = useTheme();
  const { lang: language } = useLang();
  const { toast } = useToast();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  /** Single-language copy helper — every call site on this page passes
   *  (বাংলা, English); show the first in bn mode, the second in en mode. */
  const bi = (bn: string, en: string) => (isBn ? bn : en);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [examId, setExamId] = useState("");
  const [className, setClassName] = useState("");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [preview, setPreview] = useState<CardView | null>(null);
  const lang: "en" | "bn" = isBn ? "bn" : "en";
  /** Preview modal: fit the WHOLE A4 card into the visible body (no scrolling). */
  const previewBodyRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(0.6);
  /** Shrink factor for an over-tall preview card (worst-case content): the
   *  sheet keeps its A4 size and the card scales to fit — exactly what the
   *  PDF/print exporters do, so preview never crops what print produces. */
  const [previewFit, setPreviewFit] = useState(1);
  const [staging, setStaging] = useState<Staging | null>(null);
  const stagingRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const pdfAbortRef = useRef<AbortController | null>(null);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const isExporting = Boolean(
    exportProgress &&
      exportProgress.phase !== "completed" &&
      exportProgress.phase !== "error"
  );
  const generateMutation = useGenerateAdmitCards();

  useEffect(() => {
    return () => {
      pdfAbortRef.current?.abort();
    };
  }, []);

  const { data: currentSession } = useCurrentSession();
  const sessionId = currentSession?.id;

  // Session-scoped data (institution mode: only this institution's cards —
  // RLS hides foreign rows anyway, the filter keeps super admins scoped too)
  const { data: cards = [] } = useAdmitCards(
    sessionId,
    1,
    1000,
    isSuper ? undefined : institutionId
  );
  const { data: exams = [] } = useExams(sessionId, 1, 100);
  const { data: classes = [] } = useClasses();
  // Registrations/students exist only to drive the GENERATE flow — skipped
  // on the institution's download-only page.
  const { data: registrations = [] } = useAllRegistrations(sessionId, isSuper);
  const { data: centers = [] } = useExamCenters(sessionId, 1, 100);
  const { data: institutions = [] } = useInstitutions();
  const { data: brandData } = useBranding();
  const brand: BrandingSettings = { ...BRANDING_DEFAULTS, ...(brandData ?? {}) };
  const {
    data: students = [],
    error: studentsError,
    isLoading: studentsLoading,
  } = useStudentsByClass(sessionId, isSuper ? className : undefined);

  const exam = exams.find((e) => e.id === examId);
  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c.name])),
    [classes]
  );
  const classOptions = exam
    ? exam.classes.map((id) => classMap.get(id) || "").filter(Boolean)
    : [];

  const studentsById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students]
  );

  // APPROVED registrations for the selected exam (+ class when chosen)
  const eligible = useMemo(() => {
    if (!exam) return [];
    return registrations.filter(
      (r) =>
        r.examId === exam.id &&
        (!className || r.className === className) &&
        normalizeRegistrationStatus(r.status) === "APPROVED"
    );
  }, [registrations, exam, className]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((c) => {
      if (exam && c.examName !== exam.name) return false;
      if (className && c.className !== className) return false;
      if (!q) return true;
      return `${c.studentName} ${c.registrationNumber} ${c.roll} ${c.examCenter} ${c.examName} ${c.className}`
        .toLowerCase()
        .includes(q);
    });
  }, [cards, exam, className, search]);

  const totalPages = Math.max(1, Math.ceil(filteredCards.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedCards = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredCards.slice(start, start + pageSize);
  }, [filteredCards, safePage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
    selection.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [examId, className]);

  const missingRolls =
    className && !studentsLoading && !studentsError
      ? eligible.filter((r) => !studentsById.get(r.studentId)?.examRoll).length
      : 0;

  const selection = useTableSelection(paginatedCards);
  const selectedCards = useMemo(
    () => filteredCards.filter((c) => selection.isSelected(c.id)),
    [filteredCards, selection]
  );

  const handleToggleRow = (id: string) => {
    if (!selection.isSelected(id) && selection.selectedCount >= MAX_BULK_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন শিক্ষার্থীর প্রবেশপত্র ডাউনলোড করা যাবে`,
          `Maximum ${MAX_BULK_DOWNLOAD} students can be selected at a time`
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
    if (paginatedCards.length > MAX_BULK_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন শিক্ষার্থীর প্রবেশপত্র ডাউনলোড করা যাবে`,
          `Maximum ${MAX_BULK_DOWNLOAD} students can be selected at a time`
        )
      );
      return;
    }
    selection.toggleAll();
  };

  // Oldest center first → stable "(001)" numbering in the card
  const sortedCenters = useMemo(
    () => [...centers].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [centers]
  );

  // ── Assemble everything a card needs, on demand ──────────────────────
  const assembleCardView = (
    card: AdmitCard,
    student: Student | undefined,
    qrDataUrl: string
  ): CardView => {
    const cardExam = exams.find((e) => e.name === card.examName);
    const classId =
      classes.find((c) => c.name === card.className)?.id || "";

    // Subject codes auto-number 101, 102… in routine order; times from routine
    const subjects: CardSubject[] = [];
    if (cardExam) {
      const subs = cardExam.subjects.filter(
        (s) =>
          (s.classId || "") === classId ||
          (!s.classId && cardExam.classes[0] === classId)
      );
      const slotBySubject = new Map<
        string,
        { date: string; startTime?: string; endTime?: string }
      >();
      (cardExam.routine || [])
        .filter((r) => (r.classId || "") === classId)
        .forEach((r) =>
          slotBySubject.set(r.subjectId, {
            date: r.date,
            startTime: r.startTime,
            endTime: r.endTime,
          })
        );
      subs.forEach((s, i) => {
        const slot = slotBySubject.get(s.id);
        subjects.push({
          code: String(101 + i),
          name: s.name,
          date: slot?.date,
          startTime: slot?.startTime,
          endTime: slot?.endTime,
        });
      });
    }

    const inst =
      (student && institutions.find((i) => i.id === student.institutionId)) ||
      institutions.find((i) => i.name === card.institutionName);

    const centerIdx = sortedCenters.findIndex(
      (c) =>
        (c.address ? `${c.name} – ${c.address}` : c.name) === card.examCenter ||
        c.name === card.examCenter
    );

    // Exam period for the card's "Exam Period" field (start – end, or single date)
    const periodParts = [
      cardExam?.examStartDate,
      cardExam?.examEndDate,
    ].filter(Boolean) as string[];
    const examPeriod =
      periodParts.length > 0
        ? periodParts
            .map((d) => {
              try {
                return formatDate(d);
              } catch {
                return d;
              }
            })
            .join(" – ")
        : formatDate(card.examDate);

    return {
      key: card.id,
      lang,
      // Card always shows the institution's ENGLISH name — falls back to the
      // stored primary name when name_en is empty.
      institutionName: (inst?.nameEn || card.institutionName || "").toUpperCase(),
      institutionCode: inst?.code || "",
      institutionLogo: inst?.logo,
      principalSignature: inst?.principalSignature || "",
      examName: card.examName,
      examCode: cardExam?.code || "",
      examPeriod,
      academicYear: cardExam?.academicYear,
      sessionName: currentSession?.name || "",
      studentName: student
        ? `${student.firstName} ${student.lastName}`.trim().toUpperCase()
        : (card.studentName || "").toUpperCase(),
      photo: student?.photo,
      fatherName: student?.fatherName ? student.fatherName.toUpperCase() : "—",
      motherName: student?.motherName ? student.motherName.toUpperCase() : "—",
      dob: student?.dateOfBirth || "",
      className: card.className,
      section: student?.section || "—",
      classRoll: student?.roll || "—",
      examRoll: card.roll,
      registrationNumber: card.registrationNumber,
      centerName: card.examCenter,
      centerCode:
        centerIdx >= 0 ? String(centerIdx + 1).padStart(3, "0") : "",
      subjects,
      qrDataUrl,
      qrText: (() => {
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        return card.qrCode?.startsWith("/")
          ? `${origin}${card.qrCode}`
          : card.qrCode || `${origin}/result?reg=${card.registrationNumber}`;
      })(),
      instructions: card.instructions || DEFAULT_INSTRUCTIONS,
      createdAt: card.createdAt,
    };
  };

  const makeQrDataUrl = async (
    QRCode: { toDataURL: (text: string, opts: any) => Promise<string> },
    card: AdmitCard
  ): Promise<string> => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const qrText = card.qrCode?.startsWith("/")
      ? `${origin}${card.qrCode}`
      : card.qrCode || `${origin}/result?reg=${card.registrationNumber}`;
    try {
      return await QRCode.toDataURL(qrText, {
        margin: 1,
        width: 256,
        color: { dark: "#000000", light: "#ffffff" },
      });
    } catch {
      return "";
    }
  };

  const buildView = async (card: AdmitCard): Promise<CardView | null> => {
    const [student, { default: QRCode }] = await Promise.all([
      fetchStudentById(card.studentId).catch(() => undefined),
      import("qrcode"),
    ]);
    const qrDataUrl = await makeQrDataUrl(QRCode, card);
    return assembleCardView(card, student, qrDataUrl);
  };

  /** Non-blocking bulk assembler for 200+ students: batch-fetches metadata +
   *  Sharp-resized photos once, then assembles views in chunks while yielding.
   *  When `skipQrDataUrl` is true (fast Canvas PDF), QR modules are drawn
   *  directly from `qrText` — skipping 200 async PNG conversions! */
  const buildViewsBulk = async (
    targetCards: AdmitCard[],
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
    skipQrDataUrl = false
  ): Promise<CardView[]> => {
    const [studentMap, QRCodeMod] = await Promise.all([
      fetchStudentsByIds(targetCards.map((c) => c.studentId)),
      skipQrDataUrl ? Promise.resolve(null) : import("qrcode"),
    ]);
    if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");

    const views: CardView[] = [];
    const CHUNK = 40;
    for (let i = 0; i < targetCards.length; i += CHUNK) {
      if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
      const chunk = targetCards.slice(i, i + CHUNK);
      const chunkViews = skipQrDataUrl
        ? chunk.map((card) => assembleCardView(card, studentMap.get(card.studentId), ""))
        : await Promise.all(
            chunk.map(async (card) => {
              const qrDataUrl = await makeQrDataUrl(QRCodeMod!.default, card);
              return assembleCardView(card, studentMap.get(card.studentId), qrDataUrl);
            })
          );
      views.push(...chunkViews);
      onProgress?.(views.length, targetCards.length);
      await yieldToBrowser();
    }
    return views;
  };

  // ── Export orchestration ─────────────────────────────────────────────
  const handleCancelExport = () => {
    pdfAbortRef.current?.abort();
    pdfAbortRef.current = null;
    stagingRefs.current.clear();
    setStaging(null);
    setExportProgress(null);
    toast("info", bi("পিডিএফ তৈরি বাতিল করা হয়েছে", "Export cancelled"));
  };

  const startExport = async (
    action: "pdf" | "print",
    views: CardView[],
    filename: string,
    existingWin?: Window | null,
    existingAbort?: AbortController | null
  ) => {
    if (views.length === 0) return;

    if (action === "pdf") {
      const total = views.length;
      const totalPages = Math.ceil(total / 2);
      const controller = existingAbort ?? new AbortController();
      pdfAbortRef.current = controller;

      setExportProgress({
        action: "pdf",
        phase: "rendering",
        percent: 15,
        completed: 0,
        total,
        currentPage: 0,
        totalPages,
        message: bi(
          `পিডিএফ তৈরি হচ্ছে: ০ / ${total} কার্ড...`,
          `Generating PDF: 0 / ${total} card(s)...`
        ),
      });

      try {
        const localizedViews = views.map((v) => ({ ...v, lang }));
        await exportAdmitCardViewsPdf(localizedViews, brand, filename, {
          signal: controller.signal,
          onProgress: (completed, tot, currentPage, totPages) => {
            if (controller.signal.aborted) return;
            const percent = Math.min(97, 15 + Math.round((completed / tot) * 82));
            setExportProgress({
              action: "pdf",
              phase: completed >= tot ? "saving" : "rendering",
              percent,
              completed,
              total: tot,
              currentPage,
              totalPages: totPages,
              message:
                completed >= tot
                  ? bi("পিডিএফ ফাইল সংরক্ষণ ও ডাউনলোড হচ্ছে...", "Finalizing PDF & starting download...")
                  : bi(
                      `পিডিএফ তৈরি হচ্ছে: ${completed} / ${tot} কার্ড (পাতা ${currentPage} / ${totPages})`,
                      `Generating PDF: ${completed} / ${tot} card(s) (Page ${currentPage} / ${totPages})`
                    ),
            });
          },
        });
        if (controller.signal.aborted) return;
        pdfAbortRef.current = null;
        setExportProgress({
          action: "pdf",
          phase: "completed",
          percent: 100,
          completed: total,
          total,
          currentPage: totalPages,
          totalPages,
          message: bi(
            `${total} টি প্রবেশপত্র (${totalPages} পাতা) ডাউনলোড সম্পন্ন হয়েছে!`,
            `${total} admit card(s) (${totalPages} page${totalPages > 1 ? "s" : ""}) downloaded!`
          ),
        });
        toast("success", bi("পিডিএফ ডাউনলোড সম্পন্ন হয়েছে", "PDF download complete"));
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        pdfAbortRef.current = null;
        const msg =
          err instanceof Error
            ? bi(`এক্সপোর্ট ব্যর্থ: ${err.message}`, `Export failed: ${err.message}`)
            : bi("এক্সপোর্ট ব্যর্থ", "Export failed");
        toast("error", msg);
        setExportProgress({
          action: "pdf",
          phase: "error",
          percent: 0,
          completed: 0,
          total,
          currentPage: 0,
          totalPages,
          message: msg,
        });
      }
      return;
    }

    let win: Window | null = existingWin ?? null;
    if (!win) {
      win = openPrintWindow(); // must happen inside the click gesture
      if (!win) {
        toast("error", bi("পপ-আপ ব্লক হয়েছে — প্রিন্টের জন্য অনুমতি দিন", "Popup blocked — allow popups to print"));
        return;
      }
    }
    stagingRefs.current.clear();
    setStaging({ views, win });
  };

  useEffect(() => {
    if (!staging) return;
    const els = staging.views
      .map((v) => stagingRefs.current.get(v.key) || null)
      .filter(Boolean) as HTMLElement[];
    if (els.length !== staging.views.length) return; // refs not attached yet

    let effectStale = false;
    (async () => {
      try {
        await waitForImages(els);
        if (effectStale) return;
        await printAdmitCards(staging.win, els, { cardsPerPage: 2 });
        setStaging(null);
        setExportProgress(null);
      } catch (err) {
        const msg =
          err instanceof Error
            ? bi(`এক্সপোর্ট ব্যর্থ: ${err.message}`, `Export failed: ${err.message}`)
            : bi("এক্সপোর্ট ব্যর্থ", "Export failed");
        toast("error", msg);
        staging.win?.close?.();
        setStaging(null);
        setExportProgress(null);
      }
    })();

    return () => {
      effectStale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staging, toast]);

  useEffect(() => {
    if (exportProgress?.phase !== "completed") return;
    const timer = window.setTimeout(() => {
      setExportProgress((prev) => (prev?.phase === "completed" ? null : prev));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [exportProgress?.phase]);

  // Keep the preview card fully visible: scale = min(fit-width, fit-height) — portrait.
  useEffect(() => {
    if (!preview) return;
    const el = previewBodyRef.current;
    if (!el) return;
    const CARD_W = 793.7; // 210mm in CSS px (portrait A4 width)
    const CARD_H = 1122.5; // 297mm in CSS px (portrait A4 height)
    const SLOT_H = 561.3; // 148.5mm in CSS px (half-A4 slot height)
    const compute = () => {
      const availW = el.clientWidth - 32;
      const availH = el.clientHeight - 32;
      if (availW <= 0 || availH <= 0) return;
      const s = Math.min(availW / CARD_W, availH / CARD_H);
      setPreviewScale(Math.max(0.15, Math.min(1, s)));
      const card = el.querySelector<HTMLElement>(".admit-card-page");
      const cardH = card ? Math.max(card.offsetHeight, card.scrollHeight) : SLOT_H;
      setPreviewFit(Math.min(1, SLOT_H / cardH));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    window.addEventListener("resize", compute);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", compute);
    };
    // `lang` re-renders the card with different chrome — re-measure it.
  }, [preview, lang]);

  // ── Row actions ──────────────────────────────────────────────────────
  const withView = async (card: AdmitCard, fn: (view: CardView) => void) => {
    try {
      const view = await buildView(card);
      if (view) fn(view);
    } catch {
      toast("error", bi("কার্ড তৈরি করা যায়নি", "Could not build card"));
    }
  };

  const handlePreview = (card: AdmitCard) =>
    withView(card, (v) => setPreview(v));

  const handleDownloadOne = (card: AdmitCard) => {
    if (isExporting) return;
    withView(card, (v) =>
      startExport("pdf", [v], `admit-card-${v.registrationNumber || v.key}.pdf`)
    );
  };

  const handlePrintOne = (card: AdmitCard) => {
    if (isExporting) return;
    const win = openPrintWindow(); // synchronous, inside the click gesture
    if (!win) {
      toast("error", bi("পপ-আপ ব্লক হয়েছে — প্রিন্টের জন্য অনুমতি দিন", "Popup blocked — allow popups to print"));
      return;
    }
    withView(card, (v) => startExport("print", [v], "", win));
  };

  const handleBulkDownload = async () => {
    if (selectedCards.length === 0 || isExporting) return;
    if (selectedCards.length > MAX_BULK_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন শিক্ষার্থীর প্রবেশপত্র ডাউনলোড করা যাবে`,
          `Maximum ${MAX_BULK_DOWNLOAD} students can be downloaded at a time`
        )
      );
      return;
    }
    const total = selectedCards.length;
    const totalPages = Math.ceil(total / 2);
    const controller = new AbortController();
    pdfAbortRef.current = controller;

    setExportProgress({
      action: "pdf",
      phase: "preparing",
      percent: 2,
      completed: 0,
      total,
      currentPage: 0,
      totalPages,
      message: bi(
        `শিক্ষার্থীর তথ্য ও ছবি লোড হচ্ছে (০ / ${total})...`,
        `Loading student data & photos (0 / ${total})...`
      ),
    });

    try {
      const views = await buildViewsBulk(
        selectedCards,
        (done, tot) => {
          setExportProgress({
            action: "pdf",
            phase: "preparing",
            percent: Math.min(14, 2 + Math.round((done / tot) * 12)),
            completed: done,
            total: tot,
            currentPage: 0,
            totalPages,
            message: bi(
              `প্রবেশপত্র প্রস্তুত হচ্ছে (${done} / ${tot})...`,
              `Preparing admit card data (${done} / ${tot})...`
            ),
          });
        },
        controller.signal,
        true
      );
      if (controller.signal.aborted) return;
      const name = `admit-cards-${exam?.code || "all"}-${views.length}.pdf`.replace(
        /[^\w.-]+/g,
        "-"
      );
      selection.clear();
      await startExport("pdf", views, name, null, controller);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const msg = bi("কার্ড তৈরি করা যায়নি", "Could not build cards");
      toast("error", msg);
      setExportProgress({
        action: "pdf",
        phase: "error",
        percent: 0,
        completed: 0,
        total,
        currentPage: 0,
        totalPages,
        message: msg,
      });
    }
  };

  const handleBulkPrint = async () => {
    if (selectedCards.length === 0 || isExporting) return;
    if (selectedCards.length > MAX_BULK_DOWNLOAD) {
      toast(
        "warning",
        bi(
          `একবারে সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন শিক্ষার্থীর প্রবেশপত্র প্রিন্ট করা যাবে`,
          `Maximum ${MAX_BULK_DOWNLOAD} students can be printed at a time`
        )
      );
      return;
    }
    const win = openPrintWindow(); // synchronous, inside the click gesture
    if (!win) {
      toast("error", bi("পপ-আপ ব্লক হয়েছে — প্রিন্টের জন্য অনুমতি দিন", "Popup blocked — allow popups to print"));
      return;
    }
    const total = selectedCards.length;
    const totalPages = Math.ceil(total / 2);
    const controller = new AbortController();
    pdfAbortRef.current = controller;
    setExportProgress({
      action: "print",
      phase: "preparing",
      percent: 10,
      completed: 0,
      total,
      currentPage: 0,
      totalPages,
      message: bi(
        `প্রিন্টের জন্য প্রস্তুত হচ্ছে (${total} কার্ড)...`,
        `Preparing print sheet (${total} cards)...`
      ),
    });
    try {
      const views = await buildViewsBulk(
        selectedCards,
        (done, tot) => {
          setExportProgress({
            action: "print",
            phase: "preparing",
            percent: Math.min(90, 10 + Math.round((done / tot) * 80)),
            completed: done,
            total: tot,
            currentPage: Math.ceil(done / 2),
            totalPages,
            message: bi(
              `প্রিন্ট প্রস্তুত হচ্ছে (${done} / ${tot})...`,
              `Preparing print cards (${done} / ${tot})...`
            ),
          });
        },
        controller.signal
      );
      if (controller.signal.aborted) {
        win.close();
        return;
      }
      selection.clear();
      await startExport("print", views, "", win, controller);
    } catch (err) {
      win.close();
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast("error", bi("কার্ড তৈরি করা যায়নি", "Could not build cards"));
      setExportProgress(null);
    }
  };

  // ── Generate ─────────────────────────────────────────────────────────
  const handleGenerate = async () => {
    if (!exam || !className || !sessionId) return;
    const examDate = exam.examStartDate || exam.examDate;
    if (!examDate) {
      toast("error", bi("আগে পরীক্ষার শুরু তারিখ সেট করুন (পরীক্ষা → সম্পাদনা)", "Set the exam start date first (Exams → Edit)"));
      return;
    }
    if (eligible.length === 0) {
      toast("warning", bi("এই শ্রেণীর জন্য কোনো অনুমোদিত নিবন্ধন নেই", "No APPROVED registrations for this class"));
      return;
    }
    if (studentsLoading) {
      toast("info", bi("শিক্ষার্থী লোড হচ্ছে...", "Loading students..."));
      return;
    }
    try {
      const res = await generateMutation.mutateAsync({
        sessionId,
        examName: exam.name,
        examDate,
        className,
        regs: eligible,
        students,
        centers,
      });
      if (res.created > 0)
        toast("success", bi(`${res.created} টি প্রবেশপত্র তৈরি হয়েছে`, `${res.created} admit card(s) generated`));
      if (res.existing > 0)
        toast("info", bi(`${res.existing} টি আগেই আছে — বাদ দেওয়া হয়েছে`, `${res.existing} already existed — skipped`));
      if (res.noRoll > 0)
        toast("warning", bi(`${res.noRoll} জন বাদ — আগে রোল নম্বর পাতায় পরীক্ষার রোল তৈরি করুন`, `${res.noRoll} skipped — generate exam rolls first (Roll Numbers)`));
      if (res.noCenters)
        toast("warning", bi('কোনো পরীক্ষা কেন্দ্র নেই — কেন্দ্র "TBD" দেখানো হবে', 'No exam centers configured — center shows "TBD"'));
      if (res.fallbackToFirst > 0)
        toast("warning", bi(`সব কেন্দ্র পূর্ণ — ${res.fallbackToFirst} জন প্রথম কেন্দ্রে দেওয়া হয়েছে`, `All centers full — ${res.fallbackToFirst} routed to the first center`));
      if (res.overCapacity.length > 0)
        toast("warning", bi(`ধারণক্ষমতা ছাড়বে: ${res.overCapacity.join(", ")}`, `Will exceed capacity: ${res.overCapacity.join(", ")}`));
      if (res.created === 0 && res.existing === 0 && res.noRoll === 0)
        toast("info", bi("তৈরি করার কিছু নেই", "Nothing to generate"));
    } catch (err) {
      toast(
        "error",
        err instanceof Error
          ? bi(`তৈরি করা যায়নি: ${err.message}`, `Generation failed: ${err.message}`)
          : bi("তৈরি করা যায়নি", "Generation failed")
      );
    }
  };

  if (!mounted) return <AdmitCardsSkeleton isDark={isDark} />;

  // ── Presentation helpers (explicit theme classes — the app has no CSS vars) ──
  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";
  const labelCls = isDark ? "text-zinc-400" : "text-zinc-600";
  const inputCls = isDark
    ? "bg-white/[0.04] border-white/[0.08] text-white placeholder:text-zinc-600"
    : "bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400";
  const subtext = isDark ? "text-zinc-500" : "text-zinc-400";
  const headCls = `text-[10px] font-medium uppercase tracking-wider whitespace-nowrap ${isDark ? "text-zinc-400" : "text-zinc-500"}`;
  const actionBtn = `p-1.5 rounded-md transition-colors ${isDark ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"}`;
  const warnBox = (tone: "amber" | "red") =>
    cn(
      "flex items-center gap-2 px-3 py-2 rounded-md border text-[12px]",
      tone === "amber"
        ? isDark
          ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
          : "border-amber-200 bg-amber-50 text-amber-700"
        : isDark
          ? "border-red-500/30 bg-red-500/10 text-red-400"
          : "border-red-200 bg-red-50 text-red-600"
    );

  const warnings: { tone: "amber" | "red"; text: string }[] = [];
  if (isSuper && exam && className) {
    if (studentsError)
      warnings.push({
        tone: "red",
        text: bi(
          "রোল ডেটা আনা যায়নি — Supabase SQL Editor এ 0013 ও 0016 মাইগ্রেশন চালান",
          "Roll data unavailable — run migrations 0013 & 0016 in the Supabase SQL Editor"
        ),
      });
    if (missingRolls > 0)
      warnings.push({
        tone: "amber",
        text: bi(
          `${missingRolls} জনের পরীক্ষার রোল নেই — আগে Roll Numbers পাতায় রোল তৈরি করুন`,
          `${missingRolls} student(s) have no exam roll — generate rolls on the Roll Numbers page first`
        ),
      });
    if ((exam.routine?.length ?? 0) === 0)
      warnings.push({
        tone: "amber",
        text: bi(
          "রুটিন তৈরি করা হয়নি — কার্ডে বিষয়ের তারিখ ও সময় দেখাবে না (Routine পাতা)",
          "No routine built — subject dates/times won't show on the card (Routine page)"
        ),
      });
    if (!exam.examStartDate && !exam.examDate)
      warnings.push({
        tone: "red",
        text: bi(
          "পরীক্ষার কোনো শুরু তারিখ নেই — আগে পরীক্ষা সম্পাদনা করুন",
          "Exam has no start date — edit the exam first"
        ),
      });
  }

  const metrics = isSuper
    ? [
        { label: bi("মোট কার্ড", "Total Cards"), value: cards.length },
        { label: bi("তৈরি হয়েছে", "Generated (filter)"), value: exam ? filteredCards.length : "—" },
        { label: bi("যোগ্য অনুমোদিত", "Eligible APPROVED"), value: exam && className ? eligible.length : "—" },
        { label: bi("রোল বাকি", "Without exam roll"), value: className ? missingRolls : "—" },
      ]
    : [
        { label: bi("মোট কার্ড", "Total Cards"), value: cards.length },
        { label: bi("ফিল্টারে", "In filter"), value: filteredCards.length },
        { label: bi("নির্বাচিত", "Selected"), value: selection.selectedCount },
        { label: bi("কেন্দ্র", "Exam centers"), value: centers.length },
      ];

  const emptyTitle = !isSuper
    ? search.trim()
      ? bi("কোনো প্রবেশপত্র পাওয়া যায়নি", "No admit cards found")
      : bi("কোনো প্রবেশপত্র নেই", "No admit cards yet")
    : !exam || !className
      ? bi("পরীক্ষা ও শ্রেণী নির্বাচন করুন", "Select an exam and class")
      : search.trim()
        ? bi("কোনো প্রবেশপত্র পাওয়া যায়নি", "No admit cards found")
        : bi("এখনো কোনো প্রবেশপত্র তৈরি করা হয়নি", "No admit cards generated yet");
  const emptySub = !isSuper
    ? search.trim()
      ? bi("অনুসন্ধান পরিবর্তন করুন", "Try a different search")
      : bi(
          "প্রবেশপত্র তৈরি হলে এখানে দেখাবে — প্রতিষ্ঠান তৈরির অনুমতি নেই, সংশ্রয়ে যোগাযোগ করুন",
          "Cards appear here once they are generated — your institution cannot generate them, so contact the association"
        )
    : !exam || !className
      ? bi("নির্বাচন করলে তৈরি করা প্রবেশপত্র দেখা যাবে", "Generated admit cards will appear here")
      : search.trim()
        ? bi("অনুসন্ধান পরিবর্তন করুন", "Try a different search")
        : bi('উপরের "প্রবেশপত্র তৈরি করুন" বোতামে চাপ দিন', 'Click "Generate Admit Cards" above to create them');

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={generateMutation.isPending || !!staging} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
            {bi("প্রবেশপত্র", "Admit Cards")}
          </h1>
          <p className="text-sm mt-1 text-zinc-500">
            {isSuper
              ? bi(
                  "পরীক্ষা ও শ্রেণী নির্বাচন করে প্রবেশপত্র তৈরি করুন — একটি করে ডাউনলোড করুন বা একসাথে একাধিক A4 পিডিএফ নিন",
                  "Select an exam and class to generate admit cards — download one by one or select many for a multi-page A4 PDF"
                )
              : bi(
                  "আপনার প্রতিষ্ঠানের প্রবেশপত্র দেখুন ও ডাউনলোড করুন — একটি করে বা একাধিক নির্বাচন করে একসাথে A4 পিডিএফ নিন",
                  "View and download your institution's admit cards — one by one, or select many for one A4 PDF"
                )}
          </p>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {metrics.map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <FileCheck className={`h-5 w-5 ${iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {s.value}
                </p>
                <p className={`text-[11px] truncate ${labelCls}`}>{s.label}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Controls */}
        <div className={`${card} p-4 mb-6`}>
          <div className="flex flex-col lg:flex-row gap-3 lg:items-end">
            <div className="flex-1 min-w-0">
              <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>
                {bi("পরীক্ষা নির্বাচন", "Select Exam")}
              </label>
              <Select
                value={examId}
                onChange={(e) => {
                  setExamId(e.target.value);
                  setClassName("");
                  setSearch("");
                }}
                placeholder={bi("পরীক্ষা নির্বাচন করুন...", "Select an exam...")}
                options={exams.map((e) => ({
                  value: e.id,
                  label: `${e.name} (${e.code})`,
                }))}
                className={inputCls}
              />
            </div>
            <div className="flex-1 min-w-0">
              <label className={`block text-[11px] mb-1.5 font-medium ${labelCls}`}>
                {bi("শ্রেণী নির্বাচন", "Select Class")}
              </label>
              <Select
                value={className}
                onChange={(e) => setClassName(e.target.value)}
                disabled={!exam}
                placeholder={bi("শ্রেণী নির্বাচন করুন...", "Select a class...")}
                options={classOptions.map((n) => ({ value: n, label: n }))}
                className={inputCls}
              />
            </div>
            {isSuper && (
              <button
                onClick={handleGenerate}
                disabled={!exam || !className || generateMutation.isPending}
                className={cn(
                  "flex items-center justify-center gap-2 px-5 h-10 rounded-md text-[13px] font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed shrink-0",
                  "bg-brand-accent text-brand-accent-fg hover:opacity-90"
                )}
              >
                {generateMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                {generateMutation.isPending
                  ? bi("তৈরি হচ্ছে...", "Generating...")
                  : bi("প্রবেশপত্র তৈরি করুন", "Generate Admit Cards")}
              </button>
            )}
          </div>

          {/* Search */}
          {cards.length > 0 && (
            <div className="relative mt-3 max-w-xs">
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={bi("নাম, রেজি নং, রোল বা কেন্দ্র দিয়ে খুঁজুন...", "Search by name, reg no, roll or center...")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={cn("pl-9", inputCls)}
              />
            </div>
          )}

          {/* Counts */}
          {isSuper && exam && className && (
            <p className={`text-[11px] mt-2.5 ${subtext}`}>
              {bi(
                `অনুমোদিত: ${eligible.length} · তৈরি: ${filteredCards.length} · রোল বাকি: ${missingRolls}`,
                `APPROVED: ${eligible.length} · Generated: ${filteredCards.length} · Missing rolls: ${missingRolls}`
              )}
            </p>
          )}

          {/* Warnings */}
          {warnings.length > 0 && (
            <div className="mt-3 space-y-2">
              {warnings.map((w, i) => (
                <div key={i} className={warnBox(w.tone)}>
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{w.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Admit card list */}
        <div className={card}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileCheck className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {bi("প্রবেশপত্র তালিকা", "Admit Card List")}
                </h3>
                <span className={`text-[11px] ${subtext}`}>({filteredCards.length})</span>
              </div>
              <span className={`text-[11px] hidden sm:block ${subtext}`}>
                {bi(
                  `প্রিভিউর জন্য Eye চাপুন — বা সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন নির্বাচন করে পিডিএফ নিন`,
                  `Press Eye to preview — or select up to ${MAX_BULK_DOWNLOAD} students for one PDF`
                )}
              </span>
            </div>
          </div>

          {filteredCards.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6">
              <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                <FileCheck className={`h-7 w-7 ${iconColor}`} />
              </div>
              <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{emptyTitle}</p>
              <p className={`text-xs mt-1 text-center ${subtext}`}>{emptySub}</p>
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
                    <TableHead className={cn(headCls, "hidden md:table-cell")}>{bi("রেজি নং", "Reg No")}</TableHead>
                    <TableHead className={cn(headCls, "hidden lg:table-cell")}>{bi("পরীক্ষা", "Exam")}</TableHead>
                    <TableHead className={headCls}>{bi("শ্রেণী", "Class")}</TableHead>
                    <TableHead className={headCls}>{bi("রোল", "Roll")}</TableHead>
                    <TableHead className={cn(headCls, "hidden xl:table-cell")}>{bi("কেন্দ্র", "Center")}</TableHead>
                    <TableHead className={cn(headCls, "hidden lg:table-cell")}>{bi("তারিখ", "Date")}</TableHead>
                    <TableHead className={cn(headCls, "text-right")}>{bi("অ্যাকশন", "Actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedCards.map((c) => (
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
                      <TableCell className="hidden md:table-cell font-mono text-xs">
                        {c.registrationNumber}
                      </TableCell>
                      <TableCell className={`hidden lg:table-cell max-w-[170px] truncate text-xs ${subtext}`}>
                        {c.examName}
                      </TableCell>
                      <TableCell className="text-xs">{c.className}</TableCell>
                      <TableCell>
                        <span className={`inline-block border px-2 py-0.5 text-xs font-bold font-mono ${isDark ? "border-white/15" : "border-zinc-300"}`}>
                          {c.roll}
                        </span>
                      </TableCell>
                      <TableCell className={`hidden xl:table-cell max-w-[170px] truncate text-xs ${subtext}`}>
                        {c.examCenter}
                      </TableCell>
                      <TableCell className={`hidden lg:table-cell text-xs ${subtext}`}>
                        {formatDate(c.examDate)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            className={actionBtn}
                            title={bi("প্রিভিউ", "Preview")}
                            onClick={() => handlePreview(c)}
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            className={actionBtn}
                            title="Download PDF"
                            onClick={() => handleDownloadOne(c)}
                          >
                            <Download className="h-4 w-4" />
                          </button>
                          <button
                            className={actionBtn}
                            title={bi("প্রিন্ট", "Print")}
                            onClick={() => handlePrintOne(c)}
                          >
                            <Printer className="h-4 w-4" />
                          </button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <div className={`px-5 py-3 border-t flex flex-col sm:flex-row items-center justify-between gap-4 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                    {bi("প্রতি পৃষ্ঠায়:", "Per page:")}
                  </span>
                  <Select
                    options={[
                      { label: "10", value: "10" },
                      { label: "20", value: "20" },
                    ]}
                    value={String(pageSize)}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className={`h-8 w-20 text-xs ${inputCls}`}
                  />
                  <span className={`text-xs ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    {bi(
                      `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filteredCards.length)} / ${filteredCards.length} প্রবেশপত্র (সর্বোচ্চ ${MAX_BULK_DOWNLOAD} জন ডাউনলোড)`,
                      `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, filteredCards.length)} of ${filteredCards.length} (max ${MAX_BULK_DOWNLOAD} per download)`
                    )}
                  </span>
                </div>
                <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage} className="py-0" />
              </div>
            </>
          )}
        </div>

        {/* Floating selection bar */}
        {selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? "bg-[#1a1a1c] border border-white/[0.1]" : "bg-white border border-zinc-200"}`}>
              <span className={`text-[11px] font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
                {selection.selectedCount} / {MAX_BULK_DOWNLOAD} {bi("টি নির্বাচিত", "selected")}
                {selection.selectedCount > 1 && (
                  <span className={`ml-1.5 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    ({Math.ceil(selection.selectedCount / 2)} {bi("পাতা · ২/পাতা", "pg · 2/pg")})
                  </span>
                )}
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
                onClick={handleBulkDownload}
                disabled={isExporting}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-50"
              >
                {isExporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {bi("পিডিএফ ডাউনলোড", "Download PDF")}
              </button>
              <button
                onClick={handleBulkPrint}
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

        {/* Preview modal */}
        {preview && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-sm"
              onClick={() => setPreview(null)}
            />
            <div className="on-light relative z-50 w-full max-w-[1180px] max-h-[92vh] flex flex-col rounded-md shadow-2xl bg-white overflow-hidden">
              <div className="flex items-center justify-between px-5 py-3 border-b border-black/10 bg-black text-white">
                <span className="text-sm font-semibold">
                  {bi("প্রবেশপত্র প্রিভিউ", "Admit Card Preview")} — {preview.studentName}
                </span>
                <button
                  className="p-1 rounded hover:bg-white/10"
                  onClick={() => setPreview(null)}
                >
                  ✕
                </button>
              </div>

              <div
                ref={previewBodyRef}
                className="flex-1 overflow-hidden bg-zinc-200 p-4 flex items-center justify-center"
              >
                <div
                  style={{
                    position: "relative",
                    width: `calc(210mm * ${previewScale})`,
                    height: `calc(297mm * ${previewScale})`,
                    overflow: "hidden",
                    boxShadow: "0 6px 30px rgba(0,0,0,.35)",
                    background: "#fff",
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      width: "210mm",
                      height: "297mm",
                      transform: `scale(${previewScale})`,
                      transformOrigin: "top left",
                      position: "relative",
                      display: "flex",
                      flexDirection: "column",
                      background: "#ffffff",
                    }}
                  >
                    {/* Top half (148.5mm) — current student's admit card */}
                    <div
                      style={{
                        width: "210mm",
                        height: "148.5mm",
                        overflow: "hidden",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <div
                        style={{
                          transform: previewFit < 1 ? `scale(${previewFit})` : undefined,
                          transformOrigin: "center center",
                        }}
                      >
                        {/* lang override → card chrome follows the live language, even
                            if the view was built before the user switched it */}
                        <AdmitCardTemplate view={{ ...preview, lang }} />
                      </div>
                    </div>

                    {/* Two divided cut lines across the A4 midpoint (148.5mm) */}
                    <div
                      style={{
                        position: "absolute",
                        top: "calc(148.5mm - 2px)",
                        left: "5mm",
                        right: "5mm",
                        height: "4px",
                        borderTop: "1.25px dashed #27272a",
                        borderBottom: "1.25px dashed #27272a",
                        pointerEvents: "none",
                        zIndex: 10,
                        boxSizing: "border-box",
                      }}
                    />

                    {/* Bottom half (148.5mm) — 2nd admit card slot */}
                    <div
                      style={{
                        width: "210mm",
                        height: "148.5mm",
                        padding: "8mm 10mm",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                        boxSizing: "border-box",
                      }}
                    >
                      <div
                        style={{
                          width: "100%",
                          height: "100%",
                          border: "1.5px dashed #d4d4d8",
                          borderRadius: "6px",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          color: "#71717a",
                          textAlign: "center",
                          padding: "16px",
                        }}
                      >
                        <span style={{ fontSize: "13px", fontWeight: 700, color: "#3f3f46" }}>
                          {bi("দ্বিতীয় প্রবেশপত্রের অংশ (A4 এর নিচের অর্ধেক)", "2nd Admit Card Slot (Bottom Half of A4)")}
                        </span>
                        <span style={{ fontSize: "11px", marginTop: "4px" }}>
                          {bi(
                            "একাধিক শিক্ষার্থী নির্বাচন করে ডাউনলোড বা প্রিন্ট করলে প্রতি পাতায় ২টি প্রবেশপত্র থাকবে।",
                            "When downloading or printing multiple students, the next student's admit card prints here."
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-200 bg-white">
                <button
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md text-sm font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors disabled:opacity-50"
                  onClick={() =>
                    startExport(
                      "pdf",
                      [preview],
                      `admit-card-${preview.registrationNumber || preview.key}.pdf`
                    )
                  }
                >
                  <Download className="h-4 w-4" /> {bi("ডাউনলোড", "Download PDF")}
                </button>
                <button
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-zinc-300 text-zinc-700 text-sm font-medium hover:bg-zinc-50 transition-colors disabled:opacity-50"
                  onClick={() => startExport("print", [preview], "")}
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

        {/* PDF Generation Progress Modal / Indicator */}
        {exportProgress && (
          <div className="fixed bottom-6 right-6 z-[60] w-[340px] max-w-[calc(100vw-2rem)] animate-slideUp">
            <div
              className={`rounded-lg p-4 shadow-2xl border ${
                isDark
                  ? "bg-[#141416] border-white/[0.1] text-white"
                  : "bg-white border-zinc-200 text-zinc-900"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {exportProgress.phase === "completed" ? (
                    <div className="h-8 w-8 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                  ) : exportProgress.phase === "error" ? (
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
                      {exportProgress.phase === "completed"
                        ? bi("পিডিএফ প্রস্তুত ও ডাউনলোড সম্পন্ন", "PDF Ready & Downloaded")
                        : exportProgress.phase === "error"
                        ? bi("এক্সপোর্ট ব্যর্থ হয়েছে", "Export Failed")
                        : exportProgress.action === "print"
                        ? bi("প্রিন্ট প্রস্তুত হচ্ছে", "Preparing Print")
                        : bi("পিডিএফ তৈরি হচ্ছে...", "Creating Admit Cards PDF")}
                    </p>
                    <p className={`text-[11px] truncate ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                      {exportProgress.message}
                    </p>
                  </div>
                </div>
                {(exportProgress.phase === "completed" || exportProgress.phase === "error") && (
                  <button
                    onClick={() => setExportProgress(null)}
                    aria-label="Close"
                    className={`p-1 rounded transition-colors ${isDark ? "hover:bg-white/[0.06] text-zinc-400" : "hover:bg-zinc-100 text-zinc-500"}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Progress Bar */}
              <div className="mt-3">
                <div className="flex items-center justify-between text-[10px] font-medium mb-1.5">
                  <span className={isDark ? "text-zinc-400" : "text-zinc-500"}>
                    {exportProgress.phase === "preparing"
                      ? bi("ধাপ ১/২ · তথ্য লোড", "Step 1/2 · Loading data")
                      : exportProgress.phase === "rendering"
                      ? bi(
                          `ধাপ ২/২ · পাতা ${exportProgress.currentPage}/${exportProgress.totalPages}`,
                          `Step 2/2 · Page ${exportProgress.currentPage}/${exportProgress.totalPages}`
                        )
                      : exportProgress.phase === "saving"
                      ? bi("ফাইল সংরক্ষণ...", "Saving file...")
                      : exportProgress.phase === "completed"
                      ? bi(
                          `${exportProgress.total} কার্ড · ${exportProgress.totalPages} পাতা সম্পন্ন`,
                          `${exportProgress.total} cards · ${exportProgress.totalPages} pages complete`
                        )
                      : bi("ত্রুটি", "Error")}
                  </span>
                  <span
                    className={`font-bold tabular-nums ${
                      exportProgress.phase === "completed"
                        ? "text-emerald-500"
                        : exportProgress.phase === "error"
                        ? "text-rose-500"
                        : "text-brand-accent"
                    }`}
                  >
                    {exportProgress.percent}%
                  </span>
                </div>
                <div className={`h-2 w-full rounded-full overflow-hidden ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${
                      exportProgress.phase === "completed"
                        ? "bg-emerald-500"
                        : exportProgress.phase === "error"
                        ? "bg-rose-500"
                        : "bg-brand-accent"
                    }`}
                    style={{ width: `${exportProgress.percent}%` }}
                  />
                </div>
              </div>

              {isExporting && (
                <div className="mt-3 flex justify-end">
                  <button
                    onClick={handleCancelExport}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                      isDark
                        ? "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]"
                        : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                    }`}
                  >
                    {bi("বাতিল করুন", "Cancel")}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Hidden print staging area — print window clones these nodes */}
        {staging && (
          <div
            aria-hidden
            style={{
              position: "fixed",
              left: -10000,
              top: 0,
              background: "#fff",
              zIndex: -1,
            }}
          >
            {staging.views.map((v) => (
              <div
                key={v.key}
                ref={(el) => {
                  if (el) stagingRefs.current.set(v.key, el);
                  else stagingRefs.current.delete(v.key);
                }}
              >
                <AdmitCardTemplate view={{ ...v, lang }} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AdmitCardsSkeleton({ isDark }: { isDark: boolean }) {
  const sk = isDark ? "bg-white/[0.05]" : "bg-zinc-200/70";
  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8 animate-pulse">
        <div className={`h-7 w-48 rounded-md ${sk} mb-2.5`} />
        <div className={`h-4 w-96 max-w-full rounded-md ${sk} mb-8`} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className={`h-[66px] rounded-md ${sk}`} />
          ))}
        </div>
        <div className={`h-32 rounded-md ${sk} mb-6`} />
        <div className={`h-80 rounded-md ${sk}`} />
      </div>
    </div>
  );
}
