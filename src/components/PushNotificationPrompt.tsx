import { useState, useEffect } from 'react';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import { Bell, X, ShieldCheck, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { IOSPwaGuideModal } from '@/components/IOSPwaGuideModal';
import { AndroidBatteryGuideSheet } from '@/components/AndroidBatteryGuideSheet';

const SNOOZE_KEY = 'push_prompt_snoozed_until_v1';
const LEGACY_DISMISS_KEY = 'push_prompt_dismissed_v1';
const SNOOZE_DURATION_MS = 24 * 60 * 60 * 1000; // Re-remind unregistered users after 24h

export default function PushNotificationPrompt() {
  const { user } = useAuth();
  const { permission, isSubscribed, subscribeToNotifications, showIOSGuide, setShowIOSGuide, showBatteryGuide, dismissBatteryGuide } = usePushNotifications();
  const [isVisible, setIsVisible] = useState(false);
  const [isSnoozed, setIsSnoozed] = useState(false);

  useEffect(() => {
    // Clear legacy permanent dismiss so previously dismissed users get reminded cleanly
    try {
      localStorage.removeItem(LEGACY_DISMISS_KEY);
      const snoozedUntil = Number(localStorage.getItem(SNOOZE_KEY) || 0);
      if (snoozedUntil && Date.now() < snoozedUntil) {
        setIsSnoozed(true);
      } else {
        setIsSnoozed(false);
      }
    } catch {
      setIsSnoozed(false);
    }
  }, [user?.id]);

  useEffect(() => {
    // Show prompt on every open for ANY logged-in user whose device is NOT verified as subscribed in DB
    // (covers both permission === 'default' and permission === 'granted' with a missing/lost DB subscription).
    if (
      user &&
      !isSubscribed &&
      permission !== 'denied' &&
      !isSnoozed &&
      typeof window !== 'undefined' &&
      'Notification' in window
    ) {
      const timer = setTimeout(() => {
        setIsVisible(true);
      }, 2000);
      return () => clearTimeout(timer);
    }
    setIsVisible(false);
  }, [user, permission, isSubscribed, isSnoozed]);

  const handleSubscribe = async () => {
    const success = await subscribeToNotifications();
    if (success) {
      try { localStorage.removeItem(SNOOZE_KEY); } catch { /* ignore */ }
      setIsVisible(false);
    }
  };

  const handleDismiss = () => {
    setIsVisible(false);
    setIsSnoozed(true);
    try {
      localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_DURATION_MS));
    } catch {
      // ignore storage errors
    }
  };

  if (!isVisible) return null;

  return (
    <>
      <IOSPwaGuideModal open={showIOSGuide} onClose={() => setShowIOSGuide(false)} />
      <AndroidBatteryGuideSheet open={showBatteryGuide} onDismiss={dismissBatteryGuide} />
      <div className="fixed bottom-24 left-4 right-4 md:left-auto md:right-10 md:w-[400px] z-[100] animate-in fade-in slide-in-from-bottom-10 duration-500" dir="rtl">
      <div className="bg-slate-900 border border-slate-800 rounded-[32px] p-6 shadow-2xl shadow-indigo-500/20 relative overflow-hidden group">
        {/* Decorative elements */}
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-indigo-500 via-violet-500 to-indigo-500" />
        <div className="absolute -top-10 -left-10 w-32 h-32 bg-indigo-500/10 rounded-full blur-3xl group-hover:bg-indigo-500/20 transition-all duration-700" />
        
        <button 
          onClick={handleDismiss}
          className="absolute top-4 left-4 text-slate-500 hover:text-white transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex gap-5 items-start relative z-10">
          <div className="w-14 h-14 rounded-2xl bg-indigo-500 flex items-center justify-center text-white shrink-0 shadow-lg shadow-indigo-500/40 animate-bounce-slow">
            <Bell className="w-7 h-7" />
          </div>
          
          <div className="space-y-2">
            <h3 className="text-lg font-black text-white tracking-tight flex items-center gap-2">
              تفعيل التنبيهات الفورية
              <Zap className="w-3 h-3 text-amber-400 fill-amber-400" />
            </h3>
            <p className="text-xs font-medium text-slate-400 leading-relaxed">
              ابقَ على اطلاع دائم بآخر المستجدات، الدرجات، والرسائل فور وصولها حتى والتطبيق مغلق.
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-3 relative z-10">
          <Button 
            onClick={handleSubscribe}
            className="flex-1 h-12 rounded-xl bg-white text-slate-900 font-black hover:bg-slate-100 transition-all shadow-xl active:scale-95"
          >
            تفعيل الآن
          </Button>
          <button 
            onClick={handleDismiss}
            className="px-6 h-12 rounded-xl bg-slate-800 text-slate-400 font-bold text-xs hover:bg-slate-700 transition-all"
          >
            ليس الآن
          </button>
        </div>

        <div className="mt-4 flex items-center gap-2 text-[10px] text-slate-500 font-medium">
          <ShieldCheck className="w-3 h-3" />
          <span>يمكنك تغيير هذا الإعداد لاحقاً من الإعدادات.</span>
        </div>
      </div>
    </div>
    </>
  );
}
