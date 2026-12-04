"use client";
import { useState, useEffect, useMemo } from "react";
import { useParams } from "next/navigation";
import Image from "next/image";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { useTableSelection } from "@/hooks/use-table-selection";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { useInstitutionBySlug } from "@/lib/storage/institutions";
import { useStudentsByInstitution } from "@/lib/storage/students";
import { useAllRegistrationsByInstitution, normalizeRegistrationStatus } from "@/lib/storage/registrations";
import { useExams } from "@/lib/storage/exams";
import { useResultsByInstitution } from "@/lib/storage/results";
import { usePaymentsByInstitution } from "@/lib/storage/payments";
import { useCurrentSession } from "@/lib/storage/sessions";
import { useClasses } from "@/lib/storage/classes";
import { useActiveNotices } from "@/lib/storage/notices";
import { Users, FileText, ClipboardList, Clock, CheckCircle, XCircle, DollarSign, Wallet, Activity, ArrowRight, FileDown, GraduationCap, BarChart3, Megaphone, Info, AlertTriangle } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils/helpers";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { LoadingBar } from "@/components/ui/loading-bar";
import { Notice, Registration } from "@/lib/types";
import {
  AnimatedCounter, FadeIn, StaggerContainer, StaggerItem, useEntranceClock,
} from "@/components/animation";

/** Rounds interpolated counter figures so currency never flickers decimals. */
const formatCountCurrency = (n: number) => `৳${Math.round(n).toLocaleString()}`;

export default function InstitutionDashboardPage() {
  const params = useParams();
  const slug = params.institutionSlug as string;
  const [mounted, setMounted] = useState(false);
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [selectedClass, setSelectedClass] = useState<string | null>(null);

  useEffect(() => { setMounted(true); }, []);

  const isDark = theme === "dark";
  const isBn = language === "bn";
  // Absolute entrance timeline from mount (spec §7) — late data skips any
  // part of the schedule that already elapsed instead of waiting it out.
  const clock = useEntranceClock();
  const seq = {
    head: clock(0.15),
    sub: clock(0.25),
    cards: clock(0.35),
    sections: clock(0.65),
    rows: clock(0.72),
    table: clock(0.8),
    tableRows: clock(0.86),
  };

  const { data: inst } = useInstitutionBySlug(slug);
  const { data: currentSession } = useCurrentSession();
  const { data: students = [], isFetching } = useStudentsByInstitution(inst?.id || '', currentSession?.id);
  const { data: registrations = [] } = useAllRegistrationsByInstitution(inst?.id || '', currentSession?.id);
  const { data: exams = [] } = useExams();
  const { data: results = [] } = useResultsByInstitution(inst?.id || '', currentSession?.id);
  const { data: payments = [] } = usePaymentsByInstitution(inst?.id || '', currentSession?.id);
  const { data: allClasses = [] } = useClasses();
  const { data: activeNotices = [] } = useActiveNotices(!!inst?.id);

  // Class-wise student breakdown (male, female, other, total)
  const classStats = useMemo(() => {
    const statsMap = new Map<string, { className: string; male: number; female: number; other: number; total: number }>();

    // 1. Seed classes from allClasses so they appear in curriculum sequence
    allClasses.forEach((c) => {
      if (c.isActive !== false) {
        statsMap.set(c.name, {
          className: c.name,
          male: 0,
          female: 0,
          other: 0,
          total: 0,
        });
      }
    });

    // 2. Aggregate students of this institution
    students.forEach((s) => {
      const cName = (s.class || "").trim();
      const key = cName || (isBn ? "শ্রেণিহীন" : "Unassigned");
      if (!statsMap.has(key)) {
        statsMap.set(key, {
          className: key,
          male: 0,
          female: 0,
          other: 0,
          total: 0,
        });
      }
      const entry = statsMap.get(key)!;
      const g = (s.gender || "").trim().toUpperCase();
      if (g === "MALE") {
        entry.male++;
      } else if (g === "FEMALE") {
        entry.female++;
      } else {
        entry.other++;
      }
      entry.total++;
    });

    const orderMap = new Map<string, number>();
    allClasses.forEach((c, idx) => orderMap.set(c.name, idx));

    const list = Array.from(statsMap.values()).filter((c) => c.total > 0);
    list.sort((a, b) => {
      const ordA = orderMap.has(a.className) ? orderMap.get(a.className)! : 999;
      const ordB = orderMap.has(b.className) ? orderMap.get(b.className)! : 999;
      if (ordA !== ordB) return ordA - ordB;
      return a.className.localeCompare(b.className);
    });

    return list;
  }, [students, allClasses, isBn]);

  const classTotals = useMemo(() => {
    return classStats.reduce(
      (acc, curr) => ({
        male: acc.male + curr.male,
        female: acc.female + curr.female,
        other: acc.other + curr.other,
        total: acc.total + curr.total,
      }),
      { male: 0, female: 0, other: 0, total: 0 }
    );
  }, [classStats]);

  // Latest registration per student (for Registration Number + status).
  const latestReg = useMemo(() => {
    const map = new Map<string, Registration>();
    for (const r of registrations) {
      if (!r.studentId) continue;
      const existing = map.get(r.studentId);
      if (!existing || new Date(r.createdAt || 0) >= new Date(existing.createdAt || 0)) {
        map.set(r.studentId, r);
      }
    }
    return map;
  }, [registrations]);
  const getRegNumber = (studentId: string) => latestReg.get(studentId)?.registrationNumber || '-';
  const getRegStatus = (studentId: string) => normalizeRegistrationStatus(latestReg.get(studentId)?.status);

  const selection = useTableSelection(students);

  const pdfColumns: PdfColumn[] = [
    { header: isBn ? 'নাম' : 'Name', key: 'name' },
    { header: isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number', key: 'regNumber' },
    { header: isBn ? 'পিতার নাম' : 'Father', key: 'father' },
    { header: isBn ? 'মাতার নাম' : 'Mother', key: 'mother' },
    { header: isBn ? 'ফোন' : 'Phone', key: 'phone' },
    { header: isBn ? 'শ্রেণী' : 'Class', key: 'class' },
    { header: isBn ? 'স্ট্যাটাস' : 'Status', key: 'status' },
  ];

  const pdfData = students
    .filter((s) => selection.isSelected(s.id))
    .map((s) => ({
      name: `${s.firstName} ${s.lastName}`,
      regNumber: latestReg.get(s.id)?.registrationNumber || '-',
      father: s.fatherName || '-',
      mother: s.motherName || '-',
      phone: s.phone || '-',
      class: s.class,
      status: getRegStatus(s.id) || s.status,
      photo: s.photo || '',
    }));

  if (!mounted) return <DashboardSkeleton isDark={isDark} />;
  if (!inst) return null;

  const totalCollected = payments.reduce((sum, p) => sum + (p.status === 'PAID' ? p.amount : 0), 0);
  // Due = sum of exam fees for all pending (not yet approved) registrations
  const totalDue = registrations
    .filter(r => r.status === 'PENDING')
    .reduce((sum, r) => sum + r.paymentAmount, 0);
  const pendingStudents = registrations.filter(r => r.status === 'PENDING').length;
  const approvedStudents = registrations.filter(r => r.status === 'APPROVED' || r.status === 'VERIFIED').length;
  const rejectedStudents = registrations.filter(r => r.status === 'REJECTED').length;
  const activeExams = exams.filter(e => e.status === 'OPEN' || e.status === 'PUBLISHED').length;

  const card = isDark ? "bg-[#141416] border border-white/[0.06] rounded-md" : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <FadeIn delay={seq.head} duration={0.4} y={8} blur={4}>
            <div className="flex items-center gap-3">
              <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
                {isBn ? 'প্রতিষ্ঠান ড্যাশবোর্ড' : 'Institution Dashboard'}
              </h1>
              <Badge status={inst.status} />
            </div>
          </FadeIn>
          <FadeIn delay={seq.sub} duration={0.4} y={8}>
            <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
              {isBn ? 'আপনার প্রতিষ্ঠানের পরিসংখ্যান এবং পরিচালনা' : 'Overview and management of your institution'}
            </p>
          </FadeIn>
        </div>

        {/* Metric Cards */}
        <StaggerContainer delay={seq.cards} increment={0.04}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {[
            { icon: Users, label: isBn ? 'মোট শিক্ষার্থী' : 'Total Students', value: students.length },
            { icon: Activity, label: isBn ? 'সক্রিয় পরীক্ষা' : 'Active Exams', value: activeExams },
            { icon: Clock, label: isBn ? 'আবেদন প্রতীক্ষা' : 'Pending Applications', value: pendingStudents },
            { icon: CheckCircle, label: isBn ? 'অনুমোদিত' : 'Approved', value: approvedStudents },
          ].map((s, i) => (
            <StaggerItem key={`stat-${i}`} index={i}>
              <div className={`${card} px-4 py-3 flex items-center gap-3 hover-lift group`}>
                <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg} transition-transform duration-200 group-hover:scale-105`}>
                  <s.icon className={`h-5 w-5 ${iconColor}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
                    <AnimatedCounter value={s.value} delay={seq.cards + i * 0.04} />
                  </p>
                  <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{s.label}</p>
                </div>
              </div>
            </StaggerItem>
          ))}
        </div>

        {/* Revenue Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
          {[
            { icon: DollarSign, label: isBn ? 'সংগ্রহিত' : 'Total Collected', value: totalCollected, format: formatCountCurrency },
            { icon: Wallet, label: isBn ? 'বকেয়া' : 'Total Due', value: totalDue, format: formatCountCurrency },
            { icon: XCircle, label: isBn ? 'প্রত্যাখ্যান' : 'Rejected', value: rejectedStudents, format: undefined },
          ].map((s, i) => (
            <StaggerItem key={`revenue-${i}`} index={i + 4}>
              <div className={`${card} px-4 py-3 flex items-center gap-3 hover-lift group`}>
                <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg} transition-transform duration-200 group-hover:scale-105`}>
                  <s.icon className={`h-5 w-5 ${iconColor}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`text-lg font-bold tracking-tight leading-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
                    <AnimatedCounter value={s.value} format={s.format} delay={seq.cards + (i + 4) * 0.04} />
                  </p>
                  <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{s.label}</p>
                </div>
              </div>
            </StaggerItem>
          ))}
        </div>
        </StaggerContainer>

        {/* Content Grid */}
        <FadeIn delay={seq.sections} duration={0.45} y={12}>
        <div className="grid grid-cols-12 gap-6">
          {/* Left: Available Exams & Registration Stats */}
          <div className="col-span-12 lg:col-span-5 space-y-6">
            {/* Available Exams */}
            <div className={`${card}`}>
              <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FileText className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                    <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                      {isBn ? 'উপলব্ধ পরীক্ষা' : 'Available Exams'}
                    </h3>
                  </div>
                  {exams.length > 0 && (
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${isDark ? "bg-white/[0.06] text-zinc-400" : "bg-zinc-100 text-zinc-600"}`}>
                      {exams.length}
                    </span>
                  )}
                </div>
              </div>
              {exams.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12">
                  <div className={`h-12 w-12 rounded-md flex items-center justify-center mb-3 ${isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'}`}>
                    <FileText className={`h-6 w-6 ${iconColor}`} />
                  </div>
                  <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'কোনো পরীক্ষা নেই' : 'No exams available'}</p>
                </div>
              ) : (
                <div className={`divide-y ${isDark ? 'divide-white/[0.04]' : 'divide-zinc-100'}`}>
                  {exams.slice(0, 5).map((exam, i) => (
                    <div
                      key={exam.id}
                      className={`flex items-center justify-between px-5 py-3 transition-colors anim-enter ${isDark ? "hover:bg-white/[0.02]" : "hover:bg-zinc-50/50"}`}
                      style={{ '--anim-delay': `${seq.rows + i * 0.04}s`, '--anim-dur': '0.4s', '--anim-y': '6px' } as React.CSSProperties}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`h-8 w-8 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-400' : 'bg-zinc-100 text-zinc-500'}`}>
                          {exam.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <p className={`text-sm font-medium truncate ${isDark ? "text-zinc-200" : "text-zinc-700"}`}>{exam.name}</p>
                          <p className={`text-[11px] truncate ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>{exam.code} · {exam.academicYear}</p>
                        </div>
                      </div>
                      <Badge status={exam.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Registration Stats */}
            <div className={`${card}`}>
              <div className={`px-5 py-3.5 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <h3 className={`text-xs font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {isBn ? 'নিবন্ধন পরিসংখ্যান' : 'Registration Stats'}
                </h3>
              </div>
              <div className="p-4 grid grid-cols-3 gap-2.5">
                {[
                  { label: isBn ? 'বিচারাধীন' : 'Pending', value: pendingStudents, icon: Clock, color: "text-amber-500" },
                  { label: isBn ? 'অনুমোদিত' : 'Approved', value: approvedStudents, icon: CheckCircle, color: "text-emerald-500" },
                  { label: isBn ? 'প্রত্যাখ্যান' : 'Rejected', value: rejectedStudents, icon: XCircle, color: "text-rose-500" },
                ].map((item) => (
                  <div key={item.label} className={`rounded-md p-2.5 text-center transition-colors ${isDark ? "bg-white/[0.02] border border-white/[0.04]" : "bg-zinc-50 border border-zinc-100"}`}>
                    <item.icon className={`h-3.5 w-3.5 mx-auto mb-1 ${item.color}`} />
                    <p className={`text-sm font-bold ${isDark ? "text-white" : "text-zinc-900"}`}>{item.value}</p>
                    <p className={`text-[10px] truncate ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{item.label}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Super Admin Notices (shown below Registration Stats while active) */}
            {activeNotices.length > 0 && (
              <div className={`${card} overflow-hidden`}>
                <div className={`px-5 py-3.5 border-b flex items-center justify-between ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                  <div className="flex items-center gap-2">
                    <Megaphone className={`h-4 w-4 ${iconColor}`} />
                    <h3 className={`text-xs font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                      {isBn ? 'প্রশাসনিক নোটিশ' : 'Notice Board'}
                    </h3>
                  </div>
                  <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${isDark ? "bg-white/[0.06] text-zinc-400" : "bg-zinc-100 text-zinc-600"}`}>
                    {activeNotices.length}
                  </span>
                </div>
                <div className={`divide-y ${isDark ? 'divide-white/[0.04]' : 'divide-zinc-100'}`}>
                  {activeNotices.map((notice: Notice) => {
                    const tone =
                      notice.type === 'success'
                        ? { icon: CheckCircle, box: 'bg-emerald-500/10 text-emerald-500', border: 'border-l-emerald-500' }
                        : notice.type === 'warning'
                          ? { icon: AlertTriangle, box: 'bg-amber-500/10 text-amber-500', border: 'border-l-amber-500' }
                          : notice.type === 'error'
                            ? { icon: XCircle, box: 'bg-red-500/10 text-red-500', border: 'border-l-red-500' }
                            : { icon: Info, box: 'bg-blue-500/10 text-blue-500', border: 'border-l-blue-500' };
                    const ToneIcon = tone.icon;
                    return (
                      <div key={notice.id} className={`px-5 py-3.5 border-l-[3px] ${tone.border}`}>
                        <div className="flex items-start gap-3">
                          <div className={`h-7 w-7 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${tone.box}`}>
                            <ToneIcon className="h-3.5 w-3.5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                              {notice.title}
                            </p>
                            <p className={`text-xs mt-1 whitespace-pre-wrap leading-relaxed ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
                              {notice.message}
                            </p>
                            <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[10px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                              <span>
                                {new Date(notice.createdAt).toLocaleString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </span>
                              {notice.expiresAt && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {isBn ? 'মেয়াদ:' : 'Valid until'}{' '}
                                  {new Date(notice.expiresAt).toLocaleString('en-US', {
                                    month: 'short',
                                    day: 'numeric',
                                    hour: 'numeric',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right: Class-wise Students & Gender Distribution Table */}
          <div className="col-span-12 lg:col-span-7">
            <div className={`${card} h-full flex flex-col overflow-hidden`}>
              {/* Card Header */}
              <div className={`px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3 ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
                <div className="flex items-center gap-2.5">
                  <div className={`h-8 w-8 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                    <GraduationCap className={`h-4 w-4 ${iconColor}`} />
                  </div>
                  <div>
                    <h3 className={`text-sm font-semibold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
                      {isBn ? 'শ্রেণীভিত্তিক শিক্ষার্থী ও লিঙ্গ বণ্টন' : 'Class-wise Students & Gender'}
                    </h3>
                    <p className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>
                      {isBn ? 'প্রতিষ্ঠানভুক্ত শিক্ষার্থীদের শ্রেণী ও লিঙ্গ বণ্টন' : 'Enrolled students and gender distribution by class'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${isDark ? "bg-white/[0.06] text-zinc-300" : "bg-zinc-100 text-zinc-700"}`}>
                    {classStats.length} {isBn ? 'টি শ্রেণি' : 'Classes'}
                  </span>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-brand-accent text-brand-accent-fg">
                    {students.length} {isBn ? 'শিক্ষার্থী' : 'Students'}
                  </span>
                </div>
              </div>

              {classStats.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 flex-1">
                  <div className={`h-12 w-12 rounded-md flex items-center justify-center mb-3 ${isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'}`}>
                    <GraduationCap className={`h-6 w-6 ${iconColor}`} />
                  </div>
                  <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'কোনো শিক্ষার্থী পাওয়া যায়নি' : 'No students found'}
                  </p>
                  <p className="text-xs mt-1 text-zinc-500 text-center max-w-xs">
                    {isBn ? 'এই প্রতিষ্ঠানে শিক্ষার্থী যুক্ত হলে শ্রেণি ও লিঙ্গভিত্তিক পরিসংখ্যান দেখা যাবে।' : 'Class and gender breakdown will appear once students are enrolled.'}
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto flex-1 max-h-[440px] overflow-y-auto">
                  <Table className="w-full text-left">
                    <TableHeader className={`sticky top-0 z-10 ${isDark ? "bg-[#141416]/95 backdrop-blur-sm" : "bg-zinc-50/95 backdrop-blur-sm"}`}>
                      <TableRow className={isDark ? "border-white/[0.06] hover:bg-transparent" : "border-zinc-200 hover:bg-transparent"}>
                        <TableHead className="py-3 px-4 font-semibold text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          {isBn ? 'শ্রেণি' : 'Class'}
                        </TableHead>
                        <TableHead className="py-3 px-3 font-semibold text-[11px] uppercase tracking-wider text-center text-zinc-500 dark:text-zinc-400">
                          {isBn ? 'ছাত্র (M)' : 'Male'}
                        </TableHead>
                        <TableHead className="py-3 px-3 font-semibold text-[11px] uppercase tracking-wider text-center text-zinc-500 dark:text-zinc-400">
                          {isBn ? 'ছাত্রী (F)' : 'Female'}
                        </TableHead>
                        {classTotals.other > 0 && (
                          <TableHead className="py-3 px-3 font-semibold text-[11px] uppercase tracking-wider text-center text-zinc-500 dark:text-zinc-400">
                            {isBn ? 'অন্যান্য' : 'Other'}
                          </TableHead>
                        )}
                        <TableHead className="py-3 px-3 font-semibold text-[11px] uppercase tracking-wider text-center text-zinc-500 dark:text-zinc-400">
                          {isBn ? 'মোট' : 'Total'}
                        </TableHead>
                        <TableHead className="py-3 px-4 font-semibold text-[11px] uppercase tracking-wider text-right text-zinc-500 dark:text-zinc-400">
                          {isBn ? 'বণ্টন (অনুপাত)' : 'Ratio (M/F)'}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {classStats.map((c, idx) => {
                        const malePct = c.total > 0 ? Math.round((c.male / c.total) * 100) : 0;
                        const femalePct = c.total > 0 ? 100 - malePct : 0;
                        const isSelected = selectedClass === c.className;
                        return (
                          <TableRow
                            key={c.className}
                            onClick={() => setSelectedClass(prev => prev === c.className ? null : c.className)}
                            className={cn(
                              "cursor-pointer transition-colors duration-150 border-b",
                              isDark ? "border-white/[0.04]" : "border-zinc-100",
                              isSelected
                                ? "bg-brand-accent-soft border-l-[3px] border-l-[color:var(--brand-accent)]"
                                : isDark ? "hover:bg-white/[0.02] even:bg-white/[0.01]" : "hover:bg-zinc-50/80 even:bg-zinc-50/30"
                            )}
                          >
                            <TableCell className="py-3 px-4 font-medium text-zinc-800 dark:text-zinc-200">
                              <div className="inline-flex items-center gap-2.5">
                                <span className={cn(
                                  "h-6 w-6 rounded flex items-center justify-center text-xs font-bold shrink-0 transition-colors",
                                  isSelected
                                    ? "bg-brand-accent text-brand-accent-fg"
                                    : "bg-brand-accent-soft text-brand-accent"
                                )}>
                                  {idx + 1}
                                </span>
                                <span className="font-semibold text-xs text-zinc-900 dark:text-zinc-100">
                                  {c.className}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="py-3 px-3 text-center">
                              <span className={cn(
                                "inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded text-xs font-semibold tabular-nums",
                                c.male > 0 ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400 dark:text-zinc-600"
                              )}>
                                {c.male}
                              </span>
                            </TableCell>
                            <TableCell className="py-3 px-3 text-center">
                              <span className={cn(
                                "inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded text-xs font-semibold tabular-nums",
                                c.female > 0 ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400 dark:text-zinc-600"
                              )}>
                                {c.female}
                              </span>
                            </TableCell>
                            {classTotals.other > 0 && (
                              <TableCell className="py-3 px-3 text-center text-zinc-500 text-xs tabular-nums">
                                {c.other}
                              </TableCell>
                            )}
                            <TableCell className="py-3 px-3 text-center">
                              <span className="inline-flex items-center justify-center min-w-[32px] px-2.5 py-0.5 rounded-full text-xs font-bold bg-brand-accent text-brand-accent-fg shadow-xs">
                                {c.total}
                              </span>
                            </TableCell>
                            <TableCell className="py-3 px-4 text-right">
                              {c.total > 0 ? (
                                <div className="inline-flex items-center justify-end gap-2">
                                  <div
                                    className="w-16 h-1.5 bg-zinc-200 dark:bg-white/[0.08] rounded-full overflow-hidden flex"
                                    title={`Male: ${c.male} (${malePct}%), Female: ${c.female} (${femalePct}%)`}
                                  >
                                    <div style={{ width: `${malePct}%` }} className="bg-brand-accent h-full transition-all duration-300" />
                                    <div style={{ width: `${femalePct}%` }} className="bg-brand-accent/30 h-full transition-all duration-300" />
                                  </div>
                                  <span className="text-[10px] text-zinc-500 dark:text-zinc-400 font-mono w-16 text-right tabular-nums">
                                    {malePct}% / {femalePct}%
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[10px] text-zinc-400">—</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                    <tfoot className={cn(
                      "sticky bottom-0 z-10 border-t-2 font-semibold",
                      isDark
                        ? "bg-[#141416]/95 backdrop-blur-sm border-white/[0.08] shadow-[0_-2px_8px_rgba(0,0,0,0.3)]"
                        : "bg-zinc-50/95 backdrop-blur-sm border-zinc-200 shadow-[0_-2px_6px_rgba(0,0,0,0.03)]"
                    )}>
                      <tr>
                        <td className="py-3 px-4 text-zinc-900 dark:text-white font-bold text-xs">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-brand-accent" />
                            {isBn ? 'সর্বমোট' : 'Total'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center font-bold text-xs text-zinc-900 dark:text-white tabular-nums">
                          {classTotals.male}
                        </td>
                        <td className="py-3 px-3 text-center font-bold text-xs text-zinc-900 dark:text-white tabular-nums">
                          {classTotals.female}
                        </td>
                        {classTotals.other > 0 && (
                          <td className="py-3 px-3 text-center text-zinc-500 font-bold text-xs tabular-nums">
                            {classTotals.other}
                          </td>
                        )}
                        <td className="py-3 px-3 text-center">
                          <span className="inline-block px-3 py-0.5 rounded-full bg-brand-accent text-brand-accent-fg font-extrabold text-xs shadow-xs">
                            {classTotals.total}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right text-[11px] font-medium">
                          {classTotals.total > 0 ? (
                            <div className="inline-flex items-center justify-end gap-1.5 text-[10px] text-zinc-600 dark:text-zinc-300">
                              <span className="font-bold">
                                {Math.round((classTotals.male / classTotals.total) * 100)}% {isBn ? 'ছাত্র' : 'M'}
                              </span>
                              <span className="text-zinc-300 dark:text-zinc-600">·</span>
                              <span className="font-bold">
                                {Math.round((classTotals.female / classTotals.total) * 100)}% {isBn ? 'ছাত্রী' : 'F'}
                              </span>
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                    </tfoot>
                  </Table>
                </div>
              )}
            </div>
          </div>
        </div>
        </FadeIn>

        {/* Recent Students */}
        <FadeIn delay={seq.table} duration={0.45} y={12}>
        <div className={`${card} mt-6`}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
                <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                  {isBn ? 'সাম্প্রতিক শিক্ষার্থী' : 'Recent Students'}
                </h3>
              </div>
              <Link href={`/i/${slug}/students`} className={`text-[11px] font-medium transition-colors ${isDark ? 'text-zinc-500 hover:text-zinc-300' : 'text-zinc-400 hover:text-zinc-600'}`}>
                {isBn ? 'সব দেখুন' : 'View all'} <ArrowRight className="h-3 w-3 inline ml-0.5" />
              </Link>
            </div>
          </div>
          {students.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? 'bg-white/[0.08]' : 'bg-zinc-100'}`}>
                <Users className={`h-7 w-7 ${iconColor}`} />
              </div>
              <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'কোনো শিক্ষার্থী নেই' : 'No students yet'}</p>
            </div>
          ) : (
            <Table className="min-w-[950px] whitespace-nowrap">
              <TableHeader>
                <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                  <TableHead className="w-10">
                    <TableCheckbox checked={selection.allSelected} indeterminate={selection.someSelected} onChange={selection.toggleAll} />
                  </TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'নাম' : 'Name'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'রেজিস্ট্রেশন নম্বর' : 'Registration Number'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden md:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'পিতার নাম' : 'Father'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden lg:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'মাতার নাম' : 'Mother'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'ফোন' : 'Phone'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider hidden md:table-cell ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'শ্রেণী' : 'Class'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'স্থিতি' : 'Status'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {students.slice(0, 5).map((s, i) => (
                  <TableRow
                    key={s.id}
                    className={cn(
                      isDark ? 'border-white/[0.04]' : 'border-zinc-100',
                      selection.isSelected(s.id)
                        ? 'bg-brand-accent-soft border-l-[3px] border-l-[color:var(--brand-accent)]'
                        : isDark ? 'hover:bg-white/[0.02]' : 'hover:bg-zinc-50/50',
                      'anim-enter'
                    )}
                    style={{ '--anim-delay': `${seq.tableRows + i * 0.04}s`, '--anim-dur': '0.4s', '--anim-y': '6px' } as React.CSSProperties}
                  >
                    <TableCell className="w-10">
                      <TableCheckbox checked={selection.isSelected(s.id)} onChange={() => selection.toggle(s.id)} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        {s.photo ? (
                          <Image src={s.photo} alt="" width={32} height={32} unoptimized className="rounded-md object-cover shrink-0 h-8 w-8" />
                        ) : (
                          <div className={`h-8 w-8 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                            {s.firstName.charAt(0)}
                          </div>
                        )}
                        <span className={`text-sm font-medium ${isDark ? "text-zinc-100" : "text-zinc-800"}`}>{s.firstName} {s.lastName}</span>
                      </div>
                    </TableCell>
                    <TableCell className={`text-[11px] font-mono ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>{getRegNumber(s.id)}</TableCell>
                    <TableCell className={`text-[11px] hidden md:table-cell ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{s.fatherName || '-'}</TableCell>
                    <TableCell className={`text-[11px] hidden lg:table-cell ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{s.motherName || '-'}</TableCell>
                    <TableCell className={`text-[11px] font-mono ${isDark ? "text-zinc-400" : "text-zinc-600"}`}>{s.phone || '-'}</TableCell>
                    <TableCell className={`text-[11px] hidden md:table-cell ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>{s.class}</TableCell>
                    <TableCell><Badge status={getRegStatus(s.id) || s.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        </FadeIn>

        {selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? 'bg-[#1a1a1c] border border-white/[0.1]' : 'bg-white border border-zinc-200'}`}>
              <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                {selection.selectedCount} {isBn ? 'টি নির্বাচিত' : 'selected'}
              </span>
              <button onClick={() => setShowPdfModal(true)} className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors">
                <FileDown className="h-3.5 w-3.5" /> {isBn ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}
              </button>
            </div>
          </div>
        )}

        <PdfExportModal
          open={showPdfModal}
          onClose={() => setShowPdfModal(false)}
          title={isBn ? 'শিক্ষার্থী তালিকা' : 'Student List'}
          columns={pdfColumns}
          data={pdfData}
          imageKey="photo"
          imageHeader={isBn ? 'ছবি' : 'Photo'}
        />
      </div>
    </div>
  );
}

function DashboardSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-zinc-200 border border-zinc-300 shadow-sm";
  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="mb-8">
          <div className={`h-8 w-48 rounded-md ${isDark ? 'bg-white/[0.06]' : 'bg-zinc-300'}`} />
          <div className={`h-4 w-64 rounded mt-2 ${isDark ? 'bg-white/[0.04]' : 'bg-zinc-300/80'}`} />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
          {[1, 2, 3].map((i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-64`} />
      </div>
    </div>
  );
}
