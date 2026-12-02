import { useAuth } from '@/contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { useTeacherClasses, useTeacherStats } from '@/hooks/queries';
import { formatDisplayDate } from '@/lib/date-utils';
import { 
  GraduationCap, School, Users, LayoutGrid, Calendar,
  ChevronLeft, BookOpen
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { StatsCard } from './StatsCard';

export function TeacherDashboard() {
  const { user } = useAuth();
  const navigate = useNavigate();
  
  // ✅ Optimization: Use teacher-specific classes hook
  const { data: myClasses = [] } = useTeacherClasses(user?.id);
  const { data: stats, isLoading: statsLoading } = useTeacherStats();

  return (
    <div className="flex flex-col gap-5 sm:gap-6 max-w-[1400px] mx-auto text-right px-2 sm:px-0 pb-24 md:pb-12">
      <header className="bg-gradient-to-l from-slate-900 via-indigo-950 to-slate-900 p-5 sm:p-7 rounded-2xl sm:rounded-3xl text-white shadow-lg relative overflow-hidden group">
        <div className="absolute top-0 right-0 w-full h-full bg-[radial-gradient(circle_at_top_right,rgba(99,102,241,0.15),transparent)] pointer-events-none" />
        
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-4 text-right min-w-0">
            <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-2xl bg-white flex items-center justify-center shadow-lg shrink-0">
               <GraduationCap className="w-6 h-6 sm:w-8 sm:h-8 text-slate-900" />
            </div>
            <div className="space-y-1 min-w-0">
               <h1 className="text-xl sm:text-3xl font-black tracking-tight leading-snug">مرحباً، أ. {user?.fullName?.split(' ')[0]}</h1>
               <p className="text-white/60 text-xs sm:text-sm font-medium leading-relaxed max-w-2xl">أهلاً بك في لوحة المعلم. تابع فصولك، قيّم أداء طلابك، وقم بإدارة المحتوى الدراسي بكل سلاسة.</p>
            </div>
          </div>
          
          <div className="flex items-center gap-3 px-4 py-3 sm:px-5 sm:py-3.5 rounded-2xl bg-white/5 border border-white/10 backdrop-blur-xl relative z-10 w-full md:w-auto shrink-0">
             <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-white/60 shrink-0">
               <Calendar className="w-5 h-5" />
             </div>
             <div className="min-w-0">
                <p className="text-[10px] font-black text-white/40 uppercase tracking-widest leading-none mb-1.5 text-right">تاريخ اليوم</p>
                  <p className="text-sm sm:text-base font-black text-white leading-none text-right truncate">
                    {formatDisplayDate(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}
                  </p>
             </div>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatsCard 
          title="إجمالي الفصول" 
          value={stats ? stats.classes : (statsLoading ? '...' : 0)} 
          icon={School} 
          color="indigo" 
        />
        <StatsCard 
          title="عدد الطلاب" 
          value={stats ? stats.students : (statsLoading ? '...' : 0)} 
          icon={Users} 
          color="emerald" 
        />
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
           <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-900 flex items-center justify-center text-white shadow-sm">
                <LayoutGrid className="w-4 h-4" />
              </div>
              <h2 className="text-lg font-black text-slate-900">فصولي الدراسية</h2>
           </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
           {myClasses.map((cls) => (
             <div 
               key={cls.id}
               onClick={() => navigate(`/classes/${cls.id}`)}
               className="group premium-card p-5 flex flex-col justify-between cursor-pointer hover:shadow-md hover:border-indigo-200 transition-all duration-300 h-full"
             >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center group-hover:bg-indigo-600 group-hover:text-white transition-all shrink-0">
                      <School className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-black text-slate-900 text-base group-hover:text-indigo-600 transition-colors truncate">{cls.name}</h3>
                      <p className="text-xs text-slate-400 font-bold mt-0.5 truncate">{cls.grade_level || 'بدون مرحلة'}</p>
                    </div>
                  </div>
                  <div className="w-9 h-9 rounded-xl bg-slate-50 flex items-center justify-center text-slate-400 group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-all shrink-0">
                    <ChevronLeft className="w-4 h-4" />
                  </div>
                </div>

                <div className="mt-5 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold text-slate-500">
                  <span className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-indigo-500" /> عرض الطلاب</span>
                  <span className="flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5 text-indigo-500" /> المنهج الدراسي</span>
                </div>
             </div>
           ))}
        </div>
      </div>
    </div>
  );
}
