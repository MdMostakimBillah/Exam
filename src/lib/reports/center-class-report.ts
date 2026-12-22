import type { Class, ExamCenter, Institution } from "@/lib/types";
import type { RegistrationClassCountRow } from "@/lib/storage/registrations";
import type { CustomPdfColumn, PdfColumn } from "@/components/ui/pdf-export-modal";
import type { PdfSection } from "@/lib/utils/generate-pdf";

export const UNASSIGNED_CENTER_FILTER = "__UNASSIGNED__";

export interface InstitutionClassRow {
  institution: Institution;
  displayName: string;
  centerId: string | null;
  centerName: string;
  centerAddress: string;
  byClass: Record<string, number>;
  total: number;
}

export interface InstitutionClassMatrix {
  rows: InstitutionClassRow[];
  columnTotals: Record<string, number>;
  grandTotal: number;
}

/**
 * Returns sorted class names from active classes plus any extra class names
 * appearing in the filtered registration rows.
 */
export function getOrderedClassColumns(
  allClasses: Class[],
  regRows: RegistrationClassCountRow[],
): string[] {
  const names = new Set<string>();
  for (const c of allClasses) {
    if (c.isActive && c.name) names.add(c.name.trim());
  }
  for (const r of regRows) {
    if (r.className) names.add(r.className);
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/**
 * Aggregates registration counts into an institution × class matrix with
 * optional exam center, search, and non-empty filters.
 */
export function buildInstitutionClassMatrix(params: {
  institutions: Institution[];
  regRows: RegistrationClassCountRow[];
  classColumns: string[];
  examCenterMap: Map<string, ExamCenter>;
  getInstitutionName: (name: string, id?: string) => string;
  centerFilter?: string;
  search?: string;
  onlyWithApps?: boolean;
}): InstitutionClassMatrix {
  const {
    institutions,
    regRows,
    classColumns,
    examCenterMap,
    getInstitutionName,
    centerFilter = "",
    search = "",
    onlyWithApps = false,
  } = params;

  const countsByInst = new Map<string, Map<string, number>>();
  for (const r of regRows) {
    if (!r.institutionId) continue;
    let classMap = countsByInst.get(r.institutionId);
    if (!classMap) {
      classMap = new Map<string, number>();
      countsByInst.set(r.institutionId, classMap);
    }
    if (r.className) {
      classMap.set(r.className, (classMap.get(r.className) || 0) + 1);
    }
  }

  const q = search.toLowerCase().trim();
  const rows: InstitutionClassRow[] = institutions
    .map((inst) => {
      const displayName = getInstitutionName(inst.name, inst.id);
      const centerId = inst.examCenterId || null;
      const center = centerId ? examCenterMap.get(centerId) : undefined;
      const classMap = countsByInst.get(inst.id);
      const byClass: Record<string, number> = {};
      let total = 0;
      for (const cls of classColumns) {
        const val = classMap?.get(cls) || 0;
        byClass[cls] = val;
        total += val;
      }
      return {
        institution: inst,
        displayName,
        centerId,
        centerName: center?.name || "",
        centerAddress: center?.address || "",
        byClass,
        total,
      };
    })
    .filter((row) => {
      if (centerFilter === UNASSIGNED_CENTER_FILTER) {
        if (row.centerId) return false;
      } else if (centerFilter) {
        if (row.centerId !== centerFilter) return false;
      }
      if (onlyWithApps && row.total === 0) return false;
      if (!q) return true;
      return (
        row.displayName.toLowerCase().includes(q) ||
        (row.institution.name || "").toLowerCase().includes(q) ||
        (row.institution.nameEn || "").toLowerCase().includes(q) ||
        (row.institution.code || "").toLowerCase().includes(q) ||
        row.centerName.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.total - a.total || a.displayName.localeCompare(b.displayName));

  const columnTotals: Record<string, number> = {};
  let grandTotal = 0;
  for (const cls of classColumns) {
    columnTotals[cls] = 0;
  }
  for (const row of rows) {
    for (const cls of classColumns) {
      columnTotals[cls] += row.byClass[cls] || 0;
    }
    grandTotal += row.total;
  }

  return { rows, columnTotals, grandTotal };
}

export function buildMatrixPdfColumns(params: {
  classColumns: string[];
  isBn: boolean;
  includeCenterColumn?: boolean;
  centerColumnVisibleByDefault?: boolean;
  includeCodeColumn?: boolean;
}): PdfColumn[] {
  const {
    classColumns,
    isBn,
    includeCenterColumn = true,
    centerColumnVisibleByDefault = true,
    includeCodeColumn = true,
  } = params;

  const cols: PdfColumn[] = [
    { header: isBn ? "প্রতিষ্ঠান" : "Institution", key: "institution" },
  ];
  if (includeCodeColumn) {
    cols.push({ header: isBn ? "কোড" : "Code", key: "code", visible: false });
  }
  if (includeCenterColumn) {
    cols.push({
      header: isBn ? "পরীক্ষা কেন্দ্র" : "Exam Center",
      key: "center",
      visible: centerColumnVisibleByDefault,
    });
  }
  for (const c of classColumns) {
    cols.push({ header: c, key: `cls_${c}` });
  }
  cols.push({ header: isBn ? "মোট" : "Total", key: "total" });
  return cols;
}

export function buildMatrixPdfRows(params: {
  matrix: InstitutionClassMatrix;
  classColumns: string[];
  isBn: boolean;
  customColumns?: CustomPdfColumn[];
}): Record<string, string | number>[] {
  const { matrix, classColumns, isBn, customColumns = [] } = params;
  const rows = matrix.rows.map((row) => {
    const record: Record<string, string | number> = {
      institution: row.displayName,
      code: row.institution.code || "-",
      center: row.centerName || "-",
      total: row.total,
    };
    for (const cls of classColumns) {
      record[`cls_${cls}`] = row.byClass[cls] || 0;
    }
    for (const col of customColumns) {
      record[col.key] = col.defaultValue;
    }
    return record;
  });

  if (rows.length > 0) {
    const totalRecord: Record<string, string | number> = {
      institution: isBn ? "সর্বমোট" : "Grand Total",
      code: "",
      center: "",
      total: matrix.grandTotal,
    };
    for (const cls of classColumns) {
      totalRecord[`cls_${cls}`] = matrix.columnTotals[cls] || 0;
    }
    for (const col of customColumns) {
      totalRecord[col.key] = "";
    }
    rows.push(totalRecord);
  }
  return rows;
}

/**
 * Builds one PDF section per exam center (plus an optional unassigned section)
 * so the super admin can download a center-wise multi-page PDF across all or
 * selected centers.
 */
export function buildCenterWisePdfSections(params: {
  centers: ExamCenter[];
  matrix: InstitutionClassMatrix;
  classColumns: string[];
  isBn: boolean;
  baseSubtitleParts?: string[];
  customColumns?: CustomPdfColumn[];
  includeUnassigned?: boolean;
}): PdfSection[] {
  const {
    centers,
    matrix,
    classColumns,
    isBn,
    baseSubtitleParts = [],
    customColumns = [],
    includeUnassigned = true,
  } = params;

  const grouped = new Map<string, InstitutionClassRow[]>();
  for (const row of matrix.rows) {
    const bucketKey = row.centerId || UNASSIGNED_CENTER_FILTER;
    const list = grouped.get(bucketKey) || [];
    list.push(row);
    grouped.set(bucketKey, list);
  }

  const columns: PdfColumn[] = [
    { header: isBn ? "প্রতিষ্ঠান" : "Institution", key: "institution" },
    ...classColumns.map((c) => ({ header: c, key: `cls_${c}` })),
    { header: isBn ? "মোট" : "Total", key: "total" },
    ...customColumns.map((c) => ({ header: c.header, key: c.key })),
  ];

  const makeSection = (
    centerName: string,
    centerAddress: string,
    rows: InstitutionClassRow[],
  ): PdfSection => {
    const columnTotals: Record<string, number> = {};
    let grandTotal = 0;
    for (const cls of classColumns) columnTotals[cls] = 0;
    for (const r of rows) {
      for (const cls of classColumns) columnTotals[cls] += r.byClass[cls] || 0;
      grandTotal += r.total;
    }

    const data = buildMatrixPdfRows({
      matrix: { rows, columnTotals, grandTotal },
      classColumns,
      isBn,
      customColumns,
    });

    const centerLabel = centerAddress ? `${centerName} (${centerAddress})` : centerName;
    const subtitleParts = [
      ...baseSubtitleParts,
      isBn ? `কেন্দ্র: ${centerLabel}` : `Center: ${centerLabel}`,
      isBn ? `প্রতিষ্ঠান: ${rows.length}টি` : `Institutions: ${rows.length}`,
    ];

    return {
      title: isBn
        ? `${centerName} — প্রতিষ্ঠান ও শ্রেণীভিত্তিক শিক্ষার্থী`
        : `${centerName} — Institution Class-wise Students`,
      subtitle: subtitleParts.join("  |  "),
      columns,
      data,
      hasSummaryRow: rows.length > 0,
    };
  };

  const sections: PdfSection[] = [];
  for (const center of centers) {
    const rows = grouped.get(center.id);
    if (!rows || rows.length === 0) continue;
    sections.push(makeSection(center.name, center.address, rows));
  }

  if (includeUnassigned) {
    const unassigned = grouped.get(UNASSIGNED_CENTER_FILTER);
    if (unassigned && unassigned.length > 0) {
      sections.push(
        makeSection(
          isBn ? "কেন্দ্র নির্ধারিত নয়" : "Unassigned Center",
          "",
          unassigned,
        )
      );
    }
  }

  return sections;
}
