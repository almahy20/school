import { useState, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { logger } from '@/utils/logger';
import { useTheme } from 'next-themes';
import {
  HelpCircle, Users, Database, LogOut, ArrowLeft,
  Smartphone, Settings2, Palette, Sun, Moon, Download
} from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { NotificationSettingsCard } from '@/components/NotificationSettingsCard';
import { sendPushToUser } from '@/utils/pushNotifications';
import { useProfile } from '@/hooks/queries';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const SchoolBrandingSettings = lazy(() => import('@/components/admin/SchoolBrandingSettings'));
const AcademyExportSettings = lazy(() => import('@/components/admin/AcademyExportSettings'));

export default function SettingsPage() {
  const { signOut, user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { permission, isSubscribed, subscribeToNotifications, unsubscribeFromNotifications } = usePushNotifications();
  const [isTestingPush, setIsTestingPush] = useState(false);

  const { data: profile } = useProfile();
  const { theme, setTheme } = useTheme();
  const { canInstall, isStandalone: isPWA, promptInstall } = usePWAInstall();

  const handleTestPush = async () => {
    if (!user?.id) return;
    setIsTestingPush(true);
    try {
      const result = await sendPushToUser({
        userId: user.id,
        title: 'إشعار تجريبي 🚀',
        body: 'إذا رأيت هذا الإشعار، فهذا يعني أن نظام الإشعارات يعمل بنجاح!',
        url: '/settings',
      });

      if (result?.sent > 0) {
        toast({ title: 'تم إرسال الإشعار بنجاح', description: 'سيظهر الإشعار على جهازك المسجل الآن.' });
      } else {
        toast({
          title: 'لم يتم العثور على أجهزة مسجلة',
          description: 'تأكد من تفعيل الإشعارات في هذا الجهاز أولاً.',
          variant: 'destructive',
        });
      }
    } catch (err: any) {
      logger.error('Test push error:', err);
      toast({
        title: 'فشل إرسال الإشعار',
        description: err.message || 'حدث خطأ غير متوقع أثناء الإرسال.',
        variant: 'destructive',
      });
    } finally {
      setIsTestingPush(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut();
    } finally {
      navigate('/login', { replace: true });
    }
  };

  const handleInstallApp = async () => {
    const result = await promptInstall();
    if (result === 'accepted') {
      toast({ title: 'تم التثبيت بنجاح', description: 'يمكنك الآن فتح التطبيق من الشاشة الرئيسية.' });
    }
  };

  const displayName = profile?.full_name || user?.fullName || '';
  const displayPhone = profile?.phone || user?.phone || '';
  const displayRole = profile?.role || user?.role || '';
  const roleLabel = user?.isSuperAdmin
    ? 'المشرف العام'
    : displayRole === 'admin'
      ? 'مدير المدرسة'
      : displayRole === 'teacher'
        ? 'معلم'
        : 'ولي أمر';
  const isAdmin = user?.role === 'admin' || user?.isSuperAdmin;

  return (
    <div className="page-wrapper max-w-6xl mx-auto space-y-6 pb-10" dir="rtl">
      {/* Page Header */}
      <header className="flex items-center gap-3.5 bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-sm">
        <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
          <Settings2 className="w-5 h-5 sm:w-6 sm:h-6" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white leading-tight">
            الإعدادات
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">
            إدارة حسابك الشخصي، المظهر، الإشعارات، وإعدادات النظام.
          </p>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Account & Quick Actions Column */}
        <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-6">
          {/* Profile Summary Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm flex flex-row lg:flex-col items-center lg:text-center gap-4">
            <div className="w-14 h-14 lg:w-20 lg:h-20 rounded-2xl bg-slate-900 flex items-center justify-center text-xl lg:text-2xl font-black text-white shrink-0 shadow-md">
              {displayName?.[0] || '?'}
            </div>
            <div className="min-w-0 flex-1 lg:w-full">
              <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
                {displayName || 'مستخدم'}
              </h2>
              <div className="flex items-center lg:justify-center gap-2 flex-wrap mt-1">
                <Badge className="bg-indigo-50 text-indigo-700 hover:bg-indigo-50 dark:bg-indigo-950/40 dark:text-indigo-300 font-bold text-[11px] px-2.5 py-0.5 rounded-lg border-none">
                  {roleLabel}
                </Badge>
                {displayPhone && (
                  <span className="text-xs font-bold text-slate-500 dark:text-slate-400" dir="ltr">
                    {displayPhone}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Support & Sign Out */}
          <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl overflow-hidden shadow-sm divide-y divide-slate-100 dark:divide-slate-800">
            <button
              type="button"
              onClick={() => window.open('https://wa.me/201029082772', '_blank')}
              className="w-full flex items-center gap-3.5 p-4 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-right"
            >
              <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                <HelpCircle className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-black text-slate-800 dark:text-white">مركز المساعدة والدعم</p>
                <p className="text-[11px] font-medium text-slate-400">تواصل مع الدعم الفني عبر واتساب</p>
              </div>
              <ArrowLeft className="w-4 h-4 text-slate-300 shrink-0" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center gap-3.5 p-4 hover:bg-rose-50 dark:hover:bg-rose-950/20 transition-colors text-right group"
            >
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-600 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-black text-rose-600">تسجيل الخروج</p>
                <p className="text-[11px] font-medium text-slate-400">إنهاء الجلسة الحالية على هذا الجهاز</p>
              </div>
            </button>
          </div>
        </aside>

        {/* Main Settings Column */}
        <main className="lg:col-span-8 space-y-5">
          {/* Admin Controls Section */}
          {isAdmin && (
            <section className="space-y-4">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-black text-slate-500 dark:text-slate-400">إعدادات المدرسة والإدارة</h3>
                <Badge className="bg-indigo-50 text-indigo-700 hover:bg-indigo-50 border-indigo-200 font-bold text-[10px]">
                  صلاحيات الإدارة
                </Badge>
              </div>

              <Suspense fallback={<div className="h-44 rounded-2xl sm:rounded-3xl bg-white border border-slate-100 animate-pulse" />}>
                <SchoolBrandingSettings />
              </Suspense>

              <Suspense fallback={<div className="h-44 rounded-2xl sm:rounded-3xl bg-white border border-slate-100 animate-pulse" />}>
                <AcademyExportSettings />
              </Suspense>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => navigate('/users')}
                  className="p-5 rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 hover:border-indigo-200 hover:shadow-md transition-all flex items-center gap-4 text-right group"
                >
                  <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0 group-hover:bg-indigo-600 transition-colors">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">إدارة الكوادر والمستخدمين</h4>
                    <p className="text-xs font-medium text-slate-400 mt-0.5 truncate">المعلمون، الإداريون، وأولياء الأمور</p>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/data-retention')}
                  className="p-5 rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 hover:border-emerald-200 hover:shadow-md transition-all flex items-center gap-4 text-right group"
                >
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-emerald-600 group-hover:text-white transition-colors">
                    <Database className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">حفظ البيانات والخصوصية</h4>
                    <p className="text-xs font-medium text-slate-400 mt-0.5 truncate">سياسات الاحتفاظ بالسجلات والتنبيهات</p>
                  </div>
                  <ArrowLeft className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 shrink-0" />
                </button>
              </div>
            </section>
          )}

          {/* Personal Preferences Section */}
          <section className="space-y-4">
            <h3 className="text-xs font-black text-slate-500 dark:text-slate-400 px-1">
              المظهر والإشعارات
            </h3>

            {/* Appearance Toggle Card */}
            <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                  <Palette className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-base font-black text-slate-900 dark:text-white">سمة التطبيق</h4>
                  <p className="text-xs font-medium text-slate-400 mt-0.5">اختر المظهر المناسب لك (فاتح أو داكن)</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setTheme('light')}
                  className={cn(
                    'flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-xs transition-all',
                    theme === 'light'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                  )}
                >
                  <Sun className="w-4 h-4" />
                  فاتح
                </button>
                <button
                  type="button"
                  onClick={() => setTheme('dark')}
                  className={cn(
                    'flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-black text-xs transition-all',
                    theme === 'dark'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-500 hover:text-slate-700 dark:text-slate-400'
                  )}
                >
                  <Moon className="w-4 h-4" />
                  داكن
                </button>
              </div>
            </div>

            {/* Notification Settings Card (SQL developer debug snippet removed for all users) */}
            <NotificationSettingsCard
              permission={permission}
              isSubscribed={isSubscribed}
              onSubscribe={subscribeToNotifications}
              onUnsubscribe={unsubscribeFromNotifications}
              onTestPush={user?.isSuperAdmin ? handleTestPush : undefined}
              isTesting={isTestingPush}
              showTestTool={Boolean(user?.isSuperAdmin)}
            />

            {/* PWA Install App (Hidden if already installed) */}
            {!isPWA && canInstall && (
              <div className="bg-gradient-to-br from-indigo-600 to-violet-600 p-5 sm:p-6 rounded-2xl sm:rounded-3xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center text-white shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-base font-black text-white">تثبيت التطبيق على الهاتف</h4>
                    <p className="text-xs font-medium text-white/85 mt-0.5">
                      افتح المنصة مباشرة من الشاشة الرئيسية بسرعة وأداء أفضل.
                    </p>
                  </div>
                </div>

                <Button
                  onClick={handleInstallApp}
                  className="h-10 px-5 rounded-xl bg-white text-indigo-600 font-black text-xs hover:bg-slate-50 transition-all gap-2 w-full sm:w-auto shrink-0 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  تثبيت الآن
                </Button>
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
