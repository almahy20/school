import { useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useAllClasses } from '@/hooks/queries/useClasses';
import { exportAcademyArchive, type ExportIncludes, type ExportPeriod } from '@/lib/academyExport/buildArchive';
import { Button } from '@/components/ui/button';
import { Loader2, FileArchive, Download, CalendarDays, CalendarRange } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

const MONTH_NAMES = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from(
  { length: CURRENT_YEAR - 2020 + 1 },
  (_, i) => 2020 + i,
).reverse();

const selectClasses =
  'w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-bold text-sm text-slate-900 dark:text-white focus:bg-white focus:border-indigo-400 outline-none transition-all';

export default function AcademyExportSettings() {
  const { user } = useAuth();
  const { data: classesList = [] } = useAllClasses();

  const [period, setPeriod] = useState<ExportPeriod>('monthly');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [includes, setIncludes] = useState<ExportIncludes>({ grades: true, statistics: true, roster: true, attendance: true });
  const [isExporting, setIsExporting] = useState(false);

  const isAdmin = user?.role === 'admin' || user?.isSuperAdmin;
  const hasSchool = Boolean(user?.schoolId);

  const schoolClasses = useMemo(
    () => (user?.schoolId ? classesList.filter((c) => c.school_id === user.schoolId) : []),
    [classesList, user?.schoolId],
  );

  const anyInclude = includes.grades || includes.statistics || includes.roster || includes.attendance;
  const periodSelected = period === 'monthly' ? Boolean(month && year) : Boolean(year);
  const canExport = Boolean(isAdmin && hasSchool && periodSelected && anyInclude && !isExporting);

  const classNamesPreview = useMemo(
    () => schoolClasses.map((c) => c.name).slice(0, 6).join('، '),
    [schoolClasses],
  );

  if (!isAdmin) return null;

  // مدير/مشرف عام بلا أكاديمية مرتبطة: بطاقة توضيحية بدلاً من زر معطّل بلا سبب
  if (!hasSchool) {
    return (
      <div
        className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-sm p-5 sm:p-6 text-right"
        dir="rtl"
      >
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <FileArchive className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">تصدير بيانات الأكاديمية</h2>
            <p className="text-xs font-medium text-amber-600 dark:text-amber-400 mt-0.5">
              لا توجد أكاديمية مرتبطة بحسابك — اربط حسابك بأكاديمية لتفعيل التصدير
            </p>
          </div>
        </div>
      </div>
    );
  }

  const handleExport = async () => {
    if (!user?.schoolId || !canExport) return;
    setIsExporting(true);
    try {
      const { blob, fileName } = await exportAcademyArchive({
        supabase,
        schoolId: user.schoolId,
        period,
        month: period === 'monthly' ? Number(month) : undefined,
        year: Number(year),
        includes,
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      toast.success('تم تجهيز الأرشيف بنجاح', { description: `تم تنزيل ${fileName}` });
    } catch (err: any) {
      toast.error('حدث خطأ أثناء تجهيز الأرشيف', {
        description: err?.message || 'تعذر تصدير بيانات الأكاديمية، حاول مرة أخرى.',
      });
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-sm overflow-hidden text-right"
      dir="rtl"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <FileArchive className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">تصدير بيانات الأكاديمية</h2>
            <p className="text-xs font-medium text-slate-400 mt-0.5">
              تنزيل أرشيف ZIP يضم كشوف درجات كل فصل، كشوف أسماء الطلاب لكل فصل مع أرقام أولياء الأمور، كشوف الحضور والغياب، وإحصائيات الأكاديمية
            </p>
          </div>
        </div>

        <Button
          onClick={handleExport}
          disabled={!canExport}
          className="w-full sm:w-auto bg-slate-900 hover:bg-indigo-600 text-white font-black px-5 rounded-xl h-10 shadow-sm transition-all gap-2 text-xs shrink-0"
        >
          {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {isExporting ? 'جارٍ تجهيز الأرشيف...' : 'تصدير'}
        </Button>
      </div>

      {/* Body */}
      <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        {/* Period selection */}
        <div className="md:col-span-5 space-y-2.5">
          <label className="block text-xs font-black text-slate-700 dark:text-slate-200">نوع الفترة</label>
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-full">
            <button
              type="button"
              onClick={() => setPeriod('monthly')}
              className={cn(
                'flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-xs transition-all',
                period === 'monthly'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400',
              )}
            >
              <CalendarDays className="w-4 h-4" />
              شهري
            </button>
            <button
              type="button"
              onClick={() => setPeriod('yearly')}
              className={cn(
                'flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-xs transition-all',
                period === 'yearly'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 dark:text-slate-400',
              )}
            >
              <CalendarRange className="w-4 h-4" />
              سنوي
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {period === 'monthly' && (
              <div>
                <label htmlFor="academy-export-month" className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1.5">الشهر</label>
                <select
                  id="academy-export-month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  disabled={isExporting}
                  className={selectClasses}
                >
                  <option value="">اختر الشهر</option>
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={idx + 1} value={String(idx + 1)}>{name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="academy-export-year" className="block text-xs font-black text-slate-700 dark:text-slate-200 mb-1.5">السنة</label>
              <select
                id="academy-export-year"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                disabled={isExporting}
                className={selectClasses}
              >
                <option value="">اختر السنة</option>
                {YEARS.map((y) => (
                  <option key={y} value={String(y)}>{y}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Includes */}
        <div className="md:col-span-4 space-y-2.5">
          <label className="block text-xs font-black text-slate-700 dark:text-slate-200">ما يُضمَّن في الأرشيف</label>
          <div className="space-y-2">
            {([
              ['grades', 'كشوف درجات الفصول'],
              ['statistics', 'إحصائيات الأكاديمية'],
              ['roster', 'كشوف الطلاب (ملف لكل فصل مع أرقام أولياء الأمور)'],
              ['attendance', 'كشوف الحضور والغياب (لكل فصل)'],
            ] as const).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={includes[key]}
                  onChange={(e) => setIncludes((prev) => ({ ...prev, [key]: e.target.checked }))}
                  disabled={isExporting}
                  className="w-4 h-4 accent-indigo-600"
                />
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{label}</span>
              </label>
            ))}
          </div>
        </div>

        {/* Structure preview */}
        <div className="md:col-span-3 space-y-2">
          <label className="block text-xs font-black text-slate-700 dark:text-slate-200">هيكل الأرشيف</label>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-[11px] font-bold text-slate-500 dark:text-slate-400 leading-relaxed" dir="ltr">
            <div>📁 academy-export.zip</div>
            <div className="ps-3">📁 grades/ <span className="text-slate-400">(كشف درجات لكل فصل)</span></div>
            <div className="ps-3">📁 rosters/ <span className="text-slate-400">(أسماء طلاب وأرقام أولياء أمور لكل فصل)</span></div>
            <div className="ps-3">📁 attendance/ <span className="text-slate-400">(حضور وغياب لكل فصل)</span></div>
            <div className="ps-3">📄 statistics.pdf</div>
          </div>
          {classNamesPreview && (
            <p className="text-[11px] font-medium text-slate-400 leading-relaxed" title={classNamesPreview}>
              الفصول المشمولة: {classNamesPreview}
              {schoolClasses.length > 6 ? ' وغيرها' : ''}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
