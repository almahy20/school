import { useState, useMemo } from 'react';
import { useToast } from '@/components/ui/use-toast';
import { useAllParents, usePendingParents, useParentAction, useBranding, type Parent } from '@/hooks/queries';
import DataPagination from '@/components/ui/DataPagination';
import {
  Phone, User, Search, Users, ShieldCheck, XCircle, Clock,
  Copy, UserCheck, Activity, ChevronLeft
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import PageHeader from '@/components/layout/PageHeader';
import { cn } from '@/lib/utils';
import { isRecentlyActive } from '@/utils/accountActivity';
import { matchesArabic } from '@/utils/arabicSearch';

const PAGE_SIZE = 15;
type ParentFilterMode = 'all' | 'no-children' | 'active-24h';

export default function ParentsPage() {
  const { toast } = useToast();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [filterMode, setFilterMode] = useState<ParentFilterMode>('all');

  const {
    data: allParents = [],
    isLoading: loading,
    error,
    refetch,
    isRefetching,
  } = useAllParents();

  const {
    data: pendingParents = [],
    refetch: refetchPending,
  } = usePendingParents(100);

  const { data: branding } = useBranding();
  const actionMutation = useParentAction();

  const approvedParents = useMemo(
    () => allParents.filter((p) => p.approval_status === 'approved'),
    [allParents],
  );
  const totalItems = approvedParents.length;

  const noChildrenCount = useMemo(
    () => approvedParents.filter((p) => !p.children || p.children.length === 0).length,
    [approvedParents],
  );
  const activeTodayCount = useMemo(
    () => approvedParents.filter((p) => isRecentlyActive(p.last_seen, 24)).length,
    [approvedParents],
  );

  const filteredParents = useMemo(() => {
    const cleanSearch = search.trim();
    const cleanPhone = cleanSearch.replace(/\D/g, '');

    return approvedParents.filter((p) => {
      if (filterMode === 'no-children' && p.children && p.children.length > 0) return false;
      if (filterMode === 'active-24h' && !isRecentlyActive(p.last_seen, 24)) return false;

      if (cleanSearch) {
        const nameMatch = matchesArabic(p.full_name, cleanSearch);
        const phoneMatch = cleanPhone.length >= 3 && Boolean(p.phone && p.phone.includes(cleanPhone));
        if (!nameMatch && !phoneMatch) return false;
      }

      return true;
    });
  }, [approvedParents, filterMode, search]);

  const paginatedParents = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredParents.slice(start, start + PAGE_SIZE);
  }, [filteredParents, page]);

  const handleAction = async (userId: string, status: 'approved' | 'rejected') => {
    try {
      await actionMutation.mutateAsync({ userId, status });
      toast({
        title: 'تم الحفظ',
        description: status === 'approved' ? 'تمت الموافقة على ولي الأمر' : 'تم رفض الطلب',
      });
      refetch();
      refetchPending();
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message, variant: 'destructive' });
    }
  };

  const copyLink = () => {
    if (!branding?.slug) {
      toast({ title: 'تنبيه', description: 'جاري تحميل بيانات المدرسة...' });
      return;
    }
    const link = `${window.location.origin}/register/parents/${branding.slug}`;
    navigator.clipboard.writeText(link);
    toast({ title: 'تم النسخ', description: 'تم نسخ رابط تسجيل أولياء الأمور للحافظة' });
  };

  const handleSearch = (val: string) => {
    setSearch(val);
    setPage(1);
  };

  const handleFilterChange = (mode: ParentFilterMode) => {
    setFilterMode(mode);
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500 max-w-[1400px] mx-auto text-right pb-24 md:pb-12 px-2 sm:px-0">
      <PageHeader
        icon={UserCheck}
        title="أولياء الأمور"
        subtitle="إدارة الحسابات، النشاط الفعلي، والربط بالطلاب"
        action={
          <Button
            onClick={copyLink}
            className="w-full md:w-auto h-11 px-5 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs sm:text-sm gap-2 shadow-md"
          >
            <Copy className="w-4 h-4" /> نسخ رابط التسجيل
          </Button>
        }
      />

      {/* Compact Responsive KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatTile icon={Users} label="إجمالي المعتمدين" value={totalItems} tone="slate" />
        <StatTile icon={Activity} label="نشطون خلال 24 ساعة" value={activeTodayCount} tone="emerald" />
        <StatTile
          icon={Clock}
          label="طلبات بانتظار المراجعة"
          value={pendingParents.length}
          tone={pendingParents.length > 0 ? 'amber' : 'slate'}
        />
        <StatTile
          icon={User}
          label="بدون أبناء مرتبطين"
          value={noChildrenCount}
          tone={noChildrenCount > 0 ? 'rose' : 'indigo'}
          onClick={() => handleFilterChange(filterMode === 'no-children' ? 'all' : 'no-children')}
        />
      </div>

      {/* Pending Approvals */}
      {pendingParents.length > 0 && (
        <section className="rounded-3xl border border-amber-200 bg-amber-50/40 p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-amber-900 flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-600" />
              طلبات انضمام بانتظار المراجعة ({pendingParents.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {pendingParents.map((u) => (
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
            type="text"
            placeholder="ابحث باسم ولي الأمر أو رقم الهاتف..."
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            className="h-11 pr-11 pl-4 rounded-2xl border-slate-200 bg-slate-50 focus:bg-white font-bold text-sm"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            { id: 'all' as const, label: `الكل (${totalItems})` },
            { id: 'active-24h' as const, label: `نشط مؤخراً (${activeTodayCount})` },
            { id: 'no-children' as const, label: `بدون أبناء (${noChildrenCount})` },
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

      {/* Parents Directory */}
      <QueryStateHandler
        loading={loading}
        error={error}
        data={approvedParents}
        onRetry={refetch}
        isRefetching={isRefetching}
        loadingMessage="جاري مزامنة بيانات أولياء الأمور..."
        errorMessage="فشل تحميل قائمة أولياء الأمور."
        emptyMessage="لا يوجد أولياء أمور مطابقون للبحث."
        isEmpty={filteredParents.length === 0}
        actionLabel="نسخ رابط تسجيل أولياء الأمور"
        onAction={copyLink}
        actionIcon={<Copy className="w-4 h-4 ml-1.5" />}
      >
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedParents.map((p) => (
              <ParentCard key={p.id} parent={p} onClick={() => navigate(`/parents/${p.id}`)} />
            ))}
          </div>

          <DataPagination
            currentPage={page}
            totalItems={filteredParents.length}
            pageSize={PAGE_SIZE}
            onPageChange={setPage}
          />
        </div>
      </QueryStateHandler>
    </div>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
  tone,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  value: number;
  tone: 'slate' | 'emerald' | 'amber' | 'rose' | 'indigo';
  onClick?: () => void;
}) {
  const toneMap = {
    slate: 'bg-white border-slate-100 text-slate-900',
    emerald: 'bg-white border-emerald-100 text-slate-900',
    amber: 'bg-amber-50/70 border-amber-200 text-amber-950',
    rose: 'bg-rose-50/60 border-rose-200 text-rose-950',
    indigo: 'bg-white border-indigo-100 text-slate-900',
  };
  const iconTone = {
    slate: 'bg-slate-100 text-slate-700',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-100 text-amber-700',
    rose: 'bg-rose-100 text-rose-600',
    indigo: 'bg-indigo-50 text-indigo-600',
  };

  return (
    <div
      onClick={onClick}
      className={cn(
        'rounded-2xl border p-4 sm:p-5 flex items-center gap-3.5 shadow-sm transition-all',
        toneMap[tone],
        onClick && 'cursor-pointer hover:shadow-md',
      )}
    >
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

function ParentCard({ parent, onClick }: { parent: Parent; onClick: () => void }) {
  const isOnline = isRecentlyActive(parent.last_seen, 0.2);
  const children = parent.children || [];

  return (
    <button
      onClick={onClick}
      className="text-right bg-white rounded-3xl border border-slate-100 p-5 shadow-sm hover:shadow-md hover:border-indigo-200 transition-all flex flex-col justify-between gap-4 group h-full"
    >
      <div className="space-y-3.5 w-full">
        {/* Top Row: Avatar + Full Readable Name */}
        <div className="flex items-start gap-3 w-full">
          <div className="relative w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 font-black text-base flex items-center justify-center shrink-0 group-hover:bg-slate-900 group-hover:text-white transition-colors">
            {parent.full_name?.[0] || <User className="w-5 h-5" />}
            {isOnline && (
              <span
                title="نشط الآن"
                className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white"
              />
            )}
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="text-sm sm:text-base font-black text-slate-900 leading-snug line-clamp-2 min-h-[2.75rem] group-hover:text-indigo-600 transition-colors">
              {parent.full_name || 'بدون اسم'}
            </h3>
          </div>
        </div>

        {/* Dedicated Clean Phone Row */}
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100">
          <span className="text-[11px] font-bold text-slate-400">الهاتف</span>
          <span className="text-xs font-black text-slate-700 flex items-center gap-1.5" dir="ltr">
            <Phone className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            {parent.phone || 'غير مسجل'}
          </span>
        </div>

        {/* Linked Children — Count only for uniform card height */}
        <div className="px-3.5 py-2.5 rounded-xl bg-slate-50/70 border border-slate-100 flex items-center justify-between gap-2 text-[11px] font-bold">
          <span className="text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            الأبناء المرتبطون
          </span>
          <span
            className={cn(
              'font-black px-2 py-0.5 rounded-lg text-[11px]',
              children.length > 0 ? 'bg-indigo-50 text-indigo-700' : 'bg-rose-50 text-rose-600',
            )}
          >
            {children.length > 0 ? `${children.length} ${children.length === 1 ? 'طالب' : 'طلاب'}` : '0 طلاب'}
          </span>
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 w-full flex items-center justify-between text-xs font-black text-slate-500 group-hover:text-indigo-600 transition-colors">
        <span>إدارة الحساب والتفاصيل</span>
        <ChevronLeft className="w-4 h-4 transition-transform group-hover:-translate-x-1" />
      </div>
    </button>
  );
}
