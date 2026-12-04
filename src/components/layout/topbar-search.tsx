"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Search, Command, X, ArrowRight, FileText, Building2, Users,
  ClipboardList, CreditCard, Award, GraduationCap, Megaphone,
  School, BookMarked, LifeBuoy, UserCog, Sun, Moon, Languages,
  Calendar, LogOut, Loader2, Compass, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils/helpers";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import type { AcademicSession } from "@/lib/types";
import { dispatchGlobalSearchQuery } from "@/hooks/use-url-search";
import {
  getNavSearchItems,
  searchWebsiteRecords,
  type GlobalSearchItem,
  type SearchItemCategory,
} from "@/lib/search/global-search";

interface TopbarSearchProps {
  isSuperAdmin: boolean;
  slug: string;
  institutionId?: string | null;
  currentSessionId?: string | null;
  sessions: AcademicSession[];
  onSwitchSession: (sessionId: string) => void | Promise<void>;
  onLogout: () => void | Promise<void>;
}

const CATEGORY_LABELS: Record<SearchItemCategory, { en: string; bn: string }> = {
  page: { en: "Pages", bn: "পৃষ্ঠাসমূহ" },
  action: { en: "Quick Actions", bn: "দ্রুত অ্যাকশন" },
  student: { en: "Students", bn: "শিক্ষার্থী" },
  institution: { en: "Institutions", bn: "প্রতিষ্ঠান" },
  exam: { en: "Exams", bn: "পরীক্ষা" },
  registration: { en: "Registrations", bn: "নিবন্ধন" },
  payment: { en: "Payments", bn: "পেমেন্ট" },
  result: { en: "Results", bn: "ফলাফল" },
  certificate: { en: "Certificates", bn: "সার্টিফিকেট" },
  notice: { en: "Notices", bn: "নোটিশ" },
  examCenter: { en: "Exam Centers", bn: "পরীক্ষা কেন্দ্র" },
  classItem: { en: "Classes", bn: "শ্রেণী" },
  support: { en: "Support Reports", bn: "সাপোর্ট রিপোর্ট" },
  user: { en: "Users", bn: "ব্যবহারকারী" },
};

const CATEGORY_ORDER: SearchItemCategory[] = [
  "student",
  "institution",
  "registration",
  "exam",
  "payment",
  "result",
  "certificate",
  "notice",
  "examCenter",
  "classItem",
  "support",
  "user",
  "page",
  "action",
];

function CategoryIcon({
  category,
  actionId,
  isDark,
}: {
  category: SearchItemCategory;
  actionId?: GlobalSearchItem["actionId"];
  isDark: boolean;
}) {
  const cls = "h-4 w-4 shrink-0";
  if (category === "action") {
    if (actionId === "toggle-theme") return isDark ? <Sun className={cls} /> : <Moon className={cls} />;
    if (actionId === "toggle-lang") return <Languages className={cls} />;
    if (actionId === "switch-session") return <Calendar className={cls} />;
    if (actionId === "logout") return <LogOut className={cls} />;
    return <Zap className={cls} />;
  }
  switch (category) {
    case "page": return <Compass className={cls} />;
    case "student": return <Users className={cls} />;
    case "institution": return <Building2 className={cls} />;
    case "exam": return <FileText className={cls} />;
    case "registration": return <ClipboardList className={cls} />;
    case "payment": return <CreditCard className={cls} />;
    case "result": return <Award className={cls} />;
    case "certificate": return <GraduationCap className={cls} />;
    case "notice": return <Megaphone className={cls} />;
    case "examCenter": return <School className={cls} />;
    case "classItem": return <BookMarked className={cls} />;
    case "support": return <LifeBuoy className={cls} />;
    case "user": return <UserCog className={cls} />;
    default: return <Search className={cls} />;
  }
}

export function TopbarSearch({
  isSuperAdmin,
  slug,
  institutionId,
  currentSessionId,
  sessions,
  onSwitchSession,
  onLogout,
}: TopbarSearchProps) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const { lang, setLang } = useLang();
  const isDark = theme === "dark";
  const isBn = lang === "bn";

  const [query, setQuery] = React.useState("");
  const [desktopOpen, setDesktopOpen] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const [dbResults, setDbResults] = React.useState<GlobalSearchItem[]>([]);
  const [searching, setSearching] = React.useState(false);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const desktopInputRef = React.useRef<HTMLInputElement>(null);
  const mobileInputRef = React.useRef<HTMLInputElement>(null);
  const itemRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const requestSeqRef = React.useRef(0);

  const isOpen = desktopOpen || mobileOpen;

  // Build static pages & quick actions
  const navItems = React.useMemo(
    () => getNavSearchItems({ isSuperAdmin, slug, isBn }),
    [isSuperAdmin, slug, isBn]
  );

  const actionItems = React.useMemo<GlobalSearchItem[]>(() => {
    const list: GlobalSearchItem[] = [
      {
        id: "act-theme",
        category: "action",
        actionId: "toggle-theme",
        title: isDark ? "Switch to Light Mode" : "Switch to Dark Mode",
        titleBn: isDark ? "লাইট মোড চালু করুন" : "ডার্ক মোড চালু করুন",
        subtitle: isDark ? "Appearance: Dark" : "Appearance: Light",
        keywords: ["theme", "dark", "light", "mode", "appearance", "থিম"],
      },
      {
        id: "act-lang",
        category: "action",
        actionId: "toggle-lang",
        title: isBn ? "Switch Language to English" : "Switch Language to বাংলা",
        titleBn: isBn ? "ইংরেজি ভাষা চালু করুন" : "বাংলা ভাষা চালু করুন",
        subtitle: isBn ? "Current: বাংলা" : "Current: English",
        keywords: ["language", "english", "bangla", "bengali", "bn", "en", "ভাষা"],
      },
    ];

    for (const s of sessions) {
      if (s.id === currentSessionId) continue;
      list.push({
        id: `act-session-${s.id}`,
        category: "action",
        actionId: "switch-session",
        sessionId: s.id,
        title: `Switch Session: ${s.name}`,
        titleBn: `সেশন পরিবর্তন: ${s.name}`,
        subtitle: s.isCurrent ? (isBn ? "বর্তমান সেশন" : "Current Session") : s.code,
        keywords: ["session", "year", "academic", s.name, s.code, "সেশন"],
      });
    }

    list.push({
      id: "act-logout",
      category: "action",
      actionId: "logout",
      title: "Sign Out",
      titleBn: "লগআউট",
      subtitle: isBn ? "অ্যাকাউন্ট থেকে বের হন" : "Sign out of your account",
      keywords: ["logout", "signout", "exit", "লগআউট"],
    });

    return list;
  }, [isDark, isBn, sessions, currentSessionId]);

  // Filter pages & actions client-side
  const localMatches = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show top pages & actions when input is focused with empty query
      return {
        pages: navItems.slice(0, 6),
        actions: actionItems.slice(0, 4),
      };
    }

    const matchesItem = (item: GlobalSearchItem) => {
      const hay = [
        item.title,
        item.titleBn || "",
        item.subtitle || "",
        ...(item.keywords || []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    };

    return {
      pages: navItems.filter(matchesItem).slice(0, 8),
      actions: actionItems.filter(matchesItem).slice(0, 5),
    };
  }, [query, navItems, actionItems]);

  // Debounced live DB search across all website entities
  React.useEffect(() => {
    if (!isOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      requestSeqRef.current += 1;
      setDbResults([]);
      setSearching(false);
      return;
    }

    const reqId = ++requestSeqRef.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchWebsiteRecords({
          query: trimmed,
          isSuperAdmin,
          slug,
          institutionId,
          sessionId: currentSessionId,
          isBn,
        });
        if (requestSeqRef.current === reqId) {
          setDbResults(res);
          setSearching(false);
        }
      } catch {
        if (requestSeqRef.current === reqId) {
          setDbResults([]);
          setSearching(false);
        }
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [query, isOpen, isSuperAdmin, slug, institutionId, currentSessionId, isBn]);

  // Group all matched items in consistent display order
  const { grouped, flatItems } = React.useMemo(() => {
    const byCategory = new Map<SearchItemCategory, GlobalSearchItem[]>();
    for (const item of dbResults) {
      const list = byCategory.get(item.category) || [];
      list.push(item);
      byCategory.set(item.category, list);
    }
    if (localMatches.pages.length > 0) {
      byCategory.set("page", localMatches.pages);
    }
    if (localMatches.actions.length > 0) {
      byCategory.set("action", localMatches.actions);
    }

    const orderedGroups: { category: SearchItemCategory; items: GlobalSearchItem[] }[] = [];
    const flat: GlobalSearchItem[] = [];
    for (const cat of CATEGORY_ORDER) {
      const items = byCategory.get(cat);
      if (items && items.length > 0) {
        orderedGroups.push({ category: cat, items });
        flat.push(...items);
      }
    }
    return { grouped: orderedGroups, flatItems: flat };
  }, [dbResults, localMatches]);

  // Reset active highlight when result list changes
  React.useEffect(() => {
    setActiveIndex(0);
  }, [flatItems.length, query]);

  // Scroll highlighted item into view during keyboard navigation
  React.useEffect(() => {
    const el = itemRefs.current[activeIndex];
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  // Global Cmd+K / Ctrl+K shortcut
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const isSmallScreen = window.innerWidth < 640;
        if (isSmallScreen) {
          setMobileOpen(true);
          setDesktopOpen(false);
          window.requestAnimationFrame(() => {
            mobileInputRef.current?.focus();
            mobileInputRef.current?.select();
          });
        } else {
          setDesktopOpen(true);
          setMobileOpen(false);
          window.requestAnimationFrame(() => {
            desktopInputRef.current?.focus();
            desktopInputRef.current?.select();
          });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Close desktop dropdown on outside click
  React.useEffect(() => {
    if (!desktopOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setDesktopOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [desktopOpen]);

  const closeAll = React.useCallback(() => {
    setDesktopOpen(false);
    setMobileOpen(false);
  }, []);

  const executeItem = React.useCallback(
    async (item: GlobalSearchItem) => {
      closeAll();
      if (item.actionId === "toggle-theme") {
        setTheme(isDark ? "light" : "dark");
        return;
      }
      if (item.actionId === "toggle-lang") {
        setLang(isBn ? "en" : "bn");
        return;
      }
      if (item.actionId === "switch-session" && item.sessionId) {
        await onSwitchSession(item.sessionId);
        return;
      }
      if (item.actionId === "logout") {
        await onLogout();
        return;
      }
      if (item.href) {
        const target = item.queryText
          ? `${item.href}?q=${encodeURIComponent(item.queryText)}`
          : item.href;
        if (item.queryText) {
          dispatchGlobalSearchQuery(item.queryText);
        }
        router.push(target);
      }
    },
    [closeAll, isDark, isBn, setTheme, setLang, onSwitchSession, onLogout, router]
  );

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeAll();
      desktopInputRef.current?.blur();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
      return;
    }
    if (e.key === "Enter") {
      const target = flatItems[activeIndex] || flatItems[0];
      if (target) {
        e.preventDefault();
        void executeItem(target);
      }
    }
  };

  const renderResultsBody = () => {
    const trimmed = query.trim();
    if (flatItems.length === 0 && !searching) {
      return (
        <div className="px-4 py-10 text-center">
          <Search className={cn("h-6 w-6 mx-auto mb-2", isDark ? "text-zinc-600" : "text-zinc-400")} />
          <p className={cn("text-sm font-medium", isDark ? "text-zinc-300" : "text-zinc-700")}>
            {isBn ? "কোনো ফলাফল পাওয়া যায়নি" : "No results found"}
          </p>
          <p className={cn("text-xs mt-1", isDark ? "text-zinc-500" : "text-zinc-400")}>
            {trimmed.length === 1
              ? (isBn ? "ডাটাবেসে খুঁজতে অন্তত ২টি অক্ষর লিখুন" : "Type at least 2 characters to search records")
              : (isBn ? "অন্য নাম, রোল, কোড বা পৃষ্ঠার নাম দিয়ে খুঁজুন" : "Try searching a name, roll, code, transaction ID, or page")}
          </p>
        </div>
      );
    }

    let runningIdx = 0;
    return (
      <div className="py-2">
        {grouped.map((group) => {
          const label = CATEGORY_LABELS[group.category];
          return (
            <div key={group.category} className="mb-1 last:mb-0">
              <div className="px-3.5 py-1.5 flex items-center justify-between">
                <span className={cn(
                  "text-[10px] font-semibold uppercase tracking-wider",
                  isDark ? "text-zinc-500" : "text-zinc-400"
                )}>
                  {isBn ? label.bn : label.en}
                </span>
                <span className={cn("text-[10px]", isDark ? "text-zinc-600" : "text-zinc-400")}>
                  {group.items.length}
                </span>
              </div>
              {group.items.map((item) => {
                const idx = runningIdx++;
                const active = idx === activeIndex;
                const displayTitle = isBn && item.titleBn ? item.titleBn : item.title;
                return (
                  <button
                    key={item.id}
                    ref={(el) => { itemRefs.current[idx] = el; }}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => void executeItem(item)}
                    className={cn(
                      "w-full text-left px-3.5 py-2 flex items-center gap-3 transition-colors",
                      active
                        ? isDark ? "bg-white/[0.08] text-white" : "bg-zinc-100 text-zinc-900"
                        : isDark ? "text-zinc-300 hover:bg-white/[0.04]" : "text-zinc-700 hover:bg-zinc-50"
                    )}
                  >
                    <div className={cn(
                      "h-8 w-8 rounded-md flex items-center justify-center shrink-0",
                      active
                        ? "bg-brand-accent text-brand-accent-fg"
                        : isDark ? "bg-white/[0.05] text-zinc-400" : "bg-zinc-100 text-zinc-500"
                    )}>
                      <CategoryIcon category={item.category} actionId={item.actionId} isDark={isDark} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{displayTitle}</p>
                      {item.subtitle && (
                        <p className={cn("text-[11px] truncate", isDark ? "text-zinc-500" : "text-zinc-500")}>
                          {item.subtitle}
                        </p>
                      )}
                    </div>
                    {item.badge && (
                      <span className={cn(
                        "text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0",
                        isDark ? "bg-white/[0.06] text-zinc-300" : "bg-zinc-200/70 text-zinc-700"
                      )}>
                        {item.badge}
                      </span>
                    )}
                    <ArrowRight className={cn(
                      "h-3.5 w-3.5 shrink-0 transition-opacity",
                      active ? "opacity-80" : "opacity-0"
                    )} />
                  </button>
                );
              })}
            </div>
          );
        })}

        {searching && (
          <div className={cn(
            "px-3.5 py-2 flex items-center gap-2 text-xs border-t",
            isDark ? "border-white/[0.05] text-zinc-400" : "border-zinc-100 text-zinc-500"
          )}>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            <span>{isBn ? "সমস্ত রেকর্ড খোঁজা হচ্ছে..." : "Searching all records..."}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div ref={containerRef} className="relative">
      {/* Desktop Topbar Search Input */}
      <div
        className={cn(
          "hidden sm:flex items-center gap-2.5 rounded-md border px-3 py-1.5 text-sm transition-all duration-200 w-56 md:w-72 lg:w-80",
          desktopOpen
            ? isDark
              ? "border-white/[0.16] bg-white/[0.04] text-white"
              : "border-zinc-400 bg-white text-zinc-900 shadow-sm"
            : isDark
              ? "border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:border-white/[0.12]"
              : "border-gray-200/80 bg-gray-50/80 text-gray-600 hover:border-gray-300"
        )}
      >
        <Search className={cn("h-4 w-4 shrink-0", isDark ? "text-zinc-500" : "text-zinc-400")} />
        <input
          ref={desktopInputRef}
          type="text"
          value={query}
          onFocus={() => setDesktopOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!desktopOpen) setDesktopOpen(true);
          }}
          onKeyDown={handleInputKeyDown}
          placeholder={isBn ? "যেকোনো কিছু খুঁজুন..." : "Search pages, students, exams..."}
          aria-label={isBn ? "সর্বত্র অনুসন্ধান" : "Global search"}
          className={cn(
            "flex-1 min-w-0 bg-transparent text-sm focus:outline-none",
            isDark ? "text-white placeholder:text-zinc-500" : "text-zinc-900 placeholder:text-zinc-400"
          )}
        />
        {searching && desktopOpen ? (
          <Loader2 className={cn("h-3.5 w-3.5 shrink-0 animate-spin", isDark ? "text-zinc-400" : "text-zinc-500")} />
        ) : query ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              desktopInputRef.current?.focus();
            }}
            aria-label={isBn ? "মুছুন" : "Clear search"}
            className={cn(
              "p-0.5 rounded transition-colors shrink-0",
              isDark ? "text-zinc-500 hover:text-white" : "text-zinc-400 hover:text-zinc-700"
            )}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className={cn(
            "hidden md:flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-mono shrink-0",
            isDark ? "border-white/[0.06] bg-white/[0.04] text-zinc-500" : "border-gray-200 bg-white text-gray-400"
          )}>
            <Command className="h-2.5 w-2.5" />K
          </kbd>
        )}
      </div>

      {/* Desktop Search Results Dropdown */}
      {desktopOpen && (
        <div
          className={cn(
            "hidden sm:block absolute left-0 top-full mt-2 w-[min(600px,calc(100vw-2rem))] rounded-lg border shadow-2xl overflow-hidden z-50",
            isDark ? "bg-[#111113] border-white/[0.08] shadow-black/60" : "bg-white border-zinc-200 shadow-zinc-300/40"
          )}
        >
          <div className="max-h-[70vh] overflow-y-auto">
            {renderResultsBody()}
          </div>
          <div className={cn(
            "px-3.5 py-2 border-t flex items-center justify-between text-[10px]",
            isDark ? "border-white/[0.05] text-zinc-500 bg-white/[0.01]" : "border-zinc-100 text-zinc-400 bg-zinc-50/70"
          )}>
            <span>
              {isBn ? "↑↓ নির্বাচন · Enter খুলুন · Esc বন্ধ" : "↑↓ Navigate · Enter Open · Esc Close"}
            </span>
            <span>
              {isBn ? "পুরো ওয়েবসাইটে অনুসন্ধান" : "Full-site search"}
            </span>
          </div>
        </div>
      )}

      {/* Mobile Search Trigger Icon */}
      <button
        type="button"
        onClick={() => {
          setMobileOpen(true);
          window.requestAnimationFrame(() => mobileInputRef.current?.focus());
        }}
        aria-label={isBn ? "অনুসন্ধান" : "Search"}
        className={cn(
          "sm:hidden shrink-0 p-2 rounded-md transition-colors",
          isDark ? "text-zinc-400 hover:text-white hover:bg-white/[0.06]" : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100"
        )}
      >
        <Search className="h-5 w-5" />
      </button>

      {/* Mobile Search Overlay */}
      {mobileOpen && (
        <div className="sm:hidden fixed inset-0 z-50 flex flex-col">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={closeAll} />
          <div className={cn(
            "relative z-10 m-3 rounded-lg border shadow-2xl overflow-hidden flex flex-col max-h-[85vh]",
            isDark ? "bg-[#111113] border-white/[0.08]" : "bg-white border-zinc-200"
          )}>
            <div className={cn(
              "flex items-center gap-2 px-3 py-2.5 border-b",
              isDark ? "border-white/[0.06]" : "border-zinc-200"
            )}>
              <Search className={cn("h-4 w-4 shrink-0", isDark ? "text-zinc-500" : "text-zinc-400")} />
              <input
                ref={mobileInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={isBn ? "যেকোনো কিছু খুঁজুন..." : "Search pages, students, exams..."}
                aria-label={isBn ? "সর্বত্র অনুসন্ধান" : "Global search"}
                className={cn(
                  "flex-1 min-w-0 bg-transparent text-sm focus:outline-none",
                  isDark ? "text-white placeholder:text-zinc-500" : "text-zinc-900 placeholder:text-zinc-400"
                )}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    mobileInputRef.current?.focus();
                  }}
                  aria-label={isBn ? "মুছুন" : "Clear"}
                  className={cn("p-1 rounded", isDark ? "text-zinc-400 hover:text-white" : "text-zinc-500 hover:text-zinc-900")}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={closeAll}
                className={cn(
                  "px-2 py-1 rounded text-xs font-medium",
                  isDark ? "bg-white/[0.06] text-zinc-300" : "bg-zinc-100 text-zinc-700"
                )}
              >
                {isBn ? "বন্ধ" : "Close"}
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              {renderResultsBody()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
