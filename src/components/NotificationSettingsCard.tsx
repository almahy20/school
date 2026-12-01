import * as React from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Bell, BellRing, Send, CheckCircle2,
  AlertTriangle, AlertCircle, Loader2
} from 'lucide-react';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface NotificationSettingsCardProps {
  permission: NotificationPermission;
  isSubscribed: boolean;
  onSubscribe: () => Promise<boolean>;
  onUnsubscribe: () => Promise<void>;
  onTestPush?: () => Promise<void>;
  isTesting?: boolean;
  showTestTool?: boolean;
}

// ─── Browser Detection ───────────────────────────────────────────────────────

function detectBrowser(): 'chrome' | 'safari' | 'firefox' | 'other' {
  const ua = navigator.userAgent;
  if (/Chrome/.test(ua) && !/Edg/.test(ua)) return 'chrome';
  if (/Safari/.test(ua) && !/Chrome/.test(ua)) return 'safari';
  if (/Firefox/.test(ua)) return 'firefox';
  return 'other';
}

// ─── Unblock Instructions per Browser ────────────────────────────────────────

const UNBLOCK_INSTRUCTIONS: Record<ReturnType<typeof detectBrowser>, string> = {
  chrome:
    'افتح إعدادات المتصفح ← الخصوصية والأمان ← إعدادات الموقع ← الإشعارات ← ابحث عن هذا الموقع وأزل الحظر',
  safari:
    'افتح إعدادات Safari ← مواقع الويب ← الإشعارات ← ابحث عن هذا الموقع وغيّر الإذن',
  firefox:
    'انقر على أيقونة القفل في شريط العنوان ← إذونات الاتصال ← الإشعارات ← أزل الحظر',
  other:
    'افتح إعدادات المتصفح وابحث عن إعدادات الإشعارات لهذا الموقع',
};

// ─── Component ───────────────────────────────────────────────────────────────

export function NotificationSettingsCard({
  permission,
  isSubscribed,
  onSubscribe,
  onUnsubscribe,
  onTestPush,
  isTesting = false,
  showTestTool = false,
}: NotificationSettingsCardProps) {
  const [loading, setLoading] = React.useState(false);

  const handleSubscribe = async () => {
    setLoading(true);
    try {
      await onSubscribe();
    } finally {
      setLoading(false);
    }
  };

  const handleUnsubscribe = async () => {
    setLoading(true);
    try {
      await onUnsubscribe();
    } finally {
      setLoading(false);
    }
  };

  // ── State: granted + subscribed ──────────────────────────────────────────
  if (permission === 'granted' && isSubscribed) {
    return (
      <Card className="border border-slate-100 dark:border-slate-800 shadow-sm rounded-2xl sm:rounded-3xl overflow-hidden bg-white dark:bg-slate-900">
        <CardHeader className="p-5 sm:p-6 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <BellRing className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-black text-slate-900 dark:text-white">إشعارات الجوال والنظام</CardTitle>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
                  جهازك متصل ومسجل لاستقبال التنبيهات الفورية
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 border-emerald-500/30 px-3 py-1 text-xs font-bold gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                مفعّلة
              </Badge>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleUnsubscribe}
                disabled={loading || isTesting}
                className="text-xs text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/20 rounded-xl"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'تعطيل'}
              </Button>
            </div>
          </div>
        </CardHeader>

        {showTestTool && onTestPush && (
          <CardContent className="px-5 sm:px-6 pb-5 pt-0">
            <Button
              variant="outline"
              size="sm"
              onClick={onTestPush}
              disabled={loading || isTesting}
              className="h-9 px-4 rounded-xl text-xs font-bold gap-2"
            >
              {isTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              إرسال إشعار تجريبي
            </Button>
          </CardContent>
        )}
      </Card>
    );
  }

  // ── State: granted + not subscribed ─────────────────────────────────────
  if (permission === 'granted' && !isSubscribed) {
    return (
      <Card className="border border-amber-200/80 dark:border-amber-900/40 rounded-2xl sm:rounded-3xl bg-amber-50/40 dark:bg-amber-950/10 shadow-sm">
        <CardHeader className="p-5 sm:p-6 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base font-black text-slate-900 dark:text-white">إشعارات الجوال</CardTitle>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">إذن الإشعارات ممنوح لكن الجهاز غير مسجل حالياً</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-5 sm:px-6 pb-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-1">
          <Badge variant="secondary" className="bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 font-bold">
            يلزم إعادة التسجيل
          </Badge>
          <Button
            size="sm"
            onClick={handleSubscribe}
            disabled={loading}
            className="w-full sm:w-auto h-10 px-5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs gap-2 cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
            تفعيل وتسجيل الجهاز
          </Button>
        </CardContent>
      </Card>
    );
  }

  // ── State: denied ────────────────────────────────────────────────────────
  if (permission === 'denied') {
    const browser = detectBrowser();
    const instructions = UNBLOCK_INSTRUCTIONS[browser];

    return (
      <Card className="border border-rose-200 dark:border-rose-900/40 rounded-2xl sm:rounded-3xl bg-rose-50/30 dark:bg-rose-950/10 shadow-sm">
        <CardHeader className="p-5 sm:p-6 pb-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-500/10 text-rose-600 flex items-center justify-center shrink-0">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-base font-black text-slate-900 dark:text-white">إشعارات الجوال محظورة</CardTitle>
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium mt-0.5">تم حظر إذن الإشعارات من إعدادات المتصفح</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="px-5 sm:px-6 pb-5 pt-1">
          <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-900/30 text-xs text-slate-600 dark:text-slate-400 leading-relaxed" dir="rtl">
            <p className="font-bold text-slate-800 dark:text-slate-200 mb-1">خطوات فك الحظر:</p>
            {instructions}
          </div>
        </CardContent>
      </Card>
    );
  }

  // ── State: default (permission not yet requested) ────────────────────────
  return (
    <Card className="border border-slate-100 dark:border-slate-800 rounded-2xl sm:rounded-3xl bg-white dark:bg-slate-900 shadow-sm">
      <CardHeader className="p-5 sm:p-6 pb-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/30 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <CardTitle className="text-base font-black text-slate-900 dark:text-white">إشعارات الجوال والنظام</CardTitle>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">احصل على تنبيهات فورية عن الدرجات، الحضور، والإعلانات</p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-5 sm:px-6 pb-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-1">
        <Badge variant="outline" className="text-slate-500 border-slate-200 font-bold">
          غير مفعّلة على هذا الجهاز
        </Badge>
        <Button
          size="sm"
          onClick={handleSubscribe}
          disabled={loading}
          className="w-full sm:w-auto h-10 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-2 cursor-pointer"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
          تفعيل الإشعارات الآن
        </Button>
      </CardContent>
    </Card>
  );
}

export default NotificationSettingsCard;
