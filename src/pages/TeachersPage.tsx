import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/components/ui/use-toast';
import { useAllTeachers, useTeacherAction, useBranding, useAllClasses, useUpdateTeacher, type Teacher } from '@/hooks/queries';
import DataPagination from '@/components/ui/DataPagination';
import {
  Phone, GraduationCap, Search, Briefcase, ShieldCheck, XCircle,
  Clock, Copy, Activity, ChevronLeft, School
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import PageHeader from '@/components/layout/PageHeader';
import { isRecentlyActive } from '@/utils/accountActivity';
import { matchesArabic } from '@/utils/arabicSearch';

const PAGE_SIZE = 15;
type TeacherFilterMode = 'all' | 'unassigned' | 'active-24h';

export default function TeachersPage() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [filterMode, setFilterMode] = useState<TeacherFilterMode>('all');

  const {
    data: allTeachersData = [],
    isLoading: loadingActive,
    error: errorActive,
    refetch: refetchActive,
    isRefetching: isRefetchingActive,
  } = useAllTeachers();

  const { data: allClassesData } = useAllClasses();
  const allClasses: Array<{ id: string; name: string; teacher_id: string | null }> = useMemo(
    () => allClassesData || [],
    [allClassesData],
  );
  const { data: branding } = useBranding();
  const actionMutation = useTeacherAction();

  const teachersWithClasses = useMemo(() => {
    return allTeachersData.map((t) => ({
      ...t,
      classes: allClasses.filter((c) => c.teacher_id === t.id).map((c) => ({ id: c.id, name: c.name })),
    }));
  }, [allTeachersData, allClasses]);

  const approvedTeachers = useMemo(
    () => teachersWithClasses.filter((t) => t.approval_status === 'approved'),
    [teachersWithClasses],
  );
  const pendingTeachers = useMemo(
    () => teachersWithClasses.filter((t) => t.approval_status === 'pending'),
    [teachersWithClasses],
  );
  const totalItems = approvedTeachers.length;

  const totalAssignedClasses = useMemo(
    () => approvedTeachers.reduce((acc, t) => acc + t.classes.length, 0),
    [approvedTeachers],
  );
  const activeTodayCount = useMemo(
    () => approvedTeachers.filter((t) => isRecentlyActive(t.last_seen, 24)).length,
    [approvedTeachers],
  );
  const unassignedCount = useMemo(
    () => approvedTeachers.filter((t) => t.classes.length === 0).length,
    [approvedTeachers],
  );

  const filteredTeachers = useMemo(() => {
    const cleanSearch = search.trim();
    const cleanPhone = cleanSearch.replace(/\D/g, '');

    return approvedTeachers.filter((t) => {
      if (filterMode === 'unassigned' && t.classes.length > 0) return false;
      if (filterMode === 'active-24h' && !isRecentlyActive(t.last_seen, 24)) return false;

      if (cleanSearch) {
        const nameMatch = matchesArabic(t.full_name, cleanSearch);
        const phoneMatch = cleanPhone.length >= 3 && Boolean(t.phone && t.phone.includes(cleanPhone));
        if (!nameMatch && !phoneMatch) return false;
      }

      return true;
    });
  }, [approvedTeachers, filterMode, search]);

  const paginatedTeachers = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredTeachers.slice(start, start + PAGE_SIZE);
  }, [filteredTeachers, page]);

  const handleSearch = (val: string) => {
    setSearch(val);
    setPage(1);
  };

  const handleFilterChange = (mode: TeacherFilterMode) => {
    setFilterMode(mode);
    setPage(1);
  };

  const handleAction = async (userId: string, status: 'approved' | 'rejected') => {
    try {
      await actionMutation.mutateAsync({ userId, status });
      toast({
        title: 'تم الحفظ',
        description: status === 'approved' ? 'تمت الموافقة على المعلم' : 'تم رفض الطلب',
      });
      refetchActive();
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message, variant: 'destructive' });
    }
  };

  const copyLink = () => {
    if (!branding?.slug) {
      toast({ title: 'تنبيه', description: 'جاري تحميل بيانات المدرسة...' });
      return;
    }
    const link = `${window.location.origin}/register/teachers/${branding.slug}`;
    navigator.clipboard.writeText(link);
    toast({ title: 'تم النسخ', description: 'تم نسخ رابط تسجيل المعلمين للحافظة' });
  };

  return (
    <div className="flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-[1400px] mx-auto text-right pb-24 md:pb-12 px-2 sm:px-0">
      <PageHeader
        icon={GraduationCap}
        title="إدارة المعلمين"
        subtitle="إدارة الكادر التدريسي، النشاط الفعلي، وتوزيع الفصول"
        action={
          <Button
            onClick={copyLink}
            className="w-full md:w-auto h-11 px-5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm gap-2 shadow-md"
          >
            <Copy className="w-4 h-4" /> نسخ رابط انضمام المعلمين
          </Button>
        }
      />

      {/* Consistent Responsive KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <KPIStat label="إجمالي المعتمدين" value={totalItems} icon={GraduationCap} tone="slate" />
        <KPIStat label="الفصول المغطاة" value={totalAssignedClasses} icon={Briefcase} tone="indigo" />
        <KPIStat label="نشطون خلال 24 ساعة" value={activeTodayCount} icon={Activity} tone="emerald" />
        <KPIStat
          label="طلبات بانتظار المراجعة"
          value={pendingTeachers.length}
          icon={Clock}
          tone={pendingTeachers.length > 0 ? 'amber' : 'slate'}
        />
      </div>

      {/* Pending Approvals */}
      {pendingTeachers.length > 0 && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50/40 p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-black text-amber-900 flex items-center gap-2">
            <Clock className="w-5 h-5 text-amber-600" />
            طلبات انضمام بانتظار المراجعة ({pendingTeachers.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {pendingTeachers.map((u) => (
              <div key={u.id} className="bg-white rounded-2xl border border-amber-100 p-4 shadow-sm space-y-3">
                <div>
                  <h3 className="font-black text-slate-900 text-sm truncate">{u.full_name}</h3>
                  <p className="text-xs font-bold text-slate-500 mt-0.5" dir="ltr">{u.phone}</p>
                </div>
                <div className="flex gap-2">
                  <Button
                    onClick={() => handleAction(u.id, 'approved')}
                    disabled={actionMutation.isPending && actionMutation.variables?.userId === u.id}
                    className="flex-1 h-10 sm:h-9 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white font-bold text-xs gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" /> قبول
                  </Button>
                  <Button
                    onClick={() => handleAction(u.id, 'rejected')}
                    disabled={actionMutation.isPending && actionMutation.variables?.userId === u.id}
                    className="flex-1 h-10 sm:h-9 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-600 hover:text-white font-bold text-xs gap-1.5"
                  >
                    <XCircle className="w-3.5 h-3.5" /> رفض
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white rounded-3xl border border-slate-100 p-4 shadow-sm flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input
            placeholder="ابحث باسم المعلم أو رقم الهاتف..."
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            className="h-11 pr-11 pl-4 rounded-2xl border-slate-200 bg-slate-50 focus:bg-white font-bold text-sm"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'all' as const, label: `الكل (${totalItems})` },
            { id: 'active-24h' as const, label: `نشط مؤخراً (${activeTodayCount})` },
            { id: 'unassigned' as const, label: `بدون فصول (${unassignedCount})` },
          ].map((pill) => (
            <button
              key={pill.id}
              onClick={() => handleFilterChange(pill.id)}
              className={cn(
                'px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap transition-all border shrink-0',
                filterMode === pill.id
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300',
              )}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Directory Grid */}
      <QueryStateHandler
        loading={loadingActive}
        error={errorActive}
        data={approvedTeachers}
        onRetry={refetchActive}
        isRefetching={isRefetchingActive}
        loadingMessage="جاري مزامنة بيانات المعلمين..."
        errorMessage="فشل تحميل قائمة المعلمين."
        emptyMessage="لا يوجد معلمون مطابقون للبحث."
        isEmpty={filteredTeachers.length === 0}
        actionLabel="نسخ رابط انضمام المعلمين"
        onAction={copyLink}
        actionIcon={<Copy className="w-4 h-4 ml-1.5" />}
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedTeachers.map((t) => (
              <TeacherCard key={t.id} teacher={t} onClick={() => navigate(`/teachers/${t.id}`)} />
            ))}
          </div>

          <DataPagination
            currentPage={page}
            totalItems={filteredTeachers.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      </QueryStateHandler>
    </div>
  );
}

function KPIStat({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: React.ElementType;
  tone: 'slate' | 'indigo' | 'emerald' | 'amber';
}) {
  const toneMap = {
    slate: 'bg-white border-slate-100 text-slate-900',
    indigo: 'bg-white border-indigo-100 text-slate-900',
    emerald: 'bg-white border-emerald-100 text-slate-900',
    amber: 'bg-amber-50/70 border-amber-200 text-amber-950',
  };
  const iconTone = {
    slate: 'bg-slate-100 text-slate-700',
    indigo: 'bg-indigo-50 text-indigo-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-100 text-amber-700',
  };

  return (
    <div className={cn('rounded-2xl border p-4 sm:p-5 flex items-center gap-3.5 shadow-sm', toneMap[tone])}>
      <div className={cn('w-11 h-11 rounded-xl flex items-center justify-center shrink-0', iconTone[tone])}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-slate-500 truncate">{label}</p>
        <p className="text-2xl font-black mt-0.5 leading-none">{value}</p>
      </div>
    </div>
  );
}

function TeacherCard({
  teacher,
  onClick,
}: {
  teacher: Teacher & { classes: { id: string; name: string }[] };
  onClick: () => void;
}) {
  const isOnline = isRecentlyActive(teacher.last_seen, 0.2);

  return (
    <button
      onClick={onClick}
      className="text-right bg-white rounded-3xl border border-slate-100 p-5 shadow-sm hover:shadow-md hover:border-emerald-200 transition-all flex flex-col justify-between gap-4 group h-full"
    >
      <div className="space-y-3.5 w-full">
        {/* Top Row: Avatar + Full Readable Name */}
        <div className="flex items-start gap-3 w-full">
          <div className="relative w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 font-black text-base flex items-center justify-center shrink-0 group-hover:bg-slate-900 group-hover:text-white transition-colors">
            {teacher.full_name?.[0] || <GraduationCap className="w-5 h-5" />}
            {isOnline && (
              <span
                title="نشط الآن"
                className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white"
              />
            )}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="text-sm sm:text-base font-black text-slate-900 leading-snug line-clamp-2 min-h-[2.75rem] group-hover:text-emerald-700 transition-colors">
              {teacher.full_name}
            </h3>
          </div>
        </div>

        {/* Dedicated Clean Phone Row */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100">
          <span className="text-[11px] font-bold text-slate-400">الهاتف</span>
          <span className="text-xs font-black text-slate-700 flex items-center gap-1.5" dir="ltr">
            <Phone className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            {teacher.phone || 'غير مسجل'}
          </span>
        </div>

        {/* Assigned Classes — Count only for uniform card height */}
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-50/70 border border-slate-100 flex items-center justify-between gap-2 text-[11px] font-bold">
          <span className="text-slate-500 flex items-center gap-1.5">
            <School className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            الفصول المسندة
          </span>
          <span
            className={cn(
              'font-black px-2 py-0.5 rounded-lg text-[11px]',
              teacher.classes.length > 0 ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-500',
            )}
          >
            {teacher.classes.length} {teacher.classes.length === 1 ? 'فصل' : 'فصول'}
          </span>
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 w-full flex items-center justify-between text-xs font-black text-slate-500 group-hover:text-emerald-700 transition-colors">
        <span>إدارة الحساب والتفاصيل</span>
        <ChevronLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
      </div>
    </button>
  );
}

// ─── Edit Teacher Modal ───────────────────────────────────────────────────────
export function EditTeacherModal({ teacher, onClose }: { teacher: Teacher; onClose: () => void }) {
  const { toast } = useToast();
  const [fullName, setFullName] = useState(teacher.full_name);
  const [phone, setPhone] = useState(teacher.phone || '');
  const updateMutation = useUpdateTeacher();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) return;
    setLoading(true);
    setError('');

    try {
      await updateMutation.mutateAsync({
        id: teacher.id,
        full_name: fullName.trim(),
        phone: phone.trim().replace(/\D/g, '') || '',
      });
      toast({ title: 'تم الحفظ بنجاح' });
      onClose();
    } catch (err: any) {
      setError(err.message);
      toast({ title: 'خطأ', description: err.message, variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-md flex items-center justify-center z-[100] p-4 text-right animate-in fade-in" onClick={onClose}>
      <div className="bg-white border border-slate-100 shadow-2xl w-full max-w-md p-6 sm:p-8 rounded-3xl animate-in zoom-in-95 relative overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-xl font-black text-slate-900 mb-6">تعديل بيانات المعلم</h2>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-500 mr-1">الاسم الكامل *</label>
            <Input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-11 px-4 rounded-xl border-slate-200 bg-slate-50 focus:bg-white font-bold text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-500 mr-1">رقم الهاتف</label>
            <Input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="h-11 px-4 rounded-xl border-slate-200 bg-slate-50 focus:bg-white font-bold text-sm"
              placeholder="01xxxxxxxxx"
              dir="ltr"
            />
          </div>

          {error && <p className="text-rose-600 text-xs font-bold bg-rose-50 p-3 rounded-xl">{error}</p>}

          <div className="flex gap-2.5 pt-2">
            <Button
              type="submit"
              disabled={loading}
              className="flex-1 h-11 rounded-xl bg-slate-900 text-white font-black hover:bg-slate-800 text-sm"
            >
              {loading ? 'جاري الحفظ...' : 'حفظ التغييرات'}
            </Button>
            <Button
              type="button"
              onClick={onClose}
              variant="outline"
              className="h-11 px-5 rounded-xl font-bold text-sm"
            >
              إلغاء
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
