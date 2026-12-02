import { useState } from 'react';
import {
  Clock, Bell, Smartphone, Shield, Key, EyeOff, Eye,
  Trash2, ShieldCheck, Ban, CheckCircle, Send, Loader2,
  ArrowRight, Edit2, Mail, Phone, Copy, Calendar, Info
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { AccountActivityStats } from '@/hooks/queries/useAccountActivity';
import { formatLastSeenInfo, pickLatestTimestamp } from '@/utils/accountActivity';

// ─── Consistent Detail Header (Parents & Teachers) ────────────────────────────

interface AccountDetailHeaderProps {
  name: string;
  roleLabel: string;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  accentClass?: string;
  avatarFallback?: string;
  onBack: () => void;
  backTitle: string;
  onEdit?: () => void;
  onSendMessage?: () => void;
  messageButtonLabel?: string;
}

export function AccountDetailHeader({
  name,
  roleLabel,
  approvalStatus,
  accentClass = 'from-slate-900 via-slate-800 to-slate-900',
  avatarFallback,
  onBack,
  backTitle,
  onEdit,
  onSendMessage,
  messageButtonLabel = 'إرسال رسالة تنبيه',
}: AccountDetailHeaderProps) {
  const statusConfig =
    approvalStatus === 'rejected'
      ? { label: 'حساب موقوف', badgeClass: 'bg-rose-500/20 text-rose-200 border-rose-400/30' }
      : approvalStatus === 'pending'
        ? { label: 'قيد المراجعة', badgeClass: 'bg-amber-500/20 text-amber-200 border-amber-400/30' }
        : { label: 'حساب معتمد', badgeClass: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' };

  return (
    <header
      className={cn(
        'bg-gradient-to-l border border-white/10 shadow-xl p-5 sm:p-6 rounded-3xl flex flex-col sm:flex-row sm:items-center justify-between gap-4',
        accentClass,
      )}
    >
      <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={onBack}
          className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
          title={backTitle}
        >
          <ArrowRight className="w-5 h-5" />
        </button>

        <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/15 border border-white/20 text-white flex items-center justify-center shrink-0 font-black text-xl">
          {avatarFallback || name?.[0] || 'م'}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <h1 className="text-lg sm:text-2xl font-black text-white leading-snug break-words">
            {name}
          </h1>
          <div className="flex items-center gap-2 flex-wrap">
            <Badge className={cn('border font-bold text-[11px] px-2.5 py-0.5 rounded-full', statusConfig.badgeClass)}>
              {statusConfig.label}
            </Badge>
            <span className="text-[11px] font-bold text-white/60">{roleLabel}</span>
          </div>
        </div>
      </div>

      {(onEdit || onSendMessage) && (
        <div className="flex items-center gap-2.5 flex-wrap sm:shrink-0 w-full sm:w-auto">
          {onEdit && (
            <Button
              type="button"
              onClick={onEdit}
              variant="secondary"
              className="flex-1 sm:flex-initial h-11 sm:h-10 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white border border-white/15 font-bold text-xs gap-2"
            >
              <Edit2 className="w-3.5 h-3.5" />
              تعديل البيانات
            </Button>
          )}
          {onSendMessage && (
            <Button
              type="button"
              onClick={onSendMessage}
              className="flex-1 sm:flex-initial h-11 sm:h-10 px-4 rounded-xl bg-white text-slate-900 hover:bg-slate-100 font-black text-xs gap-2"
            >
              <Mail className="w-3.5 h-3.5 text-indigo-600" />
              {messageButtonLabel}
            </Button>
          )}
        </div>
      )}
    </header>
  );
}

// ─── Consistent Basic Info & Contact Card ─────────────────────────────────────

interface AccountBasicInfoCardProps {
  phone?: string | null;
  createdAt?: string | null;
  onCopyPhone?: () => void;
}

export function AccountBasicInfoCard({ phone, createdAt, onCopyPhone }: AccountBasicInfoCardProps) {
  const formattedCreatedAt = createdAt
    ? new Date(createdAt).toLocaleDateString('ar-EG', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
    : 'غير محدد';

  return (
    <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4" dir="rtl">
      <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
        <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
          <Info className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-base font-black text-slate-900">البيانات الأساسية والتواصل</h2>
          <p className="text-[11px] font-bold text-slate-400">بيانات الحساب والتواصل المباشر</p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-400">رقم الهاتف</p>
            <p className="text-sm font-black text-slate-900 mt-1" dir="ltr">
              {phone || 'غير مسجل'}
            </p>
          </div>
          {phone && (
            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={`tel:${phone}`}
                title="اتصال هاتفي"
                className="w-9 h-9 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/70 flex items-center justify-center transition-colors"
              >
                <Phone className="w-4 h-4" />
              </a>
              {onCopyPhone && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={onCopyPhone}
                  className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-indigo-600"
                  title="نسخ الرقم"
                >
                  <Copy className="w-4 h-4" />
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-indigo-600 shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400">تاريخ التسجيل</p>
            <p className="text-sm font-black text-slate-900 mt-0.5">{formattedCreatedAt}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

// ─── Account Activity Card ────────────────────────────────────────────────────

interface AccountActivityCardProps {
  lastSeen?: string | null;
  stats?: AccountActivityStats;
  isLoading?: boolean;
}

export function AccountActivityCard({ lastSeen, stats, isLoading }: AccountActivityCardProps) {
  const effectiveLastSeen = pickLatestTimestamp(
    lastSeen,
    stats?.effectiveActivityAt,
    stats?.lastSignInAt,
  );
  const seenInfo = formatLastSeenInfo(effectiveLastSeen);
  const total = stats?.totalNotifications ?? 0;
  const read = stats?.readNotifications ?? 0;
  const readPct = total > 0 ? Math.round((read / total) * 100) : 0;
  const pushCount = stats?.pushDevicesCount ?? 0;

  return (
    <section className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-100 shadow-sm space-y-4" dir="rtl">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center text-blue-600 shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">نشاط الحساب</h2>
            <p className="text-[11px] font-bold text-slate-400">آخر ظهور وتفاعل الإشعارات</p>
          </div>
        </div>

        <Badge
          className={cn(
            'border-none font-black text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1.5 shrink-0',
            seenInfo.isOnlineNow
              ? 'bg-emerald-50 text-emerald-700'
              : seenInfo.isActiveToday
                ? 'bg-blue-50 text-blue-700'
                : 'bg-slate-100 text-slate-500',
          )}
        >
          <span
            className={cn(
              'w-1.5 h-1.5 rounded-full',
              seenInfo.isOnlineNow
                ? 'bg-emerald-500 animate-pulse'
                : seenInfo.isActiveToday
                  ? 'bg-blue-500'
                  : 'bg-slate-400',
            )}
          />
          {isLoading && !effectiveLastSeen ? 'جاري الفحص...' : seenInfo.label}
        </Badge>
      </div>

      {/* Last Seen & Registered Push Devices */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
          <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-blue-500" />
            آخر نشاط مسجل
          </p>
          <p className="text-xs sm:text-sm font-black text-slate-900">
            {isLoading && !effectiveLastSeen ? 'جاري التحميل...' : seenInfo.exactDate}
          </p>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
          <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5 text-indigo-500" />
            إشعارات الهاتف
          </p>
          <p className={cn('text-xs sm:text-sm font-black', pushCount > 0 ? 'text-emerald-700' : 'text-amber-600')}>
            {isLoading ? '...' : pushCount > 0 ? `مفعّلة (${pushCount} جهاز)` : 'غير مفعّلة بعد'}
          </p>
        </div>
      </div>

      {/* Notifications Metrics */}
      <div className="p-4 rounded-2xl bg-slate-50/70 border border-slate-100 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-black text-slate-700 flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-indigo-500" />
            تفاعل الإشعارات
          </span>
          {stats?.lastNotificationAt && (
            <span className="text-[10px] font-bold text-slate-400">
              آخر تنبيه:{' '}
              {new Date(stats.lastNotificationAt).toLocaleDateString('ar-EG', {
                month: 'short',
                day: 'numeric',
              })}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="bg-white rounded-xl p-2.5 border border-slate-100">
            <p className="text-[10px] font-bold text-slate-400 flex items-center justify-center gap-1">
              <Send className="w-3 h-3 text-amber-500" /> المرسل
            </p>
            <p className="text-base font-black text-slate-900 mt-0.5">{isLoading ? '—' : total}</p>
          </div>
          <div className="bg-white rounded-xl p-2.5 border border-slate-100">
            <p className="text-[10px] font-bold text-slate-400 flex items-center justify-center gap-1">
              <CheckCircle className="w-3 h-3 text-emerald-500" /> المقروء
            </p>
            <p className="text-base font-black text-slate-900 mt-0.5">{isLoading ? '—' : read}</p>
          </div>
          <div className="bg-white rounded-xl p-2.5 border border-slate-100">
            <p className="text-[10px] font-bold text-slate-400">الاستجابة</p>
            <p className="text-base font-black text-indigo-600 mt-0.5">{isLoading ? '—' : `${readPct}%`}</p>
          </div>
        </div>

        {total > 0 && (
          <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
            <div
              className="h-full bg-gradient-to-l from-indigo-500 to-emerald-500 rounded-full transition-all duration-500"
              style={{ width: `${readPct}%` }}
            />
          </div>
        )}
      </div>
    </section>
  );
}

// ─── Account Governance Card ──────────────────────────────────────────────────

interface AccountGovernanceCardProps {
  roleLabel: string;
  accountName: string;
  approvalStatus: 'approved' | 'pending' | 'rejected';
  onToggleStatus?: (nextStatus: 'approved' | 'rejected') => Promise<void>;
  statusPending?: boolean;
  onResetPassword: (password: string) => Promise<void>;
  resetPending?: boolean;
  onDeleteAccount: () => Promise<void>;
  deletePending?: boolean;
}

export function AccountGovernanceCard({
  roleLabel,
  accountName,
  approvalStatus,
  onToggleStatus,
  statusPending,
  onResetPassword,
  resetPending,
  onDeleteAccount,
  deletePending,
}: AccountGovernanceCardProps) {
  const [showPasswordBox, setShowPasswordBox] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [showChars, setShowChars] = useState(true);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const isSuspended = approvalStatus === 'rejected';
  const isPending = approvalStatus === 'pending';

  const handlePasswordSubmit = async () => {
    if (!newPassword.trim() || newPassword.trim().length < 6) return;
    await onResetPassword(newPassword.trim());
    setNewPassword('');
    setShowPasswordBox(false);
  };

  return (
    <>
      <section className="bg-slate-900 text-white rounded-3xl p-5 sm:p-6 shadow-lg space-y-4" dir="rtl">
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-white shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white">حوكمة الحساب</h2>
              <p className="text-[11px] font-bold text-white/50">الصلاحيات والأمان والوصول</p>
            </div>
          </div>

          <Badge
            className={cn(
              'border-none font-black text-[10px] px-2.5 py-1 rounded-full',
              isSuspended
                ? 'bg-rose-500/20 text-rose-300'
                : isPending
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-emerald-500/20 text-emerald-300',
            )}
          >
            {isSuspended ? 'حساب موقوف' : isPending ? 'قيد المراجعة' : 'حساب نشط'}
          </Badge>
        </div>

        {/* Account Access / Suspension Control */}
        {onToggleStatus && (
          <div className="p-4 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-black text-white">صلاحية الدخول للتطبيق</p>
              <p className="text-[11px] font-medium text-white/55 mt-0.5">
                {isSuspended
                  ? `الحساب موقوف حالياً ولا يمكن لـ${roleLabel} استخدامه`
                  : `يستطيع ${roleLabel} الدخول واستخدام التطبيق بشكل طبيعي`}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              disabled={statusPending}
              onClick={() => onToggleStatus(isSuspended || isPending ? 'approved' : 'rejected')}
              className={cn(
                'h-9 px-3.5 rounded-xl text-xs font-black shrink-0 gap-1.5',
                isSuspended || isPending
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-400/20',
              )}
            >
              {statusPending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isSuspended || isPending ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  تفعيل الحساب
                </>
              ) : (
                <>
                  <Ban className="w-3.5 h-3.5" />
                  إيقاف مؤقت
                </>
              )}
            </Button>
          </div>
        )}

        {/* Password Reset */}
        <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-indigo-400" />
              كلمة المرور
            </span>
            {!showPasswordBox && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setShowPasswordBox(true)}
                className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold"
              >
                إعادة تعيين
              </Button>
            )}
          </div>

          {showPasswordBox && (
            <div className="space-y-2.5 pt-1">
              <div className="relative">
                <input
                  type={showChars ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="كلمة المرور الجديدة (6 أحرف على الأقل)"
                  className="w-full h-10 pr-3 pl-10 rounded-xl bg-white/10 border border-white/15 text-white placeholder:text-white/40 text-xs font-bold focus:outline-none focus:border-indigo-400"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowChars((v) => !v)}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center text-white/60"
                >
                  {showChars ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={handlePasswordSubmit}
                  disabled={newPassword.trim().length < 6 || resetPending}
                  className="flex-1 h-10 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-black"
                >
                  {resetPending ? 'جاري التحديث...' : 'حفظ كلمة المرور'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setShowPasswordBox(false);
                    setNewPassword('');
                  }}
                  className="h-10 px-3.5 rounded-xl text-white/60 hover:text-white hover:bg-white/10 text-xs font-bold"
                >
                  إلغاء
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Single Permanent Delete Control */}
        <div className="pt-2 border-t border-white/10">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setConfirmDeleteOpen(true)}
            disabled={deletePending}
            className="w-full h-11 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/20 font-black text-xs gap-2"
          >
            <Trash2 className="w-4 h-4" />
            {deletePending ? 'جاري الحذف...' : 'حذف الحساب نهائياً'}
          </Button>
        </div>
      </section>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent dir="rtl" className="rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-black">حذف حساب {roleLabel} نهائياً</AlertDialogTitle>
            <AlertDialogDescription className="font-medium text-slate-600">
              هل أنت متأكد من حذف حساب <strong>{accountName}</strong> نهائياً؟ سيتم سحب جميع الصلاحيات ولن يتمكن من الدخول مرة أخرى ولا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel className="rounded-xl font-bold">إلغاء</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-black"
              onClick={async () => {
                await onDeleteAccount();
                setConfirmDeleteOpen(false);
              }}
            >
              {deletePending ? 'جاري الحذف...' : 'تأكيد الحذف النهائي'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
