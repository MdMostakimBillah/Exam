import { createClient } from "@/lib/supabase/client";

export type SearchItemCategory =
  | "page"
  | "action"
  | "student"
  | "institution"
  | "exam"
  | "registration"
  | "payment"
  | "result"
  | "certificate"
  | "notice"
  | "examCenter"
  | "classItem"
  | "support"
  | "user";

export interface GlobalSearchItem {
  id: string;
  category: SearchItemCategory;
  title: string;
  titleBn?: string;
  subtitle?: string;
  badge?: string;
  href?: string;
  queryText?: string;
  keywords?: string[];
  actionId?: "toggle-theme" | "toggle-lang" | "switch-session" | "logout";
  sessionId?: string;
}

export interface SearchContextParams {
  query: string;
  isSuperAdmin: boolean;
  slug: string;
  institutionId?: string | null;
  sessionId?: string | null;
  isBn: boolean;
}

/** Escape characters that have special meaning inside PostgREST `.or()` filters. */
function sanitizeFilterTerm(raw: string): string {
  return raw
    .trim()
    .replace(/[,()*]/g, " ")
    .replace(/[%_\\]/g, "\\$&")
    .replace(/\s+/g, " ")
    .trim();
}

export function getNavSearchItems(params: {
  isSuperAdmin: boolean;
  slug: string;
  isBn: boolean;
}): GlobalSearchItem[] {
  const { isSuperAdmin, slug } = params;
  const items: GlobalSearchItem[] = [];

  if (isSuperAdmin) {
    items.push(
      {
        id: "nav-sa-dashboard",
        category: "page",
        title: "Super Admin Dashboard",
        titleBn: "সুপার অ্যাডমিন ড্যাশবোর্ড",
        subtitle: "/super-admin",
        href: "/super-admin",
        keywords: ["home", "overview", "stats", "analytics", "ড্যাশবোর্ড"],
      },
      {
        id: "nav-sa-institutions",
        category: "page",
        title: "Institutions",
        titleBn: "প্রতিষ্ঠানসমূহ",
        subtitle: "/super-admin/institutions",
        href: "/super-admin/institutions",
        keywords: ["madrasah", "school", "college", "approve", "প্রতিষ্ঠান"],
      },
      {
        id: "nav-sa-students",
        category: "page",
        title: "Students",
        titleBn: "শিক্ষার্থী",
        subtitle: "/super-admin/students",
        href: "/super-admin/students",
        keywords: ["student list", "roll", "class", "শিক্ষার্থী"],
      },
      {
        id: "nav-sa-classes",
        category: "page",
        title: "Classes",
        titleBn: "শ্রেণী",
        subtitle: "/super-admin/classes",
        href: "/super-admin/classes",
        keywords: ["grade", "curriculum", "শ্রেণী"],
      },
      {
        id: "nav-sa-exams",
        category: "page",
        title: "Exams",
        titleBn: "পরীক্ষা",
        subtitle: "/super-admin/exams",
        href: "/super-admin/exams",
        keywords: ["examination", "scholarship", "test", "পরীক্ষা"],
      },
      {
        id: "nav-sa-routine",
        category: "page",
        title: "Exam Routine",
        titleBn: "পরীক্ষার রুটিন",
        subtitle: "/super-admin/routine",
        href: "/super-admin/routine",
        keywords: ["timetable", "schedule", "subjects", "date", "রুটিন"],
      },
      {
        id: "nav-sa-registrations",
        category: "page",
        title: "Registrations",
        titleBn: "নিবন্ধন",
        subtitle: "/super-admin/registrations",
        href: "/super-admin/registrations",
        keywords: ["applications", "approve", "pending", "নিবন্ধন"],
      },
      {
        id: "nav-sa-bulk-registration",
        category: "page",
        title: "Bulk Student Registration",
        titleBn: "বাল্ক শিক্ষার্থী নিবন্ধন",
        subtitle: "/super-admin/bulk-registration",
        href: "/super-admin/bulk-registration",
        keywords: ["bulk", "csv", "excel", "import", "register", "বাল্ক নিবন্ধন"],
      },
      {
        id: "nav-sa-roll-numbers",
        category: "page",
        title: "Roll Numbers",
        titleBn: "রোল নম্বর",
        subtitle: "/super-admin/roll-numbers",
        href: "/super-admin/roll-numbers",
        keywords: ["generate roll", "exam roll", "রোল নম্বর"],
      },
      {
        id: "nav-sa-exam-centers",
        category: "page",
        title: "Exam Centers",
        titleBn: "পরীক্ষা কেন্দ্র",
        subtitle: "/super-admin/exam-centers",
        href: "/super-admin/exam-centers",
        keywords: ["center", "venue", "seat plan", "পরীক্ষা কেন্দ্র"],
      },
      {
        id: "nav-sa-admit-cards",
        category: "page",
        title: "Admit Cards",
        titleBn: "প্রবেশপত্র",
        subtitle: "/super-admin/admit-cards",
        href: "/super-admin/admit-cards",
        keywords: ["hall ticket", "print", "download", "প্রবেশপত্র"],
      },
      {
        id: "nav-sa-exam-papers",
        category: "page",
        title: "Exam Papers (OMR)",
        titleBn: "পরীক্ষার খাতা (OMR)",
        subtitle: "/super-admin/exam-papers",
        href: "/super-admin/exam-papers",
        keywords: ["omr", "exam paper", "answer sheet", "front page", "পরীক্ষার খাতা"],
      },
      {
        id: "nav-sa-marks",
        category: "page",
        title: "Marks & Setup",
        titleBn: "নম্বর ও সেটআপ",
        subtitle: "/super-admin/marks",
        href: "/super-admin/marks",
        keywords: ["marks entry", "tabulation", "grade", "নম্বর"],
      },
      {
        id: "nav-sa-results",
        category: "page",
        title: "Results & Marksheet",
        titleBn: "ফলাফল ও মার্কশিট",
        subtitle: "/super-admin/results",
        href: "/super-admin/results",
        keywords: ["publish", "merit", "scholarship", "marksheet", "ফলাফল"],
      },
      {
        id: "nav-sa-certificates",
        category: "page",
        title: "Certificates",
        titleBn: "সার্টিফিকেট",
        subtitle: "/super-admin/certificates",
        href: "/super-admin/certificates",
        keywords: ["award", "certificate", "verify", "সার্টিফিকেট"],
      },
      {
        id: "nav-sa-payments",
        category: "page",
        title: "Payments",
        titleBn: "পেমেন্ট",
        subtitle: "/super-admin/payments",
        href: "/super-admin/payments",
        keywords: ["fee", "transaction", "bkash", "verify payment", "পেমেন্ট"],
      },
      {
        id: "nav-sa-reports",
        category: "page",
        title: "Reports",
        titleBn: "রিপোর্ট",
        subtitle: "/super-admin/reports",
        href: "/super-admin/reports",
        keywords: ["export", "pdf", "excel", "analytics", "রিপোর্ট"],
      },
      {
        id: "nav-sa-notifications",
        category: "page",
        title: "Notices & Notifications",
        titleBn: "নোটিশ ও বিজ্ঞপ্তি",
        subtitle: "/super-admin/notifications",
        href: "/super-admin/notifications",
        keywords: ["notice", "announcement", "alert", "broadcast", "বিজ্ঞপ্তি", "নোটিশ"],
      },
      {
        id: "nav-sa-support",
        category: "page",
        title: "Help & Support Inbox",
        titleBn: "সাপোর্ট ইনবক্স",
        subtitle: "/super-admin/support",
        href: "/super-admin/support",
        keywords: ["tickets", "issues", "help", "সাপোর্ট"],
      },
      {
        id: "nav-sa-users",
        category: "page",
        title: "Users & Accounts",
        titleBn: "ব্যবহারকারী",
        subtitle: "/super-admin/users",
        href: "/super-admin/users",
        keywords: ["admins", "accounts", "roles", "ব্যবহারকারী"],
      },
      {
        id: "nav-sa-settings",
        category: "page",
        title: "System Settings",
        titleBn: "সিস্টেম সেটিংস",
        subtitle: "/super-admin/settings",
        href: "/super-admin/settings",
        keywords: ["branding", "session", "grading", "config", "সেটিংস"],
      }
    );
  }

  if (slug) {
    items.push(
      {
        id: "nav-inst-dashboard",
        category: "page",
        title: "Institution Dashboard",
        titleBn: "প্রতিষ্ঠান ড্যাশবোর্ড",
        subtitle: `/i/${slug}/dashboard`,
        href: `/i/${slug}/dashboard`,
        keywords: ["home", "overview", "notice board", "ড্যাশবোর্ড"],
      },
      {
        id: "nav-inst-registrations",
        category: "page",
        title: "Registrations",
        titleBn: "নিবন্ধন",
        subtitle: `/i/${slug}/registrations`,
        href: `/i/${slug}/registrations`,
        keywords: ["apply", "exam registration", "student", "নিবন্ধন"],
      },
      {
        id: "nav-inst-students",
        category: "page",
        title: "Students",
        titleBn: "শিক্ষার্থী",
        subtitle: `/i/${slug}/students`,
        href: `/i/${slug}/students`,
        keywords: ["student list", "roll", "class", "শিক্ষার্থী"],
      },
      {
        id: "nav-inst-admit-cards",
        category: "page",
        title: "Admit Cards",
        titleBn: "প্রবেশপত্র",
        subtitle: `/i/${slug}/admit-cards`,
        href: `/i/${slug}/admit-cards`,
        keywords: ["hall ticket", "download", "print", "প্রবেশপত্র"],
      },
      {
        id: "nav-inst-marks",
        category: "page",
        title: "Marks Entry",
        titleBn: "নম্বর এন্ট্রি",
        subtitle: `/i/${slug}/marks`,
        href: `/i/${slug}/marks`,
        keywords: ["score", "marks", "নম্বর"],
      },
      {
        id: "nav-inst-results",
        category: "page",
        title: "Results",
        titleBn: "ফলাফল",
        subtitle: `/i/${slug}/results`,
        href: `/i/${slug}/results`,
        keywords: ["marksheet", "grade", "scholarship", "ফলাফল"],
      },
      {
        id: "nav-inst-certificates",
        category: "page",
        title: "Certificates",
        titleBn: "সার্টিফিকেট",
        subtitle: `/i/${slug}/certificates`,
        href: `/i/${slug}/certificates`,
        keywords: ["certificate", "download", "সার্টিফিকেট"],
      },
      {
        id: "nav-inst-payments",
        category: "page",
        title: "Payments",
        titleBn: "পেমেন্ট",
        subtitle: `/i/${slug}/payments`,
        href: `/i/${slug}/payments`,
        keywords: ["fee", "transaction", "bkash", "পেমেন্ট"],
      },
      {
        id: "nav-inst-reports",
        category: "page",
        title: "Reports",
        titleBn: "রিপোর্ট",
        subtitle: `/i/${slug}/reports`,
        href: `/i/${slug}/reports`,
        keywords: ["export", "pdf", "excel", "রিপোর্ট"],
      },
      {
        id: "nav-inst-help",
        category: "page",
        title: "Help & Support",
        titleBn: "সাহায্য ও সাপোর্ট",
        subtitle: `/i/${slug}/help`,
        href: `/i/${slug}/help`,
        keywords: ["support", "report problem", "hotline", "সাহায্য"],
      },
      {
        id: "nav-inst-settings",
        category: "page",
        title: "Institution Settings",
        titleBn: "প্রতিষ্ঠান সেটিংস",
        subtitle: `/i/${slug}/settings`,
        href: `/i/${slug}/settings`,
        keywords: ["profile", "logo", "signature", "password", "সেটিংস"],
      }
    );
  }

  // Public utility pages accessible from anywhere
  items.push(
    {
      id: "nav-pub-result",
      category: "page",
      title: "Public Result Lookup",
      titleBn: "পাবলিক ফলাফল যাচাই",
      subtitle: "/result",
      href: "/result",
      keywords: ["public result", "check result", "ফলাফল"],
    },
    {
      id: "nav-pub-marksheet",
      category: "page",
      title: "Public Marksheet Lookup",
      titleBn: "পাবলিক মার্কশিট",
      subtitle: "/marksheet",
      href: "/marksheet",
      keywords: ["public marksheet", "transcript", "মার্কশিট"],
    },
    {
      id: "nav-pub-verify",
      category: "page",
      title: "Verify Certificate",
      titleBn: "সার্টিফিকেট যাচাই",
      subtitle: "/verify-certificate",
      href: "/verify-certificate",
      keywords: ["certificate verification", "authentic", "যাচাই"],
    },
    {
      id: "nav-pub-status",
      category: "page",
      title: "Track Application Status",
      titleBn: "আবেদনের অবস্থা দেখুন",
      subtitle: "/status",
      href: "/status",
      keywords: ["track", "application status", "অবস্থা"],
    }
  );

  return items;
}

/**
 * Live parallel search across all Supabase tables relevant to the signed-in user.
 * Uses `Promise.allSettled` so a single table error/RLS rule never blocks other results.
 */
export async function searchWebsiteRecords(params: SearchContextParams): Promise<GlobalSearchItem[]> {
  const safe = sanitizeFilterTerm(params.query);
  if (safe.length < 2) return [];

  const supabase = createClient();
  const { isSuperAdmin, slug, institutionId, sessionId, isBn } = params;
  const scopedToInst = !!slug && !!institutionId;
  const baseRoute = scopedToInst ? `/i/${slug}` : "/super-admin";
  const pattern = `%${safe}%`;

  const tasks: Promise<GlobalSearchItem[]>[] = [];

  // 1) Students
  tasks.push(
    (async () => {
      let q = supabase
        .from("students")
        .select("id,first_name,last_name,first_name_bn,last_name_bn,student_id,class,roll,exam_roll,phone,status")
        .or(
          `first_name.ilike.${pattern},last_name.ilike.${pattern},first_name_bn.ilike.${pattern},last_name_bn.ilike.${pattern},student_id.ilike.${pattern},roll.ilike.${pattern},exam_roll.ilike.${pattern},phone.ilike.${pattern}`
        )
        .limit(5);
      if (sessionId) q = q.eq("session_id", sessionId);
      if (scopedToInst && institutionId) q = q.eq("institution_id", institutionId);
      else if (!isSuperAdmin && institutionId) q = q.eq("institution_id", institutionId);

      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((s: any) => {
        const enName = `${s.first_name || ""} ${s.last_name || ""}`.trim();
        const bnName = `${s.first_name_bn || ""} ${s.last_name_bn || ""}`.trim();
        const display = isBn && bnName ? `${bnName} (${enName})` : enName || bnName || s.student_id;
        return {
          id: `student-${s.id}`,
          category: "student" as const,
          title: display,
          subtitle: [s.student_id, s.class, s.exam_roll ? `Exam Roll: ${s.exam_roll}` : s.roll ? `Roll: ${s.roll}` : null]
            .filter(Boolean)
            .join(" · "),
          badge: s.status,
          href: `${baseRoute}/students`,
          queryText: s.student_id || enName,
        };
      });
    })()
  );

  // 2) Institutions (Super Admin only)
  if (isSuperAdmin) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from("institutions")
          .select("id,name,name_en,code,city,district,email,status")
          .or(
            `name.ilike.${pattern},name_en.ilike.${pattern},code.ilike.${pattern},email.ilike.${pattern},phone.ilike.${pattern},city.ilike.${pattern},district.ilike.${pattern}`
          )
          .limit(5);
        if (error || !data) return [];
        return data.map((i: any) => ({
          id: `inst-${i.id}`,
          category: "institution" as const,
          title: isBn ? i.name : i.name_en || i.name,
          subtitle: [i.code, i.city || i.district, i.email].filter(Boolean).join(" · "),
          badge: i.status,
          href: `/super-admin/institutions/${i.id}`,
        }));
      })()
    );
  }

  // 3) Exams
  tasks.push(
    (async () => {
      let q = supabase
        .from("exams")
        .select("id,name,code,academic_year,status")
        .or(`name.ilike.${pattern},code.ilike.${pattern},academic_year.ilike.${pattern}`)
        .limit(4);
      if (sessionId) q = q.eq("session_id", sessionId);
      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((e: any) => ({
        id: `exam-${e.id}`,
        category: "exam" as const,
        title: e.name,
        subtitle: [e.code, e.academic_year].filter(Boolean).join(" · "),
        badge: e.status,
        href: isSuperAdmin && !scopedToInst ? "/super-admin/exams" : `${baseRoute}/registrations`,
        queryText: isSuperAdmin && !scopedToInst ? e.name : undefined,
      }));
    })()
  );

  // 4) Registrations
  tasks.push(
    (async () => {
      let q = supabase
        .from("registrations")
        .select("id,application_id,registration_number,student_name,institution_name,exam_name,class_name,status")
        .or(
          `application_id.ilike.${pattern},registration_number.ilike.${pattern},student_name.ilike.${pattern},institution_name.ilike.${pattern},exam_name.ilike.${pattern}`
        )
        .limit(5);
      if (sessionId) q = q.eq("session_id", sessionId);
      if (scopedToInst && institutionId) q = q.eq("institution_id", institutionId);
      else if (!isSuperAdmin && institutionId) q = q.eq("institution_id", institutionId);

      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((r: any) => ({
        id: `reg-${r.id}`,
        category: "registration" as const,
        title: r.student_name || r.application_id,
        subtitle: [r.registration_number || r.application_id, r.class_name, r.exam_name].filter(Boolean).join(" · "),
        badge: r.status,
        href: `${baseRoute}/registrations`,
        queryText: r.registration_number || r.application_id || r.student_name,
      }));
    })()
  );

  // 5) Payments
  tasks.push(
    (async () => {
      let q = supabase
        .from("payments")
        .select("id,transaction_id,institution_name,student_name,exam_name,amount,status,receipt_number")
        .or(
          `transaction_id.ilike.${pattern},institution_name.ilike.${pattern},student_name.ilike.${pattern},receipt_number.ilike.${pattern},exam_name.ilike.${pattern}`
        )
        .limit(4);
      if (sessionId) q = q.eq("session_id", sessionId);
      if (scopedToInst && institutionId) q = q.eq("institution_id", institutionId);
      else if (!isSuperAdmin && institutionId) q = q.eq("institution_id", institutionId);

      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((p: any) => ({
        id: `pay-${p.id}`,
        category: "payment" as const,
        title: p.transaction_id,
        subtitle: [p.student_name || p.institution_name, p.amount != null ? `৳${p.amount}` : null, p.exam_name]
          .filter(Boolean)
          .join(" · "),
        badge: p.status,
        href: `${baseRoute}/payments`,
        queryText: p.transaction_id,
      }));
    })()
  );

  // 6) Results
  tasks.push(
    (async () => {
      let q = supabase
        .from("results")
        .select("id,student_name,institution_name,exam_name,class_name,roll,registration_number,grade,total_marks,status")
        .or(
          `student_name.ilike.${pattern},registration_number.ilike.${pattern},roll.ilike.${pattern},institution_name.ilike.${pattern},exam_name.ilike.${pattern}`
        )
        .limit(4);
      if (sessionId) q = q.eq("session_id", sessionId);
      if (scopedToInst && institutionId) q = q.eq("institution_id", institutionId);
      else if (!isSuperAdmin && institutionId) q = q.eq("institution_id", institutionId);

      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((r: any) => ({
        id: `res-${r.id}`,
        category: "result" as const,
        title: r.student_name,
        subtitle: [r.exam_name, r.class_name, r.roll ? `Roll: ${r.roll}` : null, r.grade ? `Grade: ${r.grade}` : null]
          .filter(Boolean)
          .join(" · "),
        badge: r.status,
        href: `${baseRoute}/results`,
        queryText: r.registration_number || r.roll || r.student_name,
      }));
    })()
  );

  // 7) Certificates
  tasks.push(
    (async () => {
      let q = supabase
        .from("certificates")
        .select("id,certificate_number,student_name,institution_name,exam_name,class_name,status")
        .or(
          `certificate_number.ilike.${pattern},student_name.ilike.${pattern},institution_name.ilike.${pattern},exam_name.ilike.${pattern}`
        )
        .limit(4);
      if (sessionId) q = q.eq("session_id", sessionId);
      if (scopedToInst && institutionId) q = q.eq("institution_id", institutionId);
      else if (!isSuperAdmin && institutionId) q = q.eq("institution_id", institutionId);

      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((c: any) => ({
        id: `cert-${c.id}`,
        category: "certificate" as const,
        title: c.certificate_number,
        subtitle: [c.student_name, c.exam_name, c.class_name].filter(Boolean).join(" · "),
        badge: c.status,
        href: `${baseRoute}/certificates`,
        queryText: c.certificate_number,
      }));
    })()
  );

  // 8) Notices
  tasks.push(
    (async () => {
      let q = supabase
        .from("notices")
        .select("id,title,message,type,expires_at")
        .or(`title.ilike.${pattern},message.ilike.${pattern}`)
        .limit(4);
      if (!isSuperAdmin) {
        q = q.or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
      }
      const { data, error } = await q;
      if (error || !data) return [];
      return data.map((n: any) => ({
        id: `notice-${n.id}`,
        category: "notice" as const,
        title: n.title,
        subtitle: String(n.message || "").slice(0, 90),
        badge: n.type,
        href: isSuperAdmin && !scopedToInst ? "/super-admin/notifications" : `${baseRoute}/dashboard`,
        queryText: isSuperAdmin && !scopedToInst ? n.title : undefined,
      }));
    })()
  );

  // 9) Super Admin only: Classes, Exam Centers, Support Reports, Users
  if (isSuperAdmin) {
    tasks.push(
      (async () => {
        const { data, error } = await supabase
          .from("classes")
          .select("id,name,code")
          .or(`name.ilike.${pattern},code.ilike.${pattern}`)
          .limit(4);
        if (error || !data) return [];
        return data.map((c: any) => ({
          id: `class-${c.id}`,
          category: "classItem" as const,
          title: c.name,
          subtitle: c.code ? `Code: ${c.code}` : undefined,
          href: "/super-admin/classes",
          queryText: c.name,
        }));
      })(),
      (async () => {
        let q = supabase
          .from("exam_centers")
          .select("id,name,address")
          .or(`name.ilike.${pattern},address.ilike.${pattern}`)
          .limit(4);
        if (sessionId) q = q.eq("session_id", sessionId);
        const { data, error } = await q;
        if (error || !data) return [];
        return data.map((ec: any) => ({
          id: `center-${ec.id}`,
          category: "examCenter" as const,
          title: ec.name,
          subtitle: ec.address,
          href: "/super-admin/exam-centers",
        }));
      })(),
      (async () => {
        const { data, error } = await supabase
          .from("support_reports")
          .select("id,subject,institution_name,reporter_name,status")
          .or(`subject.ilike.${pattern},institution_name.ilike.${pattern},reporter_name.ilike.${pattern}`)
          .limit(4);
        if (error || !data) return [];
        return data.map((sr: any) => ({
          id: `support-${sr.id}`,
          category: "support" as const,
          title: sr.subject,
          subtitle: [sr.institution_name, sr.reporter_name].filter(Boolean).join(" · "),
          badge: sr.status,
          href: "/super-admin/support",
          queryText: sr.subject,
        }));
      })(),
      (async () => {
        const { data, error } = await supabase
          .from("profiles")
          .select("id,name,email,username,role")
          .or(`name.ilike.${pattern},email.ilike.${pattern},username.ilike.${pattern}`)
          .limit(4);
        if (error || !data) return [];
        return data.map((u: any) => ({
          id: `user-${u.id}`,
          category: "user" as const,
          title: u.name || u.email,
          subtitle: [u.email, u.username].filter(Boolean).join(" · "),
          badge: String(u.role || "").toUpperCase(),
          href: "/super-admin/users",
          queryText: u.email || u.name,
        }));
      })()
    );
  }

  const settled = await Promise.allSettled(tasks);
  const results: GlobalSearchItem[] = [];
  for (const res of settled) {
    if (res.status === "fulfilled") {
      results.push(...res.value);
    }
  }
  return results;
}
