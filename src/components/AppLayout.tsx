import { useState, ReactNode, useMemo, useEffect, Suspense } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import Sidebar from './Sidebar';
import { Menu, BookOpen, Bell, Search, User, ChevronLeft, Download } from 'lucide-react';
import { usePWAInstall } from '@/hooks/usePWAInstall';
import { GlobalAnnouncement } from './GlobalAnnouncement';
import BottomNav from './layout/BottomNav';
import { cn } from '@/lib/utils';
import { useNavigate, useLocation, Outlet, useOutletContext } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { useUnreadCounts, useBranding } from '@/hooks/queries';
import { useCleanBranding } from '@/hooks/useCleanBranding';
import { logger } from '@/utils/logger';
import PushNotificationPrompt from './PushNotificationPrompt';
import NetworkStatusBanner from './NetworkStatusBanner';
import GlobalSyncIndicator from './GlobalSyncIndicator';

export interface AppLayoutOutletContext {
  setHideBottomNav: (v: boolean) => void;
  setIsExamMode?: (v: boolean) => void;
}

export function useAppLayoutOutlet() {
  return useOutletContext<AppLayoutOutletContext>();
}

interface Props {
  children?: ReactNode;
  hideBottomNav?: boolean;
}

export default function AppLayout({ children, hideBottomNav }: Props) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [overrideHideBottomNav, setOverrideHideBottomNav] = useState(false);
  const [isExamMode, setIsExamMode] = useState(false);
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();

  // Reset overrides whenever the route changes
  useEffect(() => {
    setOverrideHideBottomNav(false);
    setIsExamMode(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isExamMode) {
      setSidebarOpen(false);
    }
  }, [isExamMode]);

  const { data: unreadCounts } = useUnreadCounts();
  const unreadCount = unreadCounts?.unread || 0;
  const { data: branding } = useBranding();
  
  const schoolBranding = useCleanBranding(branding);
  
  // Auto-hide BottomNav on full-screen chat rooms
  const isChatRoomRoute =
    location.pathname.startsWith('/conversations/class/') ||
    location.pathname.startsWith('/manage-conversations/class/') ||
    (/^\/manage-conversations\/[a-zA-Z0-9_-]+$/.test(location.pathname) && location.pathname !== '/manage-conversations') ||
    (location.pathname === '/conversations' && location.search.includes('chat=admin'));

  const shouldHideBottomNav = Boolean(hideBottomNav || isChatRoomRoute || overrideHideBottomNav);
  const isFixedChatShell = Boolean(shouldHideBottomNav && !isExamMode);
  const hideAllChrome = Boolean(shouldHideBottomNav || isExamMode);
  const hasBottomNav = !hideAllChrome; // BottomNav shows for ALL roles on mobile (md:hidden) unless hidden
  
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [branding]);

  // Handle mandatory setup for ALL roles (PWA, Notifications)
  const isPWA = useMemo(
    () => typeof window !== 'undefined' && (window.matchMedia('(display-mode: standalone)').matches || Boolean((window.navigator as any).standalone)),
    []
  );
  const { permission } = usePushNotifications();
  const { canInstall, promptInstall } = usePWAInstall();
  const [isInstalling, setIsInstalling] = useState(false);

  const handleNavbarInstall = async () => {
    if (isInstalling) return;
    setIsInstalling(true);
    try {
      const result = await promptInstall();
      if (result === 'accepted') {
        // ✅ احفظ حالة التثبيت حتى لا يظهر الزر مرة أخرى
        try { localStorage.setItem('pwa_installed', '1'); } catch { /* ignore */ }
      }
    } finally {
      setIsInstalling(false);
    }
  };

  // 🔔 استقبال رسالة SYNC_NOTIFICATIONS من الـ Service Worker
  // تُرسَل عند استيقاظ Android من Doze Mode عبر Background Sync
  // → تُعيد جلب عداد الإشعارات وبيانات المحادثات لتحديث الـ badge فوراً
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const handleSWMessage = (event: MessageEvent) => {
      if (event.data?.type === 'SYNC_NOTIFICATIONS') {
        logger.log('[AppLayout] SYNC_NOTIFICATIONS received — refetching unread counts');
        // إعادة جلب عداد الإشعارات غير المقروءة
        queryClient.invalidateQueries({ queryKey: ['notifications-unread-counts'] });
        // إعادة جلب الإشعارات نفسها لو المستخدم في صفحتها
        queryClient.invalidateQueries({ queryKey: ['notifications'] });
      }
    };

    navigator.serviceWorker.addEventListener('message', handleSWMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleSWMessage);
  }, [queryClient]);

  // ✅ FIX: Removed manual prefetch for classes — useAllClasses hook already
  //    handles this with staleTime: 10s and refetchOnMount: true, making
  //    this prefetch redundant and causing duplicate requests on first load.

  // Show a non-blocking toast reminder if user is in browser but already logged in
  // (Reserved for future PWA reminder logic)

  // Quick navigation search
  const allLinks = useMemo(() => {
    const links = [
      { to: '/', label: 'لوحة التحكم' },
      { to: '/students', label: 'الطلاب' },
      { to: '/teachers', label: 'المعلمون' },
      { to: '/parents', label: 'أولياء الأمور' },
      { to: '/classes', label: 'الفصول الدراسية' },
      { to: '/attendance', label: 'سجل الحضور' },
      { to: '/fees', label: 'المصروفات' },
      { to: '/messages', label: 'الرسائل' },
      { to: '/manage-conversations', label: 'مركز الرسائل' },
      { to: '/settings', label: 'الإعدادات' },
    ];
    return links.filter(l => searchQuery && l.label.includes(searchQuery));
  }, [searchQuery]);

  return (
    <div className={cn(
      "w-full font-cairo selection:bg-primary/20 bg-[#F8FAFC]",
      isFixedChatShell ? "h-screen h-[100dvh] overflow-hidden flex flex-col" : "min-h-screen flex flex-col"
    )} dir="rtl">
      {/* Network Offline/Online Status Banner */}
      {!isExamMode && <NetworkStatusBanner />}

      {/* Global Background Sync Indicator & Delay Alert */}
      {!isExamMode && <GlobalSyncIndicator />}

      {/* Dynamic Background Noise/Texture */}
      <div className="fixed inset-0 bg-white opacity-[0.03] pointer-events-none z-0" />

      {/* Mobile Glass Header - Hidden on full-screen chat rooms & active exam */}
      {!hideAllChrome && (
        <div className="lg:hidden h-16 sm:h-20 bg-white/70 backdrop-blur-2xl border-b border-slate-100 sticky top-0 z-[60] shadow-sm flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 no-print">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl flex items-center justify-center text-white shadow-lg overflow-hidden bg-slate-900 shrink-0">
              {schoolBranding.logo && !logoError ? (
                <img
                  src={schoolBranding.logo}
                  alt="School Logo"
                  className="w-full h-full object-contain"
                  onError={() => setLogoError(true)}
                />
              ) : (
                <BookOpen className="w-4 h-4 sm:w-5 sm:h-5" />
              )}
            </div>
            <span className="text-base sm:text-lg font-black tracking-tight text-slate-900 truncate max-w-[150px] sm:max-w-[200px]">{schoolBranding.cleanName}</span>
          </div>
          
          <div className="flex items-center gap-2">
            {/* زر تثبيت التطبيق — يظهر فقط في المتصفح قبل التثبيت */}
            {canInstall && (
              <button
                onClick={handleNavbarInstall}
                disabled={isInstalling}
                title="تثبيت البرنامج على جهازك"
                className="flex items-center gap-1.5 px-3 h-9 sm:h-10 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-[10px] font-black shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 hover:scale-105 active:scale-95 transition-all disabled:opacity-60 shrink-0"
              >
                {isInstalling ? (
                  <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>تثبيت البرنامج</span>
              </button>
            )}

            {/* Notification Bell for Mobile */}
            <div
              onClick={() => navigate('/notifications')}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-white border border-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-900 transition-all cursor-pointer shadow-sm relative active:scale-95 group shrink-0"
            >
              <Bell className="w-4 h-4 sm:w-5 sm:h-5 group-hover:rotate-12 transition-transform" style={{ color: schoolBranding.themeColor || '#1A3C8F' }} />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-3.5 sm:h-4 rounded-full bg-rose-500 text-white text-[8px] font-black flex items-center justify-center px-1 border-2 border-white shadow-lg">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </div>

            {/* Sidebar button - show for admin/superadmin on mobile, hide for teacher/parent who use BottomNav */}
            {(user?.role === 'admin' || user?.isSuperAdmin) && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-2.5 sm:p-3 rounded-2xl bg-white text-slate-900 hover:bg-slate-50 transition-all active:scale-95 border border-slate-100 shadow-sm shrink-0"
              >
                <Menu className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sidebar Overlay (Mobile) */}
      {!isExamMode && sidebarOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-[70] lg:hidden animate-in fade-in duration-300"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Fixed Desktop Sidebar Container */}
      {!isExamMode && (
        <aside className={cn(
          "fixed inset-y-0 right-0 w-72 z-[80] transition-all duration-500 ease-in-out transform shadow-2xl lg:translate-x-0 bg-slate-900 no-print",
          sidebarOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        )}>
          <Sidebar onClose={() => setSidebarOpen(false)} />
        </aside>
      )}

      {/* Global Modals & Prompts */}
      {!isExamMode && <GlobalAnnouncement />}
      {!isExamMode && <PushNotificationPrompt />}

      {/* Main Content Area */}
      <main className={cn(
        "flex flex-col bg-[#F8FAFC] transition-none relative w-full",
        !isExamMode && "lg:mr-72 lg:w-[calc(100%-18rem)]",
        isFixedChatShell ? "h-screen h-[100dvh] overflow-hidden" : "min-h-screen"
      )}>
        {/* Abstract Background Gradients */}
        <div 
          style={{ animationDuration: '10s' }} 
          className="absolute top-[-5%] right-[-5%] w-[60%] h-[60%] bg-indigo-500/10 rounded-full blur-[140px] pointer-events-none animate-pulse" 
        />
        <div 
          style={{ animationDuration: '15s' }}
          className="absolute bottom-[-5%] left-[-5%] w-[50%] h-[50%] bg-violet-500/10 rounded-full blur-[120px] pointer-events-none animate-pulse" 
        />

        {/* Desktop Header Navigation - Hidden on full-screen chat rooms & active exam */}
        {!hideAllChrome && (
          <div className="hidden lg:flex h-16 xl:h-20 items-center justify-between px-8 xl:px-12 relative z-50 sticky top-0 bg-[#F8FAFC]/90 backdrop-blur-2xl border-b border-slate-200/50 shrink-0 no-print">
          <div className="flex items-center gap-4">
            <div className="p-1 px-4 xl:px-5 rounded-full text-[9px] xl:text-[10px] font-black uppercase tracking-[0.2em] border bg-white text-slate-500 border-slate-200 shadow-sm">
              نظام الإدارة الذكي — {schoolBranding.cleanName}
            </div>
          </div>

          <div className="flex items-center gap-4 xl:gap-6">
            <div className="flex items-center gap-2 p-2 rounded-2xl bg-white border border-slate-200 shadow-sm px-4 xl:px-5 h-11 xl:h-12 group focus-within:ring-8 focus-within:ring-indigo-500/5 transition-all relative">
              <Search className="w-3.5 h-3.5 xl:w-4 xl:h-4 text-slate-300 group-focus-within:text-indigo-600 transition-colors" />
              <input
                type="text"
                placeholder="بحث سريع عن الطلاب أو المعلمين..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="bg-transparent border-none text-xs font-bold placeholder:text-slate-300 focus:outline-none w-48 xl:w-64 text-slate-900"
              />

              {/* Search Results Dropdown */}
              {allLinks.length > 0 && (
                <div className="absolute top-full right-0 left-0 mt-2 bg-white rounded-2xl shadow-2xl border border-slate-100 p-2 z-[100] animate-in fade-in slide-in-from-top-2">
                  {allLinks.map(link => (
                    <button
                      key={link.to}
                      onClick={() => {
                        navigate(link.to);
                        setSearchQuery('');
                      }}
                      className="w-full flex items-center justify-between p-3 rounded-xl hover:bg-slate-50 text-right group transition-all"
                    >
                      <span className="text-sm font-bold text-slate-700 group-hover:text-slate-900" style={{ color: schoolBranding.themeColor || '#1A3C8F' }}>{link.label}</span>
                      <ChevronLeft className="w-4 h-4 text-slate-200 group-hover:text-slate-900" style={{ color: schoolBranding.themeColor || '#1A3C8F' }} />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* زر تثبيت البرنامج للديسكتوب — يظهر فقط في المتصفح قبل التثبيت */}
            {canInstall && (
              <button
                onClick={handleNavbarInstall}
                disabled={isInstalling}
                title="تثبيت البرنامج على جهازك"
                className="flex items-center gap-2 px-4 xl:px-5 h-11 xl:h-12 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white text-xs font-black shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 hover:scale-105 active:scale-95 transition-all disabled:opacity-60 shrink-0 animate-in fade-in zoom-in-95 duration-300"
              >
                {isInstalling ? (
                  <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>تثبيت البرنامج</span>
              </button>
            )}

            <div
              onClick={() => navigate('/notifications')}
              className="w-10 h-10 xl:w-12 xl:h-12 rounded-2xl bg-white border border-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-900 transition-all cursor-pointer shadow-sm relative hover:scale-105 active:scale-95 group"
            >
              <Bell className="w-4 h-4 xl:w-5 xl:h-5 group-hover:rotate-12 transition-transform" style={{ color: schoolBranding.themeColor || '#1A3C8F' }} />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-4 xl:h-5 rounded-full bg-rose-500 text-white text-[9px] xl:text-[10px] font-black flex items-center justify-center px-1 border-2 border-white shadow-lg animate-in zoom-in">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </div>

            <div className="h-8 w-px bg-slate-200/50 mx-2" />

            <div className="flex items-center gap-3 p-1.5 pl-5 rounded-2xl bg-slate-900 text-white shadow-xl shadow-indigo-900/10 group cursor-pointer hover:translate-y-[-2px] transition-all h-12">
              <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center border border-white/10 group-hover:bg-white/20 transition-colors">
                <User className="w-4 h-4" />
              </div>
              <span className="text-[10px] font-black uppercase tracking-[0.2em] hidden xl:block">حسابي الشخصي</span>
            </div>
          </div>
        </div>
      )}

        {/* Content Section */}
        <div className={cn(
          "flex-1 w-full relative z-10",
          isFixedChatShell ? "p-0 h-full min-h-0 overflow-hidden flex flex-col" : isExamMode ? "p-0 min-h-screen flex flex-col" : "px-4 sm:px-6 md:px-8 lg:px-10 py-5 sm:py-6"
        )}>
          <Suspense fallback={
            <div className="w-full py-20 flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 border-3 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin" />
              <span className="text-xs font-bold text-slate-400">جاري فتح الصفحة...</span>
            </div>
          }>
            {children || <Outlet context={{ setHideBottomNav: setOverrideHideBottomNav, setIsExamMode }} />}
          </Suspense>
        </div>

        {/* Sticky Footer - Hidden on full-screen chat rooms & active exam */}
        {!hideAllChrome && (
          <footer className={cn(
            "py-6 px-4 sm:px-6 md:px-8 lg:px-10 xl:px-16 relative z-10 border-t border-slate-200/50 bg-[#F8FAFC]/90 backdrop-blur-2xl mt-auto no-print",
            hasBottomNav ? "pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:pb-6" : "pb-8"
          )}>
            <div className="flex flex-col md:flex-row items-center justify-between gap-6 md:gap-8 max-w-[1400px] mx-auto">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center shadow-inner border border-white overflow-hidden">
                  {schoolBranding.logo && !logoError ? (
                    <img src={schoolBranding.logo} alt="Logo" className="w-full h-full object-contain p-2" onError={() => setLogoError(true)} />
                  ) : (
                    <BookOpen className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-black text-slate-900 leading-none mb-1">{schoolBranding.cleanName}</p>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">منصة التعليم المتكاملة</p>
                </div>
              </div>

              <div className="text-center md:text-right">
                <p className="text-sm font-black text-slate-900 border-b-2 border-indigo-500/20 pb-1 inline-block"> تطوير: عبدالرحمن سيد فوزي </p>
                <p className="text-[10px] font-bold text-slate-300 tracking-[0.3em] mt-3"> جميع الحقوق محفوظة © {new Date().getFullYear()} </p>
              </div>
            </div>
          </footer>
        )}
      </main>
      
      {hasBottomNav && <BottomNav />}
    </div>
  );
}
