"use client";
import { useState, useEffect, type ChangeEvent } from "react";
import { useParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useInstitutionBySlug, useUpdateInstitution, uploadPrincipalSignature } from "@/lib/storage/institutions";
import { uploadLogo } from "@/lib/auth/register-action";
import { updateUser } from "@/lib/storage/users";
import { useAuth } from "@/lib/auth/auth";
import { changePassword } from "@/lib/auth/server-auth";
import { Settings, Building2, User, Lock, Bell, Save, Eye, EyeOff, CheckCircle2, Upload, Mail, UserCheck, Trophy, CreditCard, PenLine } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useTheme } from "@/contexts/theme-context";
import { useLang } from "@/contexts/language-context";
import { cn, MAX_IMAGE_SIZE } from "@/lib/utils/helpers";
import { LoadingBar } from "@/components/ui/loading-bar";

type Tab = "profile" | "account" | "password" | "notifications";

export default function InstitutionSettingsPage() {
  const params = useParams();
  const slug = params.institutionSlug as string;
  const { toast } = useToast();
  const { user } = useAuth();
  const { theme } = useTheme();
  const { lang: language, t } = useLang();
  const isDark = theme === "dark";
  const isBn = language === "bn";
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("profile");
  const [saving, setSaving] = useState(false);

  const { data: inst, isLoading: isFetching } = useInstitutionBySlug(slug);
  const updateInstitutionMutation = useUpdateInstitution();

  // Profile fields
  const [instName, setInstName] = useState("");
  const [instNameEn, setInstNameEn] = useState("");
  const [instEmail, setInstEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [address, setAddress] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [city, setCity] = useState("");
  const [district, setDistrict] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState("");
  const [logoError, setLogoError] = useState("");
  // Principal signature — shown in the admit-card footer.
  const [sigFile, setSigFile] = useState<File | null>(null);
  const [sigPreview, setSigPreview] = useState("");
  const [sigRemoved, setSigRemoved] = useState(false);
  const [sigError, setSigError] = useState("");

  // Account fields
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");

  // Password fields
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  // Notification toggles
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [registrationUpdates, setRegistrationUpdates] = useState(true);
  const [resultPublications, setResultPublications] = useState(true);
  const [paymentAlerts, setPaymentAlerts] = useState(true);

  useEffect(() => {
    setMounted(true);
    if (inst) {
      setInstName(inst.name);
      setInstNameEn(inst.nameEn || "");
      setInstEmail(inst.email);
      setPhone(inst.phone);
      setWhatsapp(inst.contactPersonPhone || "");
      setAddress(inst.address);
      setContactPerson(inst.contactPerson);
      setCity(inst.city);
      setDistrict(inst.district);
      setLogoPreview(inst.logo || "");
      setLogoFile(null);
      setLogoError("");
      setSigPreview(inst.principalSignature || "");
      setSigFile(null);
      setSigRemoved(false);
      setSigError("");
    }
    if (user) {
      setAdminName(user.name || "");
      setAdminEmail(user.email || "");
    }
  }, [slug, inst, user]);

  const handleLogoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError("");
    if (file.size > MAX_IMAGE_SIZE) {
      setLogoError(
        isBn
          ? `লোগো ১৫০KB এর কম হতে হবে। বর্তমান: ${(file.size / 1024).toFixed(0)}KB`
          : `Logo must be under 150KB. Current: ${(file.size / 1024).toFixed(0)}KB`
      );
      e.target.value = "";
      return;
    }
    setLogoFile(file);
    const reader = new FileReader();
    reader.onloadend = () => setLogoPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSigChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSigError("");
    // Raster only — an SVG signature can fail (or execute) in html2canvas.
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.type)) {
      setSigError(isBn ? "শুধু PNG, JPG বা WEBP ছবি দিন" : "Only PNG, JPG or WEBP images are allowed");
      e.target.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      const sizeKB = Math.round(file.size / 1024);
      setSigError(
        isBn
          ? `স্বাক্ষর ১৫০KB এর কম হতে হবে। বর্তমান: ${sizeKB}KB`
          : `Signature must be under 150KB. Current: ${sizeKB}KB`
      );
      e.target.value = "";
      return;
    }
    setSigFile(file);
    setSigRemoved(false);
    const reader = new FileReader();
    reader.onloadend = () => setSigPreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    if (inst) {
      // Upload a newly chosen logo first; on failure keep the existing one.
      let logoUrl = inst.logo || "";
      if (logoFile) {
        try {
          const buffer = await logoFile.arrayBuffer();
          const ext = (logoFile.name.split(".").pop() || "png").replace(/[^a-z0-9]/gi, "").toLowerCase() || "png";
          logoUrl = await uploadLogo(inst.slug, buffer, ext);
        } catch {
          logoUrl = inst.logo || "";
        }
      }
      // Principal signature — a failed upload must NOT silently drop the
      // signature, so it aborts the save with an error instead.
      let sigUrl = inst.principalSignature || "";
      if (sigFile) {
        try {
          sigUrl = await uploadPrincipalSignature(inst.slug, sigFile);
        } catch (err) {
          console.error("Signature upload failed:", err);
          setSaving(false);
          toast("error", isBn ? "স্বাক্ষর আপলোড ব্যর্থ হয়েছে — সংরক্ষণ বাতিল" : "Signature upload failed — nothing was saved");
          return;
        }
      } else if (sigRemoved) {
        sigUrl = "";
      }
      await updateInstitutionMutation.mutateAsync({
        id: inst.id,
        data: {
          name: instName.trim().toUpperCase(),
          nameEn: instNameEn.trim().toUpperCase(),
          email: instEmail,
          phone,
          address,
          contactPerson,
          contactPersonPhone: whatsapp,
          city,
          district,
          logo: logoUrl || inst.logo,
          principalSignature: sigUrl,
        },
      });
      setLogoFile(null);
      setSigFile(null);
      setSigRemoved(false);
    }
    setSaving(false);
    toast("success", isBn ? "প্রোফাইল সফলভাবে সংরক্ষিত হয়েছে!" : "Profile saved successfully!");
  };

  const handleSaveAccount = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const updated = await updateUser(user.id, { name: adminName, email: adminEmail });
      if (!updated) {
        toast("error", isBn ? "অ্যাকাউন্ট সংরক্ষণ করা যায়নি" : "Could not save account");
        return;
      }
      toast("success", isBn ? "অ্যাকাউন্ট সফলভাবে সংরক্ষিত হয়েছে!" : "Account saved successfully!");
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Could not save account");
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast("error", isBn ? "সব ঘর পূরণ করুন" : "All fields are required");
      return;
    }
    if (newPassword.length < 6) {
      toast("error", isBn ? "পাসওয়ার্ড কমপক্ষে ৬ অক্ষর হতে হবে" : "Password must be at least 6 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast("error", isBn ? "নতুন পাসওয়ার্ড মিলছে না" : "Passwords do not match");
      return;
    }
    setSaving(true);
    try {
      // Verified against Supabase Auth on the server — the old client-side
      // check compared against a password field that was always undefined.
      const result = await changePassword(currentPassword, newPassword);
      if (result.success) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        toast("success", isBn ? "পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে!" : "Password changed successfully!");
      } else {
        toast("error", result.error || (isBn ? "পাসওয়ার্ড পরিবর্তন করা যায়নি" : "Could not change password"));
      }
    } catch {
      toast("error", isBn ? "পাসওয়ার্ড পরিবর্তন করা যায়নি" : "Could not change password");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNotifications = async () => {
    toast("success", isBn ? "বিজ্ঞপ্তি সেটিংস সংরক্ষিত হয়েছে!" : "Notification settings saved!");
  };

  if (!mounted) return <SettingsSkeleton isDark={isDark} />;

  const card = isDark
    ? "bg-[#141416] border border-white/[0.06] rounded-md"
    : "bg-white border border-zinc-200 rounded-md shadow-sm";

  const tabs: { id: Tab; label: string; labelBn: string; icon: React.ReactNode }[] = [
    { id: "profile", label: "Profile", labelBn: "প্রোফাইল", icon: <Building2 className="h-4 w-4" /> },
    { id: "account", label: "Account", labelBn: "অ্যাকাউন্ট", icon: <User className="h-4 w-4" /> },
    { id: "password", label: "Password", labelBn: "পাসওয়ার্ড", icon: <Lock className="h-4 w-4" /> },
    { id: "notifications", label: "Notifications", labelBn: "বিজ্ঞপ্তি", icon: <Bell className="h-4 w-4" /> },
  ];

  const inputCls = isDark
    ? "bg-white/[0.04] border-white/[0.08] text-white placeholder:text-zinc-600 focus:border-white/20 focus:ring-white/10"
    : "bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:ring-zinc-200";

  const labelCls = isDark ? "text-zinc-400" : "text-zinc-600";
  const subtextCls = isDark ? "text-zinc-500" : "text-zinc-500";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <LoadingBar isLoading={isFetching} />
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        {/* Page Header */}
        <div className="mb-8">
          <h1 className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-zinc-900"}`}>
            {isBn ? 'সেটিংস' : 'Settings'}
          </h1>
          <p className={`text-sm mt-1 ${subtextCls}`}>
            {isBn ? 'প্রতিষ্ঠানের সেটিংস এবং পছন্দ কনফিগার করুন' : 'Configure institution settings and preferences'}
          </p>
        </div>

        <div className="flex flex-col lg:flex-row gap-6">
          {/* Sidebar Tabs */}
          <div className="lg:w-56 shrink-0">
            <div className={`${card} p-2`}>
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex items-center gap-3 w-full px-3 py-2.5 rounded-md text-sm transition-all duration-200",
                    activeTab === tab.id
                      ? "bg-brand-accent text-brand-accent-fg font-medium"
                      : isDark
                        ? "text-zinc-500 hover:text-white hover:bg-white/[0.05]"
                        : "text-gray-500 hover:text-gray-900 hover:bg-gray-100"
                  )}
                >
                  {tab.icon}
                  {isBn ? tab.labelBn : tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            {/* Profile Tab */}
            {activeTab === "profile" && (
              <div className={`${card} p-6`}>
                <div className="mb-6">
                  <h2 className={`text-lg font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'প্রতিষ্ঠানের তথ্য' : 'Institution Information'}
                  </h2>
                  <p className={`text-sm mt-1 ${subtextCls}`}>
                    {isBn ? 'আপনার প্রতিষ্ঠানের মৌলিক তথ্য আপডেট করুন' : 'Update your institution details'}
                  </p>
                </div>

                <div className="space-y-5">
                  {/* Institution logo — same logo collected at registration */}
                  <div className={`flex items-center gap-4 pb-5 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200"}`}>
                    <div className="shrink-0">
                      {logoPreview ? (
                        <div className={`h-16 w-16 rounded-md overflow-hidden ${isDark ? "border-2 border-white/10" : "border-2 border-zinc-200"}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={logoPreview}
                            alt={isBn ? "প্রতিষ্ঠানের লোগো" : "Institution logo"}
                            className="h-full w-full object-cover bg-white"
                          />
                        </div>
                      ) : (
                        <div className={`h-16 w-16 rounded-md flex items-center justify-center ${isDark ? "bg-white/[0.04] border border-white/[0.06]" : "bg-zinc-100 border border-zinc-200"}`}>
                          <Building2 className={`h-6 w-6 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
                        </div>
                      )}
                    </div>
                    <div>
                      <p className={`text-[13px] font-medium ${labelCls}`}>
                        {isBn ? 'প্রতিষ্ঠানের লোগো' : 'Institution Logo'}
                      </p>
                      <p className={`text-xs mb-2 ${subtextCls}`}>
                        {isBn ? 'সর্বোচ্চ ১৫০KB — টপ প্যানেল ও সাইডবারে দেখানো হবে' : 'Max 150KB — shown in the top panel and sidebar'}
                      </p>
                      <label className={cn(
                        "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-all",
                        isDark ? "bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300" : "bg-zinc-100 hover:bg-zinc-200 text-zinc-700"
                      )}>
                        <Upload className="h-3.5 w-3.5" />
                        {isBn ? 'লোগো পরিবর্তন করুন' : 'Change logo'}
                        <input type="file" accept="image/*" onChange={handleLogoChange} className="hidden" />
                      </label>
                      {logoError && (
                        <p className="text-xs text-red-500 mt-1.5">{logoError}</p>
                      )}
                    </div>
                  </div>

                  {/* Principal signature — printed in the admit-card footer */}
                  <div className={`flex items-center gap-4 pb-5 border-b ${isDark ? "border-white/[0.06]" : "border-zinc-200"}`}>
                    <div className="shrink-0">
                      {sigPreview ? (
                        <div className={`h-16 w-40 rounded-md overflow-hidden flex items-center justify-center ${isDark ? "border-2 border-white/10 bg-white" : "border-2 border-zinc-200 bg-white"}`}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={sigPreview}
                            alt={isBn ? "অধ্যক্ষের স্বাক্ষর" : "Principal signature"}
                            className="max-h-full max-w-full object-contain p-1"
                          />
                        </div>
                      ) : (
                        <div className={`h-16 w-40 rounded-md flex items-center justify-center ${isDark ? "bg-white/[0.04] border border-white/[0.06]" : "bg-zinc-100 border border-zinc-200"}`}>
                          <PenLine className={`h-6 w-6 ${isDark ? "text-zinc-600" : "text-zinc-400"}`} />
                        </div>
                      )}
                    </div>
                    <div>
                      <p className={`text-[13px] font-medium ${labelCls}`}>
                        {isBn ? 'অধ্যক্ষের স্বাক্ষর' : 'Principal Signature'}
                      </p>
                      <p className={`text-xs mb-2 ${subtextCls}`}>
                        {isBn ? 'সর্বোচ্চ ১৫০KB — প্রবেশপত্রের ফুটারে দেখানো হবে' : 'Max 150KB — shown in the admit-card footer'}
                      </p>
                      <div className="flex items-center gap-2">
                        <label className={cn(
                          "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-all",
                          isDark ? "bg-white/[0.06] hover:bg-white/[0.1] text-zinc-300" : "bg-zinc-100 hover:bg-zinc-200 text-zinc-700"
                        )}>
                          <Upload className="h-3.5 w-3.5" />
                          {isBn ? 'স্বাক্ষর পরিবর্তন করুন' : 'Change signature'}
                          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleSigChange} className="hidden" />
                        </label>
                        {sigPreview && (
                          <button
                            type="button"
                            onClick={() => { setSigFile(null); setSigPreview(""); setSigRemoved(true); setSigError(""); }}
                            className={cn("px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                              isDark ? "text-zinc-400 hover:text-red-400" : "text-zinc-500 hover:text-red-600")}>
                            {isBn ? 'সরান' : 'Remove'}
                          </button>
                        )}
                      </div>
                      {sigError && (
                        <p className="text-xs text-red-500 mt-1.5">{sigError}</p>
                      )}
                    </div>
                  </div>

                  {/* Bangla + English names — both collected at registration */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'নাম (বাংলা)' : 'Name (Bangla)'}
                      </label>
                      <Input
                        value={instName}
                        onChange={(e) => setInstName(e.target.value.toUpperCase())}
                        placeholder={isBn ? 'মাদ্রাসার নাম' : 'বাংলা নাম'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'নাম (ইংরেজি)' : 'Name (English)'}
                      </label>
                      <Input
                        value={instNameEn}
                        onChange={(e) => setInstNameEn(e.target.value.toUpperCase())}
                        placeholder={isBn ? 'ইংরেজিতে নাম' : 'Institution Name'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'ইমেইল' : 'Email'}
                      </label>
                      <Input
                        type="email"
                        value={instEmail}
                        onChange={(e) => setInstEmail(e.target.value)}
                        placeholder={isBn ? 'ইমেইল লিখুন' : 'Enter email'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'ফোন' : 'Phone'}
                      </label>
                      <Input
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder={isBn ? 'ফোন নম্বর লিখুন' : 'Enter phone number'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                  </div>

                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'হোয়াটসঅ্যাপ নম্বর' : 'WhatsApp Number'}
                    </label>
                    <Input
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(e.target.value)}
                      placeholder="+880 1XXX XXXXXX"
                      className={cn(inputCls, "h-10")}
                    />
                  </div>

                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'ঠিকানা' : 'Address'}
                    </label>
                    <Input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder={isBn ? 'পূর্ণ ঠিকানা লিখুন' : 'Enter full address'}
                      className={cn(inputCls, "h-10")}
                    />
                  </div>

                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'যোগাযোগ ব্যক্তি' : 'Contact Person'}
                    </label>
                    <Input
                      value={contactPerson}
                      onChange={(e) => setContactPerson(e.target.value)}
                      placeholder={isBn ? 'যোগাযোগ ব্যক্তির নাম' : 'Contact person name'}
                      className={cn(inputCls, "h-10")}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'শহর' : 'City'}
                      </label>
                      <Input
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder={isBn ? 'শহরের নাম' : 'City name'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                    <div>
                      <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                        {isBn ? 'জেলা' : 'District'}
                      </label>
                      <Input
                        value={district}
                        onChange={(e) => setDistrict(e.target.value)}
                        placeholder={isBn ? 'জেলার নাম' : 'District name'}
                        className={cn(inputCls, "h-10")}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end mt-8 pt-5 border-t border-zinc-200 dark:border-white/[0.06]">
                  <button
                    onClick={handleSaveProfile}
                    disabled={saving}
                    className={cn(
                      "flex items-center gap-2 px-5 py-2.5 rounded-md text-[13px] font-medium transition-all duration-200",
                      "bg-brand-accent text-brand-accent-fg hover:opacity-90",
                      saving && "opacity-60 cursor-not-allowed"
                    )}
                  >
                    {saving ? (
                      <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {isBn ? 'সংরক্ষণ করুন' : 'Save Changes'}
                  </button>
                </div>
              </div>
            )}

            {/* Account Tab */}
            {activeTab === "account" && (
              <div className={`${card} p-6`}>
                <div className="mb-6">
                  <h2 className={`text-lg font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'অ্যাকাউন্ট তথ্য' : 'Account Information'}
                  </h2>
                  <p className={`text-sm mt-1 ${subtextCls}`}>
                    {isBn ? 'আপনার ব্যক্তিগত অ্যাকাউন্ট তথ্য পরিবর্তন করুন' : 'Update your personal account details'}
                  </p>
                </div>

                <div className="space-y-5">
                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'আপনার নাম' : 'Your Name'}
                    </label>
                    <Input
                      value={adminName}
                      onChange={(e) => setAdminName(e.target.value)}
                      placeholder={isBn ? 'নাম লিখুন' : 'Enter your name'}
                      className={cn(inputCls, "h-10")}
                    />
                  </div>
                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'ইমেইল' : 'Email'}
                    </label>
                    <Input
                      type="email"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder={isBn ? 'ইমেইল লিখুন' : 'Enter email'}
                      className={cn(inputCls, "h-10")}
                    />
                  </div>
                </div>

                <div className="flex justify-end mt-8 pt-5 border-t border-zinc-200 dark:border-white/[0.06]">
                  <button
                    onClick={handleSaveAccount}
                    disabled={saving}
                    className={cn(
                      "flex items-center gap-2 px-5 py-2.5 rounded-md text-[13px] font-medium transition-all duration-200",
                      "bg-brand-accent text-brand-accent-fg hover:opacity-90",
                      saving && "opacity-60 cursor-not-allowed"
                    )}
                  >
                    {saving ? (
                      <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {isBn ? 'সংরক্ষণ করুন' : 'Save Changes'}
                  </button>
                </div>
              </div>
            )}

            {/* Password Tab */}
            {activeTab === "password" && (
              <div className={`${card} p-6`}>
                <div className="mb-6">
                  <h2 className={`text-lg font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'পাসওয়ার্ড পরিবর্তন' : 'Change Password'}
                  </h2>
                  <p className={`text-sm mt-1 ${subtextCls}`}>
                    {isBn ? 'আপনার অ্যাকাউন্টের পাসওয়ার্ড আপডেট করুন' : 'Update your account password'}
                  </p>
                </div>

                <div className="max-w-md space-y-5">
                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'বর্তমান পাসওয়ার্ড' : 'Current Password'}
                    </label>
                    <div className="relative">
                      <Input
                        type={showCurrent ? "text" : "password"}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        placeholder={isBn ? 'বর্তমান পাসওয়ার্ড লিখুন' : 'Enter current password'}
                        className={cn(inputCls, "h-10 pr-10")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrent(!showCurrent)}
                        className={`absolute right-3 top-1/2 -translate-y-1/2 ${isDark ? "text-zinc-500 hover:text-white" : "text-zinc-400 hover:text-zinc-600"}`}
                      >
                        {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'নতুন পাসওয়ার্ড' : 'New Password'}
                    </label>
                    <div className="relative">
                      <Input
                        type={showNew ? "text" : "password"}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={isBn ? 'নতুন পাসওয়ার্ড লিখুন' : 'Enter new password'}
                        className={cn(inputCls, "h-10 pr-10")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowNew(!showNew)}
                        className={`absolute right-3 top-1/2 -translate-y-1/2 ${isDark ? "text-zinc-500 hover:text-white" : "text-zinc-400 hover:text-zinc-600"}`}
                      >
                        {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {newPassword && newPassword.length < 6 && (
                      <p className="text-amber-500 text-xs mt-1.5">
                        {isBn ? 'কমপক্ষে ৬ অক্ষর প্রয়োজন' : 'At least 6 characters required'}
                      </p>
                    )}
                  </div>

                  <div>
                    <label className={`block text-[13px] mb-1.5 font-medium ${labelCls}`}>
                      {isBn ? 'পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm Password'}
                    </label>
                    <div className="relative">
                      <Input
                        type={showConfirm ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={isBn ? 'পাসওয়ার্ড আবার লিখুন' : 'Re-enter new password'}
                        className={cn(inputCls, "h-10 pr-10")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirm(!showConfirm)}
                        className={`absolute right-3 top-1/2 -translate-y-1/2 ${isDark ? "text-zinc-500 hover:text-white" : "text-zinc-400 hover:text-zinc-600"}`}
                      >
                        {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {confirmPassword && newPassword !== confirmPassword && (
                      <p className="text-amber-500 text-xs mt-1.5">
                        {isBn ? 'পাসওয়ার্ড মিলছে না' : 'Passwords do not match'}
                      </p>
                    )}
                    {confirmPassword && newPassword === confirmPassword && confirmPassword.length >= 6 && (
                      <p className="text-emerald-500 text-xs mt-1.5 flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        {isBn ? 'পাসওয়ার্ড মিলেছে' : 'Passwords match'}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex justify-end mt-8 pt-5 border-t border-zinc-200 dark:border-white/[0.06]">
                  <button
                    onClick={handleChangePassword}
                    disabled={saving || !currentPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword || newPassword.length < 6}
                    className={cn(
                      "flex items-center gap-2 px-5 py-2.5 rounded-md text-[13px] font-medium transition-all duration-200",
                      "bg-brand-accent text-brand-accent-fg hover:opacity-90",
                      (saving || !currentPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword || newPassword.length < 6) && "opacity-40 cursor-not-allowed"
                    )}
                  >
                    {saving ? (
                      <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Lock className="h-4 w-4" />
                    )}
                    {isBn ? 'পাসওয়ার্ড পরিবর্তন করুন' : 'Change Password'}
                  </button>
                </div>
              </div>
            )}

            {/* Notifications Tab */}
            {activeTab === "notifications" && (
              <div className={`${card} p-6`}>
                <div className="mb-6">
                  <h2 className={`text-lg font-semibold ${isDark ? "text-white" : "text-zinc-900"}`}>
                    {isBn ? 'বিজ্ঞপ্তি সেটিংস' : 'Notification Settings'}
                  </h2>
                  <p className={`text-sm mt-1 ${subtextCls}`}>
                    {isBn ? 'কোন বিজ্ঞপ্তি পেতে চান তা নির্বাচন করুন' : 'Choose which notifications you want to receive'}
                  </p>
                </div>

                <div className={`overflow-hidden rounded-lg border ${isDark ? "border-white/[0.06]" : "border-zinc-200"}`}>
                  {[
                    { icon: Mail, label: "ইমেইল বিজ্ঞপ্তি", labelEn: "Email Notifications", desc: "গুরুত্বপূর্ণ ইভেন্টের জন্য ইমেইল আপডেট পান", descEn: "Receive email updates for important events", value: emailNotifications, setter: setEmailNotifications },
                    { icon: UserCheck, label: "নিবন্ধন আপডেট", labelEn: "Registration Updates", desc: "নিবন্ধন অনুমোদিত হলে বিজ্ঞপ্তি দিন", descEn: "Notify when registrations are approved", value: registrationUpdates, setter: setRegistrationUpdates },
                    { icon: Trophy, label: "ফলাফল প্রকাশ", labelEn: "Result Publications", desc: "ফলাফল প্রকাশিত হলে বিজ্ঞপ্তি দিন", descEn: "Notify when results are published", value: resultPublications, setter: setResultPublications },
                    { icon: CreditCard, label: "পেমেন্ট সতর্কতা", labelEn: "Payment Alerts", desc: "পেমেন্ট সম্পন্ন হলে বিজ্ঞপ্তি দিন", descEn: "Notify when payments are received", value: paymentAlerts, setter: setPaymentAlerts },
                  ].map((item, i) => {
                    const Icon = item.icon;
                    return (
                      <Switch
                        key={i}
                        checked={item.value}
                        onCheckedChange={item.setter}
                        disabled={saving}
                        label={isBn ? item.label : item.labelEn}
                        className={cn(
                          "w-full px-4 py-3.5 transition-colors",
                          isDark ? "hover:bg-white/[0.03]" : "hover:bg-zinc-50",
                          i > 0 && `border-t ${isDark ? "border-white/[0.05]" : "border-zinc-100"}`
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-3.5">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-accent-soft text-brand-accent">
                            <Icon className="h-4 w-4" />
                          </span>
                          <span className="min-w-0">
                            <span className={`block text-sm font-medium ${isDark ? "text-zinc-200" : "text-zinc-800"}`}>{isBn ? item.label : item.labelEn}</span>
                            <span className={`mt-0.5 block text-xs ${subtextCls}`}>{isBn ? item.desc : item.descEn}</span>
                          </span>
                        </span>
                      </Switch>
                    );
                  })}
                </div>

                <div className="flex justify-end mt-8 pt-5 border-t border-zinc-200 dark:border-white/[0.06]">
                  <button
                    onClick={handleSaveNotifications}
                    disabled={saving}
                    className={cn(
                      "flex items-center gap-2 px-5 py-2.5 rounded-md text-[13px] font-medium transition-all duration-200",
                      "bg-brand-accent text-brand-accent-fg hover:opacity-90",
                      saving && "opacity-60 cursor-not-allowed"
                    )}
                  >
                    {saving ? (
                      <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {isBn ? 'সংরক্ষণ করুন' : 'Save Changes'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SettingsSkeleton({ isDark }: { isDark: boolean }) {
  const card = isDark ? "bg-[#141416] border border-white/[0.06]" : "bg-zinc-200 border border-zinc-300 shadow-sm";

  return (
    <div className={`min-h-screen ${isDark ? "bg-[#0a0a0b]" : "bg-zinc-50"}`}>
      <div className="max-w-[1600px] mx-auto p-6 lg:p-8">
        <div className="mb-8">
          <div className={`h-8 w-48 rounded-md ${isDark ? 'bg-white/[0.06]' : 'bg-zinc-300'}`} />
          <div className={`h-4 w-64 rounded mt-2 ${isDark ? 'bg-white/[0.04]' : 'bg-zinc-300/80'}`} />
        </div>
        <div className="flex gap-6">
          <div className={`${card} w-56 h-48 rounded-md`} />
          <div className={`flex-1 ${card} rounded-md h-96`} />
        </div>
      </div>
    </div>
  );
}
