"use client";
import { useState, useEffect, useMemo } from "react";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableHead } from "@/components/ui/table";
import { TableCheckbox } from "@/components/ui/table-checkbox";
import { useTableSelection } from "@/hooks/use-table-selection";
import { useUrlSearchSync } from "@/hooks/use-url-search";
import { PdfExportModal, type PdfColumn } from "@/components/ui/pdf-export-modal";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { useClasses, useCreateClass, useUpdateClass, useDeleteClass } from "@/lib/storage/classes";
import { useClassStudentCounts } from "@/lib/storage/students";
import { useCurrentSession } from "@/lib/storage/sessions";
import { Class } from "@/lib/types";
import { BookMarked, Plus, Search, Edit, Trash2, CheckCircle, XCircle, FileDown } from "lucide-react";
import { TableActionMenu, TableActionItem } from "@/components/ui/table-action-menu";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";

export default function ClassesPage() {
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);
  const [search, setSearch] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [editingClass, setEditingClass] = useState<Class | null>(null);
  const [formData, setFormData] = useState({ name: "", code: "", description: "" });
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  useEffect(() => { setMounted(true); }, []);
  useUrlSearchSync(setSearch);

  const { data: allClasses = [] } = useClasses();
  const { data: currentSession } = useCurrentSession();
  const { data: classStudentCounts, isSuccess: countsLoaded } = useClassStudentCounts(currentSession?.id);
  // Registered students for a class, keyed on students.class === class.name.
  // A dash while the counts query is still in flight, never a misleading 0.
  const studentCount = (cls: Class) =>
    countsLoaded ? (classStudentCounts?.[cls.name] ?? 0) : null;
  const createClassMutation = useCreateClass();
  const updateClassMutation = useUpdateClass();
  const deleteClassMutation = useDeleteClass();
  const activeClasses = useMemo(() => allClasses.filter(c => c.isActive).length, [allClasses]);
  const inactiveClasses = useMemo(() => allClasses.filter(c => !c.isActive).length, [allClasses]);
  const filtered = useMemo(() => allClasses.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    c.code.toLowerCase().includes(search.toLowerCase())
  ), [allClasses, search]);

  const selection = useTableSelection(filtered);

  const pdfColumns: PdfColumn[] = useMemo(() => [
    { header: isBn ? 'নাম' : 'Name', key: 'name' },
    { header: isBn ? 'কোড' : 'Code', key: 'code' },
    { header: isBn ? 'শিক্ষার্থী' : 'Students', key: 'students' },
    { header: isBn ? 'স্ট্যাটাস' : 'Status', key: 'status' },
  ], [isBn]);

  const pdfData = useMemo(() => filtered
    .filter((cls) => selection.isSelected(cls.id))
    .map((cls) => ({
      name: cls.name,
      code: cls.code,
      students: countsLoaded ? (classStudentCounts?.[cls.name] ?? 0) : 0,
      status: cls.isActive ? (isBn ? 'সক্রিয়' : 'Active') : (isBn ? 'নিষ্ক্রিয়' : 'Inactive'),
    })), [filtered, selection, isBn, classStudentCounts, countsLoaded]);

  if (!mounted) return <ClassesSkeleton isDark={isDark} />;

  const handleCreate = () => {
    setEditingClass(null);
    setFormData({ name: "", code: "", description: "" });
    setShowModal(true);
  };

  const handleEdit = (cls: Class) => {
    setEditingClass(cls);
    setFormData({ name: cls.name, code: cls.code, description: cls.description });
    setShowModal(true);
    setMenuOpenId(null);
  };

  const handleSave = async () => {
    if (!formData.name || !formData.code) {
      toast('error', isBn ? 'নাম এবং কোড আবশ্যক' : 'Name and code are required');
      return;
    }
    if (editingClass) {
      await updateClassMutation.mutateAsync({ id: editingClass.id, data: formData });
      toast('success', isBn ? 'শ্রেণী আপডেট হয়েছে' : 'Class updated');
    } else {
      await createClassMutation.mutateAsync({ ...formData, isActive: true });
      toast('success', isBn ? 'শ্রেণী তৈরি হয়েছে' : 'Class created');
    }
    setShowModal(false);
  };

  const handleToggleActive = async (cls: Class) => {
    await updateClassMutation.mutateAsync({ id: cls.id, data: { isActive: !cls.isActive } });
    toast('success', isBn ? (cls.isActive ? 'শ্রেণী নিষ্ক্রিয় হয়েছে' : 'শ্রেণী সক্রিয় হয়েছে') : (cls.isActive ? 'Class deactivated' : 'Class activated'));
    setMenuOpenId(null);
  };

  const handleDelete = async (cls: Class) => {
    if (confirm(isBn ? `"${cls.name}" মুছে ফেলতে চান?` : `Delete "${cls.name}"?`)) {
      await deleteClassMutation.mutateAsync(cls.id);
      toast('success', isBn ? 'শ্রেণী মুছে ফেলা হয়েছে' : 'Class deleted');
    }
    setMenuOpenId(null);
  };

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";
  const iconBg = "bg-brand-accent-soft";
  const iconColor = "text-brand-accent";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
            {isBn ? 'ক্লাস' : 'Classes'}
          </h1>
          <p className={`text-sm mt-1 ${isDark ? "text-zinc-500" : "text-zinc-500"}`}>
            {isBn ? 'পরীক্ষার জন্য ক্লাস বিভাগ পরিচালনা করুন' : 'Manage class categories for examinations'}
          </p>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {[
            { label: isBn ? 'মোট শ্রেণী' : 'Total Classes', value: allClasses.length },
            { label: isBn ? 'সক্রিয়' : 'Active', value: activeClasses },
            { label: isBn ? 'নিষ্ক্রিয়' : 'Inactive', value: inactiveClasses },
          ].map((s) => (
            <div key={s.label} className={`${card} px-4 py-3 flex items-center gap-3`}>
              <div className={`h-10 w-10 rounded-md flex items-center justify-center shrink-0 ${iconBg}`}>
                <BookMarked className={`h-5 w-5 ${iconColor}`} />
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
              <Search className={`absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
              <Input
                placeholder={isBn ? "নাম বা কোড দিয়ে অনুসন্ধান..." : "Search by name or code..."}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={`pl-10 ${isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"}`}
              />
            </div>
            <button onClick={handleCreate} className={`flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${"bg-brand-accent text-brand-accent-fg hover:opacity-90"}`}>
              <Plus className="h-3.5 w-3.5" /> {isBn ? 'নতুন শ্রেণী' : 'Add Class'}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className={`${card}`}>
          <div className={`px-5 py-4 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-100"}`}>
            <div className="flex items-center gap-2">
              <BookMarked className={`h-4 w-4 ${isDark ? "text-zinc-400" : "text-zinc-500"}`} />
              <h3 className={`text-sm font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                {isBn ? 'শ্রেণী তালিকা' : 'Classes'}
              </h3>
              <span className={`text-[11px] ${isDark ? "text-zinc-500" : "text-zinc-400"}`}>({filtered.length})</span>
            </div>
          </div>
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div className={`h-14 w-14 rounded-md flex items-center justify-center mb-4 ${isDark ? 'bg-white/[0.06]' : 'bg-zinc-100'}`}>
                <BookMarked className={`h-7 w-7 ${iconColor}`} />
              </div>
              <p className={`text-sm font-medium ${isDark ? "text-white" : "text-zinc-900"}`}>{isBn ? 'কোনো শ্রেণী পাওয়া যায়নি' : 'No classes found'}</p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className={isDark ? 'border-white/[0.04] hover:bg-transparent' : 'border-zinc-100 hover:bg-transparent'}>
                  <TableHead className="w-10">
                    <TableCheckbox checked={selection.allSelected} indeterminate={selection.someSelected} onChange={selection.toggleAll} />
                  </TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'নাম' : 'Name'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'কোড' : 'Code'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'শিক্ষার্থী' : 'Students'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-center ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'স্ট্যাটাস' : 'Status'}</TableHead>
                  <TableHead className={`text-[10px] font-medium uppercase tracking-wider text-right ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>{isBn ? 'কার্য' : 'Actions'}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map(cls => (
                  <TableRow key={cls.id} className={`${isDark ? 'border-white/[0.04] hover:bg-white/[0.02]' : 'border-zinc-100 hover:bg-zinc-50/50'} ${selection.isSelected(cls.id) ? ('bg-brand-accent-soft') : ''}`}>
                    <TableCell className="w-10">
                      <TableCheckbox checked={selection.isSelected(cls.id)} onChange={() => selection.toggle(cls.id)} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <div className={`h-8 w-8 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${isDark ? 'bg-white/[0.08] text-zinc-300' : 'bg-zinc-100 text-zinc-600'}`}>
                          {cls.name.charAt(0)}
                        </div>
                        <p className={`text-sm font-medium ${isDark ? 'text-zinc-100' : 'text-zinc-800'}`}>{cls.name}</p>
                      </div>
                    </TableCell>
                    <TableCell className={`text-[11px] font-mono text-center ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>{cls.code}</TableCell>
                    <TableCell className="text-center">
                      <span className={`inline-flex items-center justify-center min-w-[28px] px-2 py-0.5 rounded text-[11px] font-semibold ${isDark ? 'bg-white/[0.06] text-zinc-300' : 'bg-zinc-100 text-zinc-700'}`}>
                        {studentCount(cls) ?? '–'}
                      </span>
                    </TableCell>
                    <TableCell className="text-center">
                      <span className={`inline-flex items-center gap-1 text-[10px] font-medium ${cls.isActive ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : (isDark ? 'text-zinc-400' : 'text-zinc-500')}`}>
                        {cls.isActive ? <CheckCircle className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                        {cls.isActive ? (isBn ? 'সক্রিয়' : 'Active') : (isBn ? 'নিষ্ক্রিয়' : 'Inactive')}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end">
                        <TableActionMenu id={cls.id} openId={menuOpenId} onToggle={setMenuOpenId} isDark={isDark}>
                          <TableActionItem onClick={() => handleEdit(cls)} isDark={isDark}>
                            <Edit className="h-3.5 w-3.5" /> {isBn ? 'সম্পাদনা' : 'Edit'}
                          </TableActionItem>
                          <TableActionItem onClick={() => handleToggleActive(cls)} isDark={isDark}>
                            {cls.isActive ? <XCircle className="h-3.5 w-3.5" /> : <CheckCircle className="h-3.5 w-3.5" />}
                            {cls.isActive ? (isBn ? 'নিষ্ক্রিয়' : 'Deactivate') : (isBn ? 'সক্রিয়' : 'Activate')}
                          </TableActionItem>
                          <TableActionItem onClick={() => handleDelete(cls)} isDark={isDark} variant="danger">
                            <Trash2 className="h-3.5 w-3.5" /> {isBn ? 'মুছুন' : 'Delete'}
                          </TableActionItem>
                        </TableActionMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>

        {/* Floating PDF Button */}
        {selection.selectedCount > 0 && (
          <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-slideUp">
            <div className={`flex items-center gap-3 px-5 py-3 rounded-md shadow-2xl ${isDark ? 'bg-[#1a1a1c] border border-white/[0.1]' : 'bg-white border border-zinc-200'}`}>
              <span className={`text-[11px] font-medium ${isDark ? 'text-zinc-300' : 'text-zinc-700'}`}>
                {selection.selectedCount} {isBn ? 'টি নির্বাচিত' : 'selected'}
              </span>
              <button
                onClick={() => setShowPdfModal(true)}
                className="flex items-center gap-2 px-4 py-2 rounded-md text-[11px] font-medium bg-brand-accent text-brand-accent-fg hover:opacity-90 transition-colors"
              >
                <FileDown className="h-3.5 w-3.5" /> {isBn ? 'ডাউনলোড পিডিএফ' : 'Download PDF'}
              </button>
            </div>
          </div>
        )}

        {/* PDF Export Modal */}
        <PdfExportModal
          open={showPdfModal}
          onClose={() => setShowPdfModal(false)}
          title={isBn ? 'শ্রেণী তালিকা' : 'Class List'}
          columns={pdfColumns}
          data={pdfData}
        />
      </div>

      {/* Modal */}
      <Modal open={showModal} onClose={() => setShowModal(false)}>
        <div className={`${isDark ? 'bg-[#141416] border border-white/[0.06]' : 'bg-white border-zinc-200'} rounded-md p-6 w-full max-w-md`}>
          <h3 className={`text-sm font-semibold mb-4 ${isDark ? 'text-white' : 'text-zinc-900'}`}>
            {editingClass ? (isBn ? 'শ্রেণী সম্পাদনা' : 'Edit Class') : (isBn ? 'নতুন শ্রেণী' : 'New Class')}
          </h3>
          <div className="space-y-3">
            <div>
              <label className={`block text-[11px] mb-1.5 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'নাম' : 'Name'}</label>
              <Input value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} placeholder={isBn ? 'যেমন: শ্রেণী ৫' : 'e.g., Class 5'}
                className={isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1.5 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'কোড' : 'Code'}</label>
              <Input value={formData.code} onChange={(e) => setFormData({ ...formData, code: e.target.value })} placeholder={isBn ? 'যেমন: CLS-05' : 'e.g., CLS-05'}
                className={isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"} />
            </div>
            <div>
              <label className={`block text-[11px] mb-1.5 ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>{isBn ? 'বিবরণ' : 'Description'}</label>
              <Input value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} placeholder={isBn ? 'ঐচ্ছিক বিবরণ' : 'Optional description'}
                className={isDark ? "bg-white/[0.04] border-white/[0.06]" : "bg-zinc-50 border-zinc-200"} />
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-6">
            <button onClick={() => setShowModal(false)} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${isDark ? "bg-white/[0.06] text-zinc-400 hover:text-white" : "bg-zinc-100 text-zinc-600 hover:text-zinc-900"}`}>
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button onClick={handleSave} className={`px-4 py-2 rounded-md text-[11px] font-medium transition-colors ${"bg-brand-accent text-brand-accent-fg hover:opacity-90"}`}>
              {editingClass ? (isBn ? 'আপডেট' : 'Update') : (isBn ? 'তৈরি' : 'Create')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function ClassesSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-white border border-zinc-200 shadow-sm";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
          {[...Array(3)].map((_, i) => (
            <div key={i} className={`${card} rounded-md h-[52px]`} />
          ))}
        </div>
        <div className={`${card} rounded-md h-12 mb-6`} />
        <div className={`${card} rounded-md h-64`} />
      </div>
    </div>
  );
}
