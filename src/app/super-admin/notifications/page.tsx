"use client";
import { useState, useEffect, useMemo } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { useTableSelection } from "@/hooks/use-table-selection";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { Badge } from "@/components/ui/badge";
import { Modal, ModalFooter } from "@/components/ui/modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import {
  useNotifications,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
  useDeleteNotification,
} from "@/lib/storage/notifications";
import {
  useNotices,
  useCreateInstitutionNotice,
  useDeleteInstitutionNotice,
  isNoticeActive,
} from "@/lib/storage/notices";
import { useAuth } from "@/lib/auth/auth";
import { Notice, Notification } from "@/lib/types";
import { formatDate } from "@/lib/storage/storage";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import {
  Bell, Check, CheckCheck, Send, Search, Filter, FileDown,
  Megaphone, Trash2, Clock, Building2, CalendarClock, Plus,
} from "lucide-react";

type DurationMode = "duration" | "datetime" | "never";
type DurationUnit = "minutes" | "hours" | "days";

const DURATION_PRESETS: { labelEn: string; labelBn: string; value: number; unit: DurationUnit }[] = [
  { labelEn: "30 min", labelBn: "৩০ মি.", value: 30, unit: "minutes" },
  { labelEn: "1 hr", labelBn: "১ ঘণ্টা", value: 1, unit: "hours" },
  { labelEn: "6 hrs", labelBn: "৬ ঘণ্টা", value: 6, unit: "hours" },
  { labelEn: "12 hrs", labelBn: "১২ ঘণ্টা", value: 12, unit: "hours" },
  { labelEn: "1 day", labelBn: "১ দিন", value: 1, unit: "days" },
  { labelEn: "3 days", labelBn: "৩ দিন", value: 3, unit: "days" },
  { labelEn: "7 days", labelBn: "৭ দিন", value: 7, unit: "days" },
];

function computeExpiryIso(
  mode: DurationMode,
  amountStr: string,
  unit: DurationUnit,
  dateTimeStr: string
): { ok: true; expiresAt: string | null } | { ok: false; errorEn: string; errorBn: string } {
  if (mode === "never") return { ok: true, expiresAt: null };

  if (mode === "datetime") {
    if (!dateTimeStr) {
      return { ok: false, errorEn: "Please select an expiration date and time", errorBn: "মেয়াদ শেষ হওয়ার তারিখ ও সময় নির্বাচন করুন" };
    }
    const parsed = new Date(dateTimeStr);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      return { ok: false, errorEn: "Expiration time must be in the future", errorBn: "মেয়াদ শেষ হওয়ার সময় ভবিষ্যতের হতে হবে" };
    }
    return { ok: true, expiresAt: parsed.toISOString() };
  }

  const amount = Number(amountStr);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, errorEn: "Duration must be greater than 0", errorBn: "সময়কাল ০-এর বেশি হতে হবে" };
  }
  const multiplier =
    unit === "minutes" ? 60 * 1000 : unit === "hours" ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  return { ok: true, expiresAt: new Date(Date.now() + amount * multiplier).toISOString() };
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getDefaultDateTimeLocal(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function NotificationsPage() {
  const { theme } = useTheme();
  const { lang: language } = useLang();
  const { toast } = useToast();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<"notices" | "inbox">("notices");

  // Inbox notification filters
  const [search, setSearch] = useState("");
  const [filterRead, setFilterRead] = useState<"all" | "read" | "unread">("all");
  const [showPdfModal, setShowPdfModal] = useState(false);

  // Notice filters & tick for live Active/Expired status
  const [noticeSearch, setNoticeSearch] = useState("");
  const [noticeFilter, setNoticeFilter] = useState<"all" | "active" | "expired">("all");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Create Notice modal state
  const [showModal, setShowModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newMessage, setNewMessage] = useState("");
  const [newType, setNewType] = useState<Notice["type"]>("info");
  const [durationMode, setDurationMode] = useState<DurationMode>("duration");
  const [durationAmount, setDurationAmount] = useState("24");
  const [durationUnit, setDurationUnit] = useState<DurationUnit>("hours");
  const [expiryDateTime, setExpiryDateTime] = useState(getDefaultDateTimeLocal);

  // Delete confirmation state
  const [noticeToDelete, setNoticeToDelete] = useState<Notice | null>(null);
  const [notifToDelete, setNotifToDelete] = useState<Notification | null>(null);

  const { user } = useAuth();
  const { data: notifications = [] } = useNotifications(user?.id || "");
  const { data: notices = [], isLoading: noticesLoading } = useNotices(!!user);

  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkAllNotificationsRead();
  const deleteNotificationMutation = useDeleteNotification();
  const createNoticeMutation = useCreateInstitutionNotice();
  const deleteNoticeMutation = useDeleteInstitutionNotice();

  useEffect(() => { setMounted(true); }, []);

  // Re-evaluate Active/Expired badge when the next active notice expires
  useEffect(() => {
    const current = Date.now();
    let nextExpiry: number | null = null;
    for (const n of notices) {
      if (!n.expiresAt) continue;
      const exp = new Date(n.expiresAt).getTime();
      if (Number.isFinite(exp) && exp > current) {
        if (nextExpiry === null || exp < nextExpiry) nextExpiry = exp;
      }
    }
    if (nextExpiry === null) return;
    const delay = Math.min(Math.max(nextExpiry - current + 200, 200), 2147483647);
    const timer = setTimeout(() => setNowMs(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [notices, nowMs]);

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);
  const readCount = useMemo(() => notifications.length - unreadCount, [notifications.length, unreadCount]);

  const activeNoticeCount = useMemo(
    () => notices.filter((n) => isNoticeActive(n, nowMs)).length,
    [notices, nowMs]
  );
  const expiredNoticeCount = useMemo(
    () => notices.length - activeNoticeCount,
    [notices.length, activeNoticeCount]
  );

  const filteredNotices = useMemo(() => notices.filter((n) => {
    const q = noticeSearch.toLowerCase();
    const matchesSearch = n.title.toLowerCase().includes(q) || n.message.toLowerCase().includes(q);
    const active = isNoticeActive(n, nowMs);
    const matchesStatus =
      noticeFilter === "all" ||
      (noticeFilter === "active" && active) ||
      (noticeFilter === "expired" && !active);
    return matchesSearch && matchesStatus;
  }), [notices, noticeSearch, noticeFilter, nowMs]);

  const filtered = useMemo(() => notifications.filter((n) => {
    const matchesSearch = n.title.toLowerCase().includes(search.toLowerCase()) || n.message.toLowerCase().includes(search.toLowerCase());
    const matchesFilter =
      filterRead === "all" ||
      (filterRead === "read" && n.read) ||
      (filterRead === "unread" && !n.read);
    return matchesSearch && matchesFilter;
  }), [notifications, search, filterRead]);

  const selection = useTableSelection(filtered);

  const pdfColumns: PdfColumn[] = useMemo(() => [
    { header: isBn ? "ধরন" : "Type", key: "type" },
    { header: isBn ? "শিরোনাম" : "Title", key: "title" },
    { header: isBn ? "বার্তা" : "Message", key: "message" },
    { header: isBn ? "তারিখ" : "Date", key: "date" },
    { header: isBn ? "অবস্থা" : "Status", key: "status" },
  ], [isBn]);

  const pdfData = useMemo(() => filtered.map((n) => ({
    type: n.type,
    title: n.title,
    message: n.message,
    date: formatDate(n.createdAt),
    status: n.read ? (isBn ? "পঠিত" : "Read") : (isBn ? "অপঠিত" : "Unread"),
  })), [filtered, isBn]);

  const computedExpiryPreview = useMemo(() => {
    const res = computeExpiryIso(durationMode, durationAmount, durationUnit, expiryDateTime);
    if (!res.ok) return { valid: false as const, text: isBn ? res.errorBn : res.errorEn };
    if (!res.expiresAt) {
      return {
        valid: true as const,
        text: isBn ? "সুপার অ্যাডমিন মুছে না ফেলা পর্যন্ত সক্রিয় থাকবে" : "Active until manually deleted by Super Admin",
      };
    }
    return {
      valid: true as const,
      text: `${isBn ? "মেয়াদ শেষ হবে:" : "Expires on:"} ${formatDateTime(res.expiresAt)}`,
    };
  }, [durationMode, durationAmount, durationUnit, expiryDateTime, isBn]);

  if (!mounted) return <NotificationsSkeleton isDark={isDark} />;

  const card = isDark ? "bg-[#141416] border border-white/[0.06] rounded-md" : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";

  const resetModalForm = () => {
    setNewTitle("");
    setNewMessage("");
    setNewType("info");
    setDurationMode("duration");
    setDurationAmount("24");
    setDurationUnit("hours");
    setExpiryDateTime(getDefaultDateTimeLocal());
  };

  const handleOpenCreateModal = () => {
    resetModalForm();
    setShowModal(true);
  };

  const handleCreateNotice = async () => {
    if (!user) return;
    if (!newTitle.trim() || !newMessage.trim()) {
      toast("error", isBn ? "শিরোনাম এবং বার্তা প্রয়োজন" : "Title and message are required");
      return;
    }

    const expiryRes = computeExpiryIso(durationMode, durationAmount, durationUnit, expiryDateTime);
    if (!expiryRes.ok) {
      toast("error", isBn ? expiryRes.errorBn : expiryRes.errorEn);
      return;
    }

    try {
      await createNoticeMutation.mutateAsync({
        title: newTitle.trim(),
        message: newMessage.trim(),
        type: newType,
        expiresAt: expiryRes.expiresAt,
      });
      setShowModal(false);
      resetModalForm();
      setActiveTab("notices");
      toast(
        "success",
        isBn ? "সকল প্রতিষ্ঠানের জন্য নোটিশ প্রকাশিত হয়েছে" : "Notice published to all institutions"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : (isBn ? "নোটিশ তৈরি করা যায়নি" : "Failed to publish notice");
      toast("error", msg);
    }
  };

  const handleConfirmDeleteNotice = async () => {
    if (!noticeToDelete) return;
    try {
      await deleteNoticeMutation.mutateAsync(noticeToDelete.id);
      setNoticeToDelete(null);
      toast(
        "success",
        isBn ? "নোটিশ এবং সংশ্লিষ্ট বিজ্ঞপ্তি মুছে ফেলা হয়েছে" : "Notice and its notifications removed"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : (isBn ? "নোটিশ মুছা যায়নি" : "Failed to delete notice");
      toast("error", msg);
    }
  };

  const handleMarkAsRead = (id: string) => {
    markReadMutation.mutate(id);
    toast("success", isBn ? "বিজ্ঞপ্তি পঠিত হিসাবে চিহ্নিত" : "Notification marked as read");
  };

  const handleMarkAllAsRead = () => {
    if (!user) return;
    markAllReadMutation.mutate(user.id);
    toast("success", isBn ? "সব বিজ্ঞপ্তি পঠিত হিসাবে চিহ্নিত" : "All notifications marked as read");
  };

  const handleConfirmDeleteNotification = async () => {
    if (!notifToDelete) return;
    try {
      await deleteNotificationMutation.mutateAsync(notifToDelete.id);
      setNotifToDelete(null);
      toast("success", isBn ? "বিজ্ঞপ্তি মুছে ফেলা হয়েছে" : "Notification deleted");
    } catch (err) {
      const msg = err instanceof Error ? err.message : (isBn ? "মুছা যায়নি" : "Failed to delete notification");
      toast("error", msg);
    }
  };

  const getTypeColor = (type: string) => {
    switch (type) {
      case "success": return "bg-emerald-500/10 text-emerald-500 border-emerald-500/20";
      case "warning": return "bg-amber-500/10 text-amber-500 border-amber-500/20";
      case "error": return "bg-red-500/10 text-red-500 border-red-500/20";
      default: return "bg-blue-500/10 text-blue-500 border-blue-500/20";
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "success": return "bg-emerald-500/10 text-emerald-500";
      case "warning": return "bg-amber-500/10 text-amber-500";
      case "error": return "bg-red-500/10 text-red-500";
      default: return "bg-blue-500/10 text-blue-500";
    }
  };

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
              {isBn ? "নোটিশ ও বিজ্ঞপ্তি" : "Notices & Notifications"}
            </h1>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
              {isBn
                ? "সকল প্রতিষ্ঠানের জন্য সময়সীমাভিত্তিক নোটিশ প্রকাশ এবং সিস্টেম বিজ্ঞপ্তি পরিচালনা করুন"
                : "Publish timed notices to all institutions and manage system alerts"}
            </p>
          </div>
          <button
            onClick={handleOpenCreateModal}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-xs font-semibold bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-opacity shrink-0"
          >
            <Plus className="h-4 w-4" />
            {isBn ? "সব প্রতিষ্ঠানের জন্য নোটিশ তৈরি" : "Create Notice for All Institutions"}
          </button>
        </div>

        <Tabs defaultValue="notices" value={activeTab} onValueChange={(v) => setActiveTab(v as "notices" | "inbox")}>
          <TabsList className="mb-2">
            <TabsTrigger value="notices">
              <Megaphone className="h-4 w-4" />
              <span>{isBn ? "প্রতিষ্ঠান নোটিশ" : "Institution Notices"}</span>
              <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                isDark ? "bg-white/[0.08] text-zinc-300" : "bg-zinc-200 text-zinc-700"
              }`}>
                {activeNoticeCount}
              </span>
            </TabsTrigger>
            <TabsTrigger value="inbox">
              <Bell className="h-4 w-4" />
              <span>{isBn ? "সিস্টেম বিজ্ঞপ্তি" : "Inbox Notifications"}</span>
              {unreadCount > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-blue-500/15 text-blue-500">
                  {unreadCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Institution Notices */}
          <TabsContent value="notices">
            {/* Metric Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
              {[
                { label: isBn ? "মোট নোটিশ" : "Total Notices", value: notices.length, icon: Megaphone },
                { label: isBn ? "সক্রিয় নোটিশ" : "Active Notices", value: activeNoticeCount, icon: Clock },
                { label: isBn ? "মেয়াদোত্তীর্ণ" : "Expired", value: expiredNoticeCount, icon: CalendarClock },
              ].map((s) => (
                <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
                  <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                    <s.icon className={`h-5 w-5 ${iconColor}`} />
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
                  <input
                    type="text"
                    placeholder={isBn ? "নোটিশের শিরোনাম বা বার্তায় অনুসন্ধান..." : "Search notices by title or message..."}
                    value={noticeSearch}
                    onChange={(e) => setNoticeSearch(e.target.value)}
                    className={`w-full pl-10 pr-4 py-2 rounded-md text-sm transition-colors ${
                      isDark
                        ? "bg-white/[0.04] border border-white/[0.06] text-white placeholder:text-zinc-500 focus:border-white/[0.12]"
                        : "bg-zinc-50 border border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300"
                    } focus:outline-none`}
                  />
                </div>
                <div className="flex gap-2">
                  {(["all", "active", "expired"] as const).map((statusKey) => (
                    <button
                      key={statusKey}
                      onClick={() => setNoticeFilter(statusKey)}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                        noticeFilter === statusKey
                          ? isDark ? "bg-white/[0.1] text-white" : "bg-zinc-200 text-zinc-900"
                          : isDark ? "bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "bg-zinc-50 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                      }`}
                    >
                      {statusKey === "all" && <Filter className="h-3.5 w-3.5" />}
                      {statusKey === "all"
                        ? (isBn ? "সব" : "All")
                        : statusKey === "active"
                          ? (isBn ? "সক্রিয়" : "Active")
                          : (isBn ? "মেয়াদোত্তীর্ণ" : "Expired")}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Notices Table */}
            <div className={`${card} overflow-hidden`}>
              <div className={`px-5 py-4 border-b flex items-center justify-between ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <div className="flex items-center gap-2">
                  <Megaphone className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? "সকল প্রতিষ্ঠানের নোটিশ" : "Broadcast Notices"}
                  </h3>
                  <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    ({filteredNotices.length})
                  </span>
                </div>
              </div>

              {noticesLoading ? (
                <div className="flex justify-center py-16">
                  <div className="h-6 w-6 border-2 border-current border-t-transparent rounded-full animate-spin text-zinc-400" />
                </div>
              ) : filteredNotices.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
                  <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                    <Megaphone className={`h-7 w-7 ${iconColor}`} />
                  </div>
                  <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? "কোনো প্রতিষ্ঠান নোটিশ নেই" : "No institution notices"}
                  </p>
                  <p className={`text-xs mt-1 max-w-sm ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    {isBn
                      ? "নতুন নোটিশ তৈরি করলে তা সকল প্রতিষ্ঠানের ড্যাশবোর্ডে নিবন্ধন পরিসংখ্যান কার্ডের নিচে দেখা যাবে।"
                      : "Create a notice to display it below the Registration Stats card on every institution's dashboard."}
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{isBn ? "ধরন" : "Type"}</TableHead>
                      <TableHead>{isBn ? "শিরোনাম" : "Title"}</TableHead>
                      <TableHead>{isBn ? "বার্তা" : "Message"}</TableHead>
                      <TableHead>{isBn ? "লক্ষ্য" : "Target"}</TableHead>
                      <TableHead>{isBn ? "মেয়াদ" : "Duration / Expires"}</TableHead>
                      <TableHead>{isBn ? "অবস্থা" : "Status"}</TableHead>
                      <TableHead className="text-right">{isBn ? "কার্যক্রম" : "Actions"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredNotices.map((n) => {
                      const active = isNoticeActive(n, nowMs);
                      return (
                        <TableRow key={n.id} className={!active ? "opacity-60" : ""}>
                          <TableCell>
                            <div className={`inline-flex items-center justify-center h-8 w-8 rounded-md ${getTypeIcon(n.type)}`}>
                              <Megaphone className="h-4 w-4" />
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="min-w-[140px]">
                              <p className={`font-medium text-sm ${isDark ? "text-white" : "text-zinc-900"}`}>{n.title}</p>
                              <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                                {formatDateTime(n.createdAt)}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell>
                            <p className={`text-sm max-w-md whitespace-pre-wrap ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                              {n.message}
                            </p>
                          </TableCell>
                          <TableCell>
                            <span className={`inline-flex items-center gap-1.5 text-xs ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                              <Building2 className="h-3.5 w-3.5 text-zinc-400" />
                              {isBn ? "সব প্রতিষ্ঠান" : "All Institutions"}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className={`text-xs ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
                              {n.expiresAt
                                ? formatDateTime(n.expiresAt)
                                : (isBn ? "মুছে ফেলা পর্যন্ত" : "Until deleted")}
                            </span>
                          </TableCell>
                          <TableCell>
                            <Badge className={`text-[10px] border ${
                              active
                                ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
                                : "bg-zinc-500/10 text-zinc-400 border-zinc-500/20"
                            }`}>
                              {active ? (isBn ? "সক্রিয়" : "Active") : (isBn ? "মেয়াদোত্তীর্ণ" : "Expired")}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            <button
                              onClick={() => setNoticeToDelete(n)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                isDark
                                  ? "bg-red-500/10 text-red-400 hover:bg-red-500/20"
                                  : "bg-red-50 text-red-600 hover:bg-red-100"
                              }`}
                            >
                              <Trash2 className="h-3 w-3" /> {isBn ? "মুছুন" : "Delete"}
                            </button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>

          {/* TAB 2: Inbox Notifications */}
          <TabsContent value="inbox">
            {/* Metric Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
              {[
                { label: isBn ? "মোট" : "Total", value: notifications.length },
                { label: isBn ? "অপঠিত" : "Unread", value: unreadCount },
                { label: isBn ? "পঠিত" : "Read", value: readCount },
              ].map((s) => (
                <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
                  <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                    <Bell className={`h-5 w-5 ${iconColor}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>{s.value}</p>
                    <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{s.label}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Filters & Actions */}
            <div className={`${card} p-4 mb-6`}>
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-500" : "text-zinc-400"}`} />
                  <input
                    type="text"
                    placeholder={isBn ? "শিরোনাম বা বার্তায় অনুসন্ধান..." : "Search by title or message..."}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className={`w-full pl-10 pr-4 py-2 rounded-md text-sm transition-colors ${
                      isDark
                        ? "bg-white/[0.04] border border-white/[0.06] text-white placeholder:text-zinc-500 focus:border-white/[0.12]"
                        : "bg-zinc-50 border border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300"
                    } focus:outline-none`}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setFilterRead("all")}
                    className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                      filterRead === "all"
                        ? isDark ? "bg-white/[0.1] text-white" : "bg-zinc-200 text-zinc-900"
                        : isDark ? "bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "bg-zinc-50 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5" /> {isBn ? "সব" : "All"}
                  </button>
                  <button
                    onClick={() => setFilterRead("unread")}
                    className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                      filterRead === "unread"
                        ? isDark ? "bg-white/[0.1] text-white" : "bg-zinc-200 text-zinc-900"
                        : isDark ? "bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "bg-zinc-50 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                    }`}
                  >
                    {isBn ? "অপঠিত" : "Unread"}
                  </button>
                  <button
                    onClick={() => setFilterRead("read")}
                    className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                      filterRead === "read"
                        ? isDark ? "bg-white/[0.1] text-white" : "bg-zinc-200 text-zinc-900"
                        : isDark ? "bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08]" : "bg-zinc-50 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                    }`}
                  >
                    {isBn ? "পঠিত" : "Read"}
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between mt-3 pt-3 border-t border-zinc-200 dark:border-white/[0.04]">
                <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                  {isBn ? `${filtered.length}টি বিজ্ঞপ্তি` : `${filtered.length} notifications`}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={handleMarkAllAsRead}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
                      isDark
                        ? "bg-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.1]"
                        : "bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200"
                    }`}
                  >
                    <CheckCheck className="h-3.5 w-3.5" /> {isBn ? "সব পঠিত হিসাবে চিহ্নিত" : "Mark All Read"}
                  </button>
                </div>
              </div>
            </div>

            {/* Notification Table */}
            <div className={`${card} overflow-hidden`}>
              <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <div className="flex items-center gap-2">
                  <Bell className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                  <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? "বিজ্ঞপ্তি" : "Notifications"}
                  </h3>
                  <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    ({filtered.length})
                  </span>
                </div>
              </div>
              {filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16">
                  <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? "bg-white/[0.08]" : "bg-zinc-100"}`}>
                    <Bell className={`h-7 w-7 ${iconColor}`} />
                  </div>
                  <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? "কোনো বিজ্ঞপ্তি নেই" : "No notifications"}
                  </p>
                  <p className={`text-xs mt-1 ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                    {isBn ? "নতুন বিজ্ঞপ্তি এখানে দেখা যাবে" : "New notifications will appear here"}
                  </p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <TableCheckbox checked={selection.allSelected} indeterminate={selection.someSelected} onChange={selection.toggleAll} />
                      </TableHead>
                      <TableHead>{isBn ? "ধরন" : "Type"}</TableHead>
                      <TableHead>{isBn ? "শিরোনাম" : "Title"}</TableHead>
                      <TableHead>{isBn ? "বার্তা" : "Message"}</TableHead>
                      <TableHead>{isBn ? "তারিখ" : "Date"}</TableHead>
                      <TableHead>{isBn ? "অবস্থা" : "Status"}</TableHead>
                      <TableHead className="text-right">{isBn ? "কার্যক্রম" : "Actions"}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((n) => (
                      <TableRow key={n.id} className={`${!n.read ? (isDark ? "bg-white/[0.02]" : "bg-blue-50/30") : ""} ${selection.isSelected(n.id) ? "bg-brand-accent-soft" : ""}`}>
                        <TableCell className="w-10">
                          <TableCheckbox checked={selection.isSelected(n.id)} onChange={() => selection.toggle(n.id)} />
                        </TableCell>
                        <TableCell>
                          <div className={`inline-flex items-center justify-center h-8 w-8 rounded-md ${getTypeIcon(n.type)}`}>
                            <Bell className="h-4 w-4" />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <span className={`font-medium text-sm ${isDark ? "text-white" : "text-zinc-900"}`}>
                              {n.title}
                            </span>
                            {!n.read && (
                              <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" />
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className={`text-sm ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
                            {n.message}
                          </span>
                        </TableCell>
                        <TableCell>
                          <span className={`text-xs ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                            {formatDate(n.createdAt)}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge className={`text-[10px] border ${getTypeColor(n.type)}`}>
                            {n.type}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!n.read && (
                              <button
                                onClick={() => handleMarkAsRead(n.id)}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                  isDark
                                    ? "bg-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.1]"
                                    : "bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200"
                                }`}
                              >
                                <Check className="h-3 w-3" /> {isBn ? "পঠিত" : "Read"}
                              </button>
                            )}
                            <button
                              onClick={() => setNotifToDelete(n)}
                              aria-label={isBn ? "বিজ্ঞপ্তি মুছুন" : "Delete notification"}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                                isDark
                                  ? "bg-red-500/10 text-red-400 hover:bg-red-500/20"
                                  : "bg-red-50 text-red-600 hover:bg-red-100"
                              }`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {activeTab === "inbox" && selection.selectedCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
          <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? "bg-[#1a1a1c] border border-white/[0.1]" : "bg-white border border-zinc-200"}`}>
            <span className={`text-[11px] font-medium ${isDark ? "text-zinc-300" : "text-zinc-700"}`}>
              {selection.selectedCount} {isBn ? "টি নির্বাচিত" : "selected"}
            </span>
            <button onClick={() => setShowPdfModal(true)} className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors">
              <FileDown className="h-3.5 w-3.5" /> {isBn ? "ডাউনলোড পিডিএফ" : "Download PDF"}
            </button>
          </div>
        </div>
      )}

      <PdfExportModal
        open={showPdfModal}
        onClose={() => setShowPdfModal(false)}
        title={isBn ? "বিজ্ঞপ্তি তালিকা" : "Notifications List"}
        columns={pdfColumns}
        data={pdfData}
      />

      {/* Create Notice Modal */}
      <Modal
        open={showModal}
        onClose={() => setShowModal(false)}
        title={isBn ? "সকল প্রতিষ্ঠানের জন্য নোটিশ তৈরি" : "Create Notice for All Institutions"}
        description={
          isBn
            ? "এই নোটিশটি সকল প্রতিষ্ঠানের ড্যাশবোর্ডে নিবন্ধন পরিসংখ্যান কার্ডের নিচে প্রদর্শিত হবে এবং সময় শেষ হলে স্বয়ংক্রিয়ভাবে সরে যাবে।"
            : "Displayed below the Registration Stats card on every institution dashboard until its duration ends or you delete it."
        }
      >
        <div className="space-y-4">
          <div className={`flex items-center gap-2 px-3 py-2 rounded-md text-xs ${
            isDark ? "bg-white/[0.04] border border-white/[0.06] text-zinc-300" : "bg-zinc-50 border border-zinc-200 text-zinc-700"
          }`}>
            <Building2 className="h-4 w-4 text-brand-accent shrink-0" />
            <span>{isBn ? "প্রাপক: সকল নিবন্ধিত প্রতিষ্ঠান" : "Target: All Institutions"}</span>
          </div>

          <div>
            <label className={`block text-xs font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {isBn ? "শিরোনাম" : "Title"}
            </label>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={isBn ? "নোটিশের শিরোনাম লিখুন" : "Enter notice title"}
              className={`w-full px-3 py-2 rounded-md text-sm transition-colors ${
                isDark
                  ? "bg-white/[0.04] border border-white/[0.06] text-white placeholder:text-zinc-500 focus:border-white/[0.12]"
                  : "bg-zinc-50 border border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300"
              } focus:outline-none`}
            />
          </div>

          <div>
            <label className={`block text-xs font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {isBn ? "বার্তা" : "Message"}
            </label>
            <textarea
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
              placeholder={isBn ? "বিস্তারিত নোটিশ বার্তা লিখুন" : "Write the notice message"}
              rows={3}
              className={`w-full px-3 py-2 rounded-md text-sm transition-colors resize-none ${
                isDark
                  ? "bg-white/[0.04] border border-white/[0.06] text-white placeholder:text-zinc-500 focus:border-white/[0.12]"
                  : "bg-zinc-50 border border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-300"
              } focus:outline-none`}
            />
          </div>

          <div>
            <label className={`block text-xs font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {isBn ? "ধরন" : "Type"}
            </label>
            <div className="flex gap-2">
              {(["info", "success", "warning", "error"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setNewType(t)}
                  className={`flex-1 px-3 py-2 rounded-md text-xs font-medium transition-colors border ${
                    newType === t
                      ? getTypeColor(t) + " border-current"
                      : isDark
                        ? "bg-white/[0.04] border-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.08]"
                        : "bg-zinc-50 border-zinc-200 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
                  }`}
                >
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={`block text-xs font-medium mb-1.5 ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>
              {isBn ? "নোটিশের সময়কাল" : "Notice Time Duration"}
            </label>
            <div className="grid grid-cols-3 gap-2 mb-3">
              {([
                { key: "duration", labelEn: "Duration", labelBn: "সময়কাল" },
                { key: "datetime", labelEn: "End Date/Time", labelBn: "নির্দিষ্ট সময়" },
                { key: "never", labelEn: "Until Deleted", labelBn: "মেয়াদহীন" },
              ] as const).map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setDurationMode(m.key)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors border ${
                    durationMode === m.key
                      ? "bg-brand-accent-soft text-brand-accent border-[color:var(--brand-accent)]"
                      : isDark
                        ? "bg-white/[0.04] border-white/[0.06] text-zinc-400 hover:text-white"
                        : "bg-zinc-50 border-zinc-200 text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {isBn ? m.labelBn : m.labelEn}
                </button>
              ))}
            </div>

            {durationMode === "duration" && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {DURATION_PRESETS.map((p) => {
                    const selected = Number(durationAmount) === p.value && durationUnit === p.unit;
                    return (
                      <button
                        key={`${p.value}-${p.unit}`}
                        type="button"
                        onClick={() => {
                          setDurationAmount(String(p.value));
                          setDurationUnit(p.unit);
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                          selected
                            ? "bg-brand-accent text-brand-accent-fg"
                            : isDark
                              ? "bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1]"
                              : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                        }`}
                      >
                        {isBn ? p.labelBn : p.labelEn}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={durationAmount}
                    onChange={(e) => setDurationAmount(e.target.value)}
                    className={`w-28 px-3 py-2 rounded-md text-sm transition-colors ${
                      isDark
                        ? "bg-white/[0.04] border border-white/[0.06] text-white focus:border-white/[0.12]"
                        : "bg-zinc-50 border border-zinc-200 text-zinc-900 focus:border-zinc-300"
                    } focus:outline-none`}
                  />
                  <select
                    value={durationUnit}
                    onChange={(e) => setDurationUnit(e.target.value as DurationUnit)}
                    className={`flex-1 px-3 py-2 rounded-md text-sm transition-colors ${
                      isDark
                        ? "bg-white/[0.04] border border-white/[0.06] text-white focus:border-white/[0.12]"
                        : "bg-zinc-50 border border-zinc-200 text-zinc-900 focus:border-zinc-300"
                    } focus:outline-none`}
                  >
                    <option value="minutes">{isBn ? "মিনিট" : "Minutes"}</option>
                    <option value="hours">{isBn ? "ঘণ্টা" : "Hours"}</option>
                    <option value="days">{isBn ? "দিন" : "Days"}</option>
                  </select>
                </div>
              </div>
            )}

            {durationMode === "datetime" && (
              <input
                type="datetime-local"
                value={expiryDateTime}
                onChange={(e) => setExpiryDateTime(e.target.value)}
                className={`w-full px-3 py-2 rounded-md text-sm transition-colors ${
                  isDark
                    ? "bg-white/[0.04] border border-white/[0.06] text-white focus:border-white/[0.12]"
                    : "bg-zinc-50 border border-zinc-200 text-zinc-900 focus:border-zinc-300"
                } focus:outline-none`}
              />
            )}

            <p className={`mt-2 text-[11px] flex items-center gap-1.5 ${
              computedExpiryPreview.valid
                ? isDark ? "text-zinc-400" : "text-zinc-500"
                : "text-red-500"
            }`}>
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>{computedExpiryPreview.text}</span>
            </p>
          </div>
        </div>

        <ModalFooter>
          <button
            type="button"
            onClick={() => setShowModal(false)}
            className={`px-4 py-2 rounded-md text-xs font-medium transition-colors ${
              isDark
                ? "bg-white/[0.06] text-zinc-400 hover:text-white hover:bg-white/[0.1]"
                : "bg-zinc-100 text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200"
            }`}
          >
            {isBn ? "বাতিল" : "Cancel"}
          </button>
          <button
            type="button"
            disabled={createNoticeMutation.isPending}
            onClick={handleCreateNotice}
            className="px-4 py-2 rounded-md text-xs font-semibold transition-opacity flex items-center gap-2 bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {createNoticeMutation.isPending
              ? (isBn ? "প্রকাশ হচ্ছে..." : "Publishing...")
              : (isBn ? "নোটিশ প্রকাশ করুন" : "Publish Notice")}
          </button>
        </ModalFooter>
      </Modal>

      {/* Delete Notice Confirmation */}
      <ConfirmDialog
        open={!!noticeToDelete}
        onClose={() => setNoticeToDelete(null)}
        onConfirm={handleConfirmDeleteNotice}
        title={isBn ? "নোটিশ মুছে ফেলবেন?" : "Delete Notice?"}
        description={
          isBn
            ? `"${noticeToDelete?.title ?? ""}" মুছে ফেললে এটি সকল প্রতিষ্ঠানের ড্যাশবোর্ড এবং বিজ্ঞপ্তি তালিকা থেকে সরে যাবে।`
            : `Deleting "${noticeToDelete?.title ?? ""}" will remove it from every institution's dashboard and notification bell.`
        }
        confirmText={isBn ? "মুছে ফেলুন" : "Delete"}
      />

      {/* Delete Inbox Notification Confirmation */}
      <ConfirmDialog
        open={!!notifToDelete}
        onClose={() => setNotifToDelete(null)}
        onConfirm={handleConfirmDeleteNotification}
        title={isBn ? "বিজ্ঞপ্তি মুছে ফেলবেন?" : "Delete Notification?"}
        description={
          isBn
            ? `"${notifToDelete?.title ?? ""}" স্থায়ীভাবে মুছে ফেলা হবে।`
            : `This will permanently remove "${notifToDelete?.title ?? ""}".`
        }
        confirmText={isBn ? "মুছে ফেলুন" : "Delete"}
      />
    </div>
  );
}

function NotificationsSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-white border border-zinc-200 shadow-sm";
  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-12 mb-6`} />
        <div className={`${card} rounded-md h-64`} />
      </div>
    </div>
  );
}
