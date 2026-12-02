import { useAuth } from '@/contexts/AuthContext';
import { formatDisplayDate } from '@/lib/date-utils';
import { LayoutGrid, ChevronLeft, GraduationCap, CalendarCheck, Wallet, Calendar, User, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import { useParentChildren } from '@/hooks/queries';
import { cn } from '@/lib/utils';

export function ParentDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { 
    data: children = [], 
    isLoading: loading, 
    error,
    refetch,
    isRefetching
  } = useParentChildren();

  return (
    <div className="flex flex-col gap-5 sm:gap-6 max-w-[1200px] mx-auto text-right py-4 sm:py-6 animate-in fade-in slide-in-from-bottom-4 duration-500 px-2 sm:px-0 pb-24 md:pb-12" dir="rtl">
      <QueryStateHandler
        loading={loading}
        error={error}
        data={children}
        onRetry={refetch}
        isRefetching={isRefetching}
        errorMessage="عذراً، فشل تحميل بيانات الأبناء. يرجى التأكد من اتصال الإنترنت والمحاولة مرة أخرى."
        emptyMessage="لم يتم العثور على أبناء مرتبطين بحسابك. يرجى مراجعة إدارة المدرسة."
      >
        <header className="bg-slate-900 p-5 sm:p-7 rounded-2xl sm:rounded-3xl text-white shadow-lg relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-full h-full bg-[radial-gradient(circle_at_top_right,rgba(99,102,241,0.2),transparent)] pointer-events-none" />
          
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="flex items-center gap-4 text-right min-w-0">
               <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-white flex items-center justify-center shadow-lg shrink-0">
                  <GraduationCap className="w-6 h-6 sm:w-8 sm:h-8 text-slate-900" />
               </div>
               <div className="space-y-1 min-w-0">
                  <h1 className="text-xl sm:text-3xl font-black tracking-tight leading-snug">أهلاً بك، {user?.fullName?.split(' ')[0]}</h1>
                  <p className="text-white/60 text-xs sm:text-sm font-medium leading-relaxed max-w-2xl">تابع تقدم أبنائك الأكاديمي والتحصيل العلمي بكل سهولة ويسر.</p>
               </div>
            </div>

            <div className="grid grid-cols-2 sm:flex items-center gap-3 shrink-0">
              <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-xl flex items-center gap-3">
                 <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white/60 shrink-0">
                   <LayoutGrid className="w-4 h-4" />
                 </div>
                 <div>
                   <p className="text-[10px] font-black text-white/40 uppercase tracking-widest mb-0.5 text-right">إجمالي الأبناء</p>
                   <p className="text-lg sm:text-2xl font-black text-white leading-none text-right">{children.length}</p>
                 </div>
              </div>

              <div className="px-4 py-3 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-xl flex items-center gap-3">
                 <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white/60 shrink-0">
                   <Calendar className="w-4 h-4" />
                 </div>
                 <div className="min-w-0">
                   <p className="text-[10px] font-black text-white/40 uppercase tracking-widest mb-0.5 text-right">اليوم</p>
                   <p className="text-xs sm:text-sm font-black text-white leading-none text-right truncate">
                     {formatDisplayDate(new Date(), { weekday: 'long', day: 'numeric', month: 'short' })}
                   </p>
                 </div>
              </div>
            </div>
          </div>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
          {children.map((child: any) => {
            return (
              <button 
                key={child.id}
                onClick={() => navigate(`/parent/children/${child.id}`)}
                className="group relative w-full rounded-2xl sm:rounded-3xl bg-white border border-slate-100 p-5 sm:p-6 shadow-sm transition-all duration-300 hover:shadow-md hover:border-indigo-200 text-right overflow-hidden flex flex-col justify-between h-full"
              >
                <div className="flex items-start justify-between gap-3 mb-5 relative z-10 w-full">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-700 font-black text-xl transition-all duration-300 group-hover:bg-slate-900 group-hover:text-white shrink-0">
                      {child.name.trim()[0]}
                    </div>
                    <div className="space-y-1 min-w-0">
                      <h2 className="text-base sm:text-lg font-black text-slate-900 leading-snug group-hover:text-indigo-600 transition-colors truncate">{child.name}</h2>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 rounded-lg border border-slate-100">
                        <User className="w-3 h-3 text-slate-400" />
                        <p className="text-slate-600 font-bold text-[11px] truncate">{child.className || 'بدون فصل'}</p>
                      </div>
                    </div>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-400 group-hover:bg-slate-900 group-hover:text-white group-hover:border-slate-900 transition-all shrink-0">
                    <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 mb-4 relative z-10 w-full">
                  {/* الحضور */}
                  <div className={cn(
                    "p-3.5 rounded-2xl text-center transition-colors border",
                    child.attendanceRate > 0 
                      ? "bg-emerald-50/40 border-emerald-100" 
                      : "bg-slate-50/70 border-slate-100"
                  )}>
                    <CalendarCheck className={cn("w-4 h-4 mx-auto mb-1.5", child.attendanceRate > 0 ? "text-emerald-600" : "text-slate-300")} />
                    <p className="text-[10px] font-bold text-slate-400 mb-0.5">الحضور</p>
                    <p className={cn("text-base sm:text-lg font-black", child.attendanceRate > 0 ? "text-slate-900" : "text-slate-400")}>
                      {child.attendanceRate > 0 ? `${child.attendanceRate}%` : 'غير متاح'}
                    </p>
                  </div>
                  
                  {/* الرسوم */}
                  <div className={cn(
                    "p-3.5 rounded-2xl text-center transition-colors border",
                    child.feesRemaining > 0 
                      ? "bg-amber-50/40 border-amber-100" 
                      : "bg-slate-50/70 border-slate-100"
                  )}>
                    <Wallet className={cn("w-4 h-4 mx-auto mb-1.5", child.feesRemaining > 0 ? "text-amber-600" : "text-slate-400")} />
                    <p className="text-[10px] font-bold text-slate-400 mb-0.5">الرسوم</p>
                    <p className={cn("text-sm sm:text-base font-black leading-tight", child.feesRemaining > 0 ? "text-slate-900" : "text-slate-400")}>
                      {child.feesRemaining > 0 ? `${child.feesRemaining} ج.م` : 'لا يوجد متأخرات'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 relative z-10 w-full">
                  <span className="text-xs font-bold text-slate-500 group-hover:text-slate-700 transition-colors">عرض التقارير والنتائج</span>
                  <span className="text-xs font-black text-indigo-600 flex items-center gap-1">
                    الملف الشخصي
                    <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </QueryStateHandler>
    </div>
  );
}
