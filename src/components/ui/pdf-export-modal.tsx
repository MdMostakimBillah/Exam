"use client";
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { X, FileDown, Eye, LayoutTemplate, RotateCcw, Check, Loader2 } from "lucide-react";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { useBranding, BRANDING_DEFAULTS } from "@/lib/storage/branding";
import { accentPalette, isPdfCenteredKey } from "@/lib/utils/generate-pdf";

export interface PdfColumn {
  header: string;
  key: string;
  visible?: boolean;
}

interface PdfExportModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  columns: PdfColumn[];
  data: Record<string, string | number>[];
  companyName?: string;
  companySubtitle?: string;
  /** Logo image URL or data URL. Defaults to association brandLogo. */
  logo?: string;
  /** Fallback crest text (e.g. 'BMA'). Defaults to brandShort. */
  logoText?: string;
  /** Row-data key holding a photo — enables the "include photos" option. */
  imageKey?: string;
  /** Header label for the photo column in the exported PDF. */
  imageHeader?: string;
  /** Whether data (e.g. photos) is currently loading. Disables download until ready. */
  loading?: boolean;
  /** Treat the last row of `data` as a summary / Grand Total row. */
  hasSummaryRow?: boolean;
}

export function PdfExportModal({
  open,
  onClose,
  title: defaultTitle,
  subtitle,
  columns: allColumns,
  data,
  companyName,
  companySubtitle,
  logo,
  logoText,
  imageKey,
  imageHeader,
  loading = false,
  hasSummaryRow = false,
}: PdfExportModalProps) {
  const { theme } = useTheme();
  const { lang } = useLang();
  const isDark = theme === "dark";
  const isBn = lang === "bn";
  const { data: branding } = useBranding();
  const pal = accentPalette((branding?.accentColor || "").trim());

  // Document header follows the active language — English UI prints the
  // English institution/association name (name_en), Bangla UI prints the
  // Bangla name with the English one underneath. Explicit props win.
  const brand = useMemo(() => ({ ...BRANDING_DEFAULTS, ...(branding ?? {}) }), [branding]);
  const resolvedCompany = companyName || (isBn ? (brand.brandNameBn || brand.brandName) : (brand.brandName || brand.brandNameBn)) || "Bangladesh Madrasah Association";
  const resolvedSubtitle = companySubtitle !== undefined
    ? companySubtitle
    : (isBn ? (brand.brandName || "Bangladesh Madrasah Association") : (brand.brandNameBn || "বাংলাদেশ মাদ্রাসা এসোসিয়েশন"));
  const resolvedLogo = logo || brand.brandLogo || "";
  const resolvedLogoText = logoText || brand.brandShort || "BMA";

  const [title, setTitle] = useState(defaultTitle);
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("landscape");
  const [withPhotos, setWithPhotos] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(allColumns.filter((c) => c.visible !== false).map((c) => c.key))
  );

  useEffect(() => {
    setTitle(defaultTitle);
  }, [defaultTitle]);

  const allColumnSignature = useMemo(
    () => allColumns.map((c) => `${c.key}:${c.visible !== false ? "1" : "0"}`).join("|"),
    [allColumns]
  );
  const prevColumnKeysRef = useRef<Set<string>>(new Set(allColumns.map((c) => c.key)));

  useEffect(() => {
    const currentKeys = new Set(allColumns.map((c) => c.key));
    setSelectedKeys((prev) => {
      const next = new Set<string>();
      for (const k of prev) {
        if (currentKeys.has(k)) next.add(k);
      }
      for (const col of allColumns) {
        if (!prevColumnKeysRef.current.has(col.key) && col.visible !== false) {
          next.add(col.key);
        }
      }
      return next;
    });
    prevColumnKeysRef.current = currentKeys;
  }, [allColumnSignature, allColumns]);

  // Photo option is enabled whenever imageKey is provided for the dataset.
  const photosAvailable = useMemo(() => {
    return Boolean(imageKey);
  }, [imageKey]);

  const toggleKey = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedKeys(new Set(allColumns.map((c) => c.key)));
  }, [allColumns]);

  const clearAll = useCallback(() => {
    setSelectedKeys(new Set());
  }, []);

  const activeColumns = useMemo(
    () => allColumns.filter((c) => selectedKeys.has(c.key)),
    [allColumns, selectedKeys]
  );

  const handleDownload = useCallback(async () => {
    if (activeColumns.length === 0) return;
    const { generatePdf } = await import("@/lib/utils/generate-pdf");
    generatePdf({
      title,
      subtitle,
      columns: activeColumns.map((c) => ({ header: c.header, key: c.key })),
      data,
      orientation,
      companyName: resolvedCompany,
      companySubtitle: resolvedSubtitle,
      logo: resolvedLogo,
      logoText: resolvedLogoText,
      accent: pal.hex,
      watermark: branding?.brandWatermark || undefined,
      watermarkText: branding?.brandShort || undefined,
      imageKey: withPhotos && photosAvailable ? imageKey : undefined,
      imageHeader: imageHeader || (isBn ? 'ছবি' : 'Photo'),
      hasSummaryRow,
    });
    onClose();
  }, [title, subtitle, activeColumns, data, orientation, resolvedCompany, resolvedSubtitle, resolvedLogo, resolvedLogoText, onClose,
      pal.hex, withPhotos, photosAvailable, imageKey, imageHeader, isBn, hasSummaryRow,
      branding?.brandWatermark, branding?.brandShort]);

  if (!open) return null;

  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-white border border-zinc-200";
  const subtle = isDark ? "bg-white/[0.03]" : "bg-zinc-50";
  const border = isDark ? "border-white/[0.06]" : "border-zinc-200";
  const text = isDark ? "text-zinc-100" : "text-zinc-900";
  const textMuted = isDark ? "text-zinc-500" : "text-zinc-400";
  const inputBg = isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative z-50 w-full max-w-5xl max-h-[90vh] flex flex-col rounded-md shadow-2xl ${card}`}>
        {/* Header */}
        <div className={`flex items-center justify-between px-6 py-4 border-b ${border}`}>
          <div>
            <h2 className={`text-base font-semibold ${text}`}>
              {isBn ? 'পিডিএফ অপশন' : 'PDF Options'}
            </h2>
            <p className={`text-[11px] mt-0.5 ${textMuted}`}>
              {allColumns.length} {isBn ? 'কলাম' : 'columns'} · {data.length} {isBn ? 'টি রেকর্ড' : 'records'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleDownload}
              disabled={activeColumns.length === 0 || loading}
              className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> {isBn ? 'লোড হচ্ছে...' : 'Loading...'}
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" /> {isBn ? 'প্রিভিউ' : 'Preview'}
                </>
              )}
            </button>
            <button
              onClick={onClose}
              className={`rounded-md p-1.5 transition-all ${isDark ? "text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.05]" : "text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100"}`}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left: Options */}
          <div className={`w-80 shrink-0 p-5 border-r ${border} overflow-y-auto`}>
            {/* 1. Title */}
            <div className="mb-5">
              <label className={`text-[10px] font-semibold uppercase tracking-wider ${textMuted}`}>
                ① {isBn ? 'তালিকার শিরোনাম' : 'LIST TITLE'}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={`w-full mt-2 px-3 py-2 rounded-md text-xs border ${inputBg} ${text} focus:outline-none focus:ring-1 focus:ring-[color:var(--brand-accent)] focus:border-[color:var(--brand-accent)]`}
              />
            </div>

            {/* 2. Orientation */}
            <div className="mb-5">
              <label className={`text-[10px] font-semibold uppercase tracking-wider ${textMuted}`}>
                ② {isBn ? 'পৃষ্ঠার দিক' : 'PAGE ORIENTATION'}
              </label>
              <div className="flex gap-2 mt-2">
                {(["portrait", "landscape"] as const).map((o) => (
                  <button
                    key={o}
                    onClick={() => setOrientation(o)}
                    className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-md text-[11px] font-medium border transition-all ${
                      orientation === o
                        ? "border-brand-accent bg-brand-accent-soft text-brand-accent"
                        : `${border} ${textMuted} hover:border-brand-accent`
                    }`}
                  >
                    <LayoutTemplate className="h-3.5 w-3.5" />
                    {o === "portrait" ? (isBn ? 'পোর্ট্রেট' : 'Portrait') : (isBn ? 'ল্যান্ডস্কেপ' : 'Landscape')}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Select Columns */}
            <div className="mb-5">
              <div className="flex items-center justify-between mb-2">
                <label className={`text-[10px] font-semibold uppercase tracking-wider ${textMuted}`}>
                  ③ {isBn ? 'ডেটা কলাম নির্বাচন' : 'SELECT DATA COLUMNS'}
                </label>
                <span className={`text-[10px] ${textMuted}`}>
                  {selectedKeys.size}/{allColumns.length}
                </span>
              </div>
              <div className="flex gap-2 mb-3">
                <button onClick={selectAll} className={`px-3 py-1 rounded-md text-[10px] font-medium border ${border} ${textMuted} hover:border-brand-accent`}>
                  {isBn ? 'সব' : 'All'}
                </button>
                <button onClick={clearAll} className={`px-3 py-1 rounded-md text-[10px] font-medium border ${border} ${textMuted} hover:border-brand-accent`}>
                  {isBn ? 'পরিষ্কার' : 'Clear'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {allColumns.map((col) => {
                  const active = selectedKeys.has(col.key);
                  return (
                    <button
                      key={col.key}
                      onClick={() => toggleKey(col.key)}
                      className={`flex items-center gap-2 px-3 py-2 rounded-md text-[11px] font-medium border transition-all text-left ${
                        active
                          ? "border-brand-accent bg-brand-accent-soft text-brand-accent"
                          : `${border} ${textMuted}`
                      }`}
                    >
                      <div className={`h-3.5 w-3.5 rounded-sm border flex items-center justify-center shrink-0 ${
                        active ? "bg-brand-accent border-brand-accent" : "border-zinc-400"
                      }`}>
                        {active && <Check className="h-2.5 w-2.5 text-brand-accent-fg" />}
                      </div>
                      <span className="truncate">{col.header}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Photos */}
            {photosAvailable && (
              <div>
                <label className={`text-[10px] font-semibold uppercase tracking-wider ${textMuted} block mb-2`}>
                  ④ {isBn ? 'ছবি সহ ডাউনলোড' : 'INCLUDE PHOTOS'}
                </label>
                <button
                  onClick={() => setWithPhotos((v) => !v)}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-[11px] font-medium border transition-all text-left ${
                    withPhotos
                      ? "border-brand-accent bg-brand-accent-soft text-brand-accent"
                      : `${border} ${textMuted}`
                  }`}
                >
                  <div className={`h-3.5 w-3.5 rounded-sm border flex items-center justify-center shrink-0 ${
                    withPhotos ? "bg-brand-accent border-brand-accent" : "border-zinc-400"
                  }`}>
                    {withPhotos && <Check className="h-2.5 w-2.5 text-brand-accent-fg" />}
                  </div>
                  <span>{isBn ? 'শিক্ষার্থীর ছবি অন্তর্ভুক্ত করুন' : 'Include student photos'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right: Preview */}
          <div className={`flex-1 p-5 overflow-y-auto ${subtle}`}>
            <div className="flex items-center justify-between mb-3">
              <span className={`text-[10px] font-semibold uppercase tracking-wider ${textMuted}`}>
                {isBn ? 'প্রিভিউ' : 'PREVIEW'}
              </span>
              <span className={`text-[10px] ${textMuted}`}>
                A4 · {orientation}
              </span>
            </div>
            <div className={`rounded-md border ${border} bg-white p-4 shadow-sm`}>
              <PdfPreview
                title={title}
                subtitle={subtitle}
                columns={activeColumns}
                data={data}
                orientation={orientation}
                companyName={resolvedCompany}
                companySubtitle={resolvedSubtitle}
                logo={resolvedLogo}
                logoText={resolvedLogoText}
                pal={pal}
                imageKey={withPhotos && photosAvailable ? imageKey : undefined}
                imageHeader={imageHeader || (isBn ? 'ছবি' : 'Photo')}
                hasSummaryRow={hasSummaryRow}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={`flex items-center justify-between px-6 py-3 border-t ${border}`}>
          <button
            onClick={clearAll}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-md text-[11px] font-medium border ${border} ${textMuted} hover:border-brand-accent`}
          >
            <RotateCcw className="h-3 w-3" /> {isBn ? 'রিসেট' : 'Reset'}
          </button>
          <button
            onClick={handleDownload}
            disabled={activeColumns.length === 0 || loading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {isBn ? 'লোড হচ্ছে...' : 'Loading...'}
              </>
            ) : (
              <>
                <FileDown className="h-3.5 w-3.5" /> {isBn ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function PdfPreview({
  title,
  subtitle,
  columns,
  data,
  orientation,
  companyName,
  companySubtitle,
  logo,
  logoText,
  pal,
  imageKey,
  imageHeader,
  hasSummaryRow = false,
}: {
  title: string;
  subtitle?: string;
  columns: PdfColumn[];
  data: Record<string, string | number>[];
  orientation: "portrait" | "landscape";
  companyName?: string;
  companySubtitle?: string;
  logo?: string;
  logoText?: string;
  pal: ReturnType<typeof accentPalette>;
  imageKey?: string;
  imageHeader?: string;
  hasSummaryRow?: boolean;
}) {
  const company = companyName || "Bangladesh Madrasah Association";
  // Subtitle is optional — English documents print the single English line.
  const companySub = companySubtitle || "";
  const now = new Date();
  const dateStr = now.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric" });
  const totalRecords = hasSummaryRow ? Math.max(0, data.length - 1) : data.length;
  const previewRows = useMemo(() => {
    if (data.length <= 8) return data.map((row, idx) => ({ row, idx }));
    if (hasSummaryRow) {
      return [
        ...data.slice(0, 7).map((row, idx) => ({ row, idx })),
        { row: data[data.length - 1], idx: data.length - 1 },
      ];
    }
    return data.slice(0, 8).map((row, idx) => ({ row, idx }));
  }, [data, hasSummaryRow]);

  return (
    <div className="text-[8px] select-none">
      {/* Header — clean uncolored top bar with association logo and name */}
      <div className="bg-white border-b border-zinc-200 px-3 py-2.5 rounded-t-sm flex justify-between items-center text-zinc-900">
        <div className="flex items-center gap-2.5">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt=""
              className="h-7 w-7 object-contain rounded-sm shrink-0"
            />
          ) : (
            <div className="h-7 w-7 rounded-sm bg-zinc-100 border border-zinc-200 flex items-center justify-center text-[8px] font-bold text-zinc-700 shrink-0">
              {logoText || "BMA"}
            </div>
          )}
          <div>
            <div className="text-[10px] font-bold text-zinc-900 leading-tight">{company}</div>
            {companySub ? <div className="text-[7px] text-zinc-500 mt-0.5 leading-tight">{companySub}</div> : null}
          </div>
        </div>
        <div className="text-right text-[7px] text-zinc-500 leading-tight shrink-0">
          <div>Printed: {dateStr}</div>
          <div>Total: {totalRecords} records</div>
          <div>A4 · {orientation}</div>
        </div>
      </div>

      {/* Title */}
      <div className="text-center py-2 border-b-2" style={{ borderColor: pal.hex }}>
        <div className="text-[10px] font-bold text-gray-800">{title.toUpperCase()}</div>
        {subtitle ? <div className="text-[7px] text-gray-500 mt-0.5">{subtitle}</div> : null}
      </div>

      {/* Table */}
      <table className="w-full border-collapse mt-2 text-[7px]">
        <thead>
          <tr className="text-white" style={{ backgroundColor: pal.hex }}>
            <th className="px-2 py-1.5 text-center font-bold border" style={{ borderColor: pal.dark }}>#</th>
            {imageKey && (
              <th className="px-2 py-1.5 text-center font-bold border" style={{ borderColor: pal.dark }}>
                {(imageHeader || "Photo").toUpperCase()}
              </th>
            )}
            {columns.map((col) => (
              <th key={col.key} className="px-2 py-1.5 text-center font-bold border" style={{ borderColor: pal.dark }}>
                {col.header.toUpperCase()}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {previewRows.map(({ row, idx }) => {
            const isSummary = hasSummaryRow && idx === data.length - 1;
            return (
            <tr
              key={idx}
              className={isSummary ? "font-bold" : ""}
              style={{ backgroundColor: idx % 2 === 0 ? pal.tint : "#ffffff" }}
            >
              <td className="px-2 py-1.5 text-center align-middle border" style={{ borderColor: pal.light }}>
                {isSummary ? "" : idx + 1}
              </td>
              {imageKey && (
                <td className="px-1 py-1 text-center align-middle border" style={{ borderColor: pal.light }}>
                  {String(row[imageKey] ?? "") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={String(row[imageKey])}
                      alt=""
                      className="h-6 w-6 object-cover rounded-sm mx-auto"
                    />
                  ) : null}
                </td>
              )}
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-2 py-1.5 border text-gray-700 align-middle ${
                    isPdfCenteredKey(col.key) ? "text-center" : "text-left"
                  }`}
                  style={{ borderColor: pal.light }}
                >
                  {String(row[col.key] ?? "")}
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
      </table>

      {data.length > 8 && (
        <div className="text-center text-[7px] text-gray-400 mt-1">
          ... and {data.length - 8} more records
        </div>
      )}

      {/* Footer */}
      <div className="mt-4 pt-2 border-t border-gray-200 flex justify-between text-[7px] text-gray-400">
        <span>Powered by ScholarX</span>
        <span className="flex gap-8">
          <span>________________ Principal</span>
          <span>________________ Office Seal</span>
        </span>
      </div>
    </div>
  );
}
