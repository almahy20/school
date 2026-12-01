import { useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useToast } from '@/components/ui/use-toast';
import {
  ArrowRight, User, Phone, Users, Info, Mail,
  ChevronLeft, CreditCard, Edit2, Copy, Send, Loader2, Calendar
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  useParent,
  useParentChildrenBasic,
  useParentAction,
  useUpdateParent,
  useDeleteParent,
  useAccountActivityStats,
  useParentFinancialSummary,
  useSendMessage,
} from '@/hooks/queries';
import { getAuthToken } from '@/utils/getAuthToken';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { formatLastSeenInfo } from '@/utils/accountActivity';
import { AccountActivityCard, AccountGovernanceCard } from '@/components/AccountGovernancePanel';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export default function ParentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [resettingPassword, setResettingPassword] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageText, setMessageText] = useState('');

  const { data: parent, isLoading: parentLoading, error: parentError, refetch: refetchParent } = useParent(id);
  const parentPhone = parent === undefined ? undefined : (parent?.phone ?? null);
  const { data: children = [] } = useParentChildrenBasic(id, parentPhone);

  const childIds = useMemo(() => (children as any[]).map((c) => c.id).filter(Boolean), [children]);
  const { data: activityStats, isLoading: activityLoading, refetch: refetchActivity } = useAccountActivityStats(id);
  const { data: financialSummary } = useParentFinancialSummary(childIds);

  const actionMutation = useParentAction();
  const updateParentMutation = useUpdateParent();
  const deleteParentMutation = useDeleteParent();
  const sendMessageMutation = useSendMessage();

  const seenInfo = formatLastSeenInfo(parent?.last_seen);
  const approvalStatus = activityStats?.approvalStatus || (parent?.approval_status as any) || 'approved';

  const openEditDialog = () => {
    setEditName(parent?.full_name || '');
    setEditPhone(parent?.phone || '');
    setShowEditModal(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !editName.trim()) return;
    try {
      await updateParentMutation.mutateAsync({
        id,
        full_name: editName.trim(),
        phone: editPhone.trim(),
      });
      setShowEditModal(false);
      refetchParent();
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message || 'فشل تحديث البيانات', variant: 'destructive' });
    }
  };

  const handleToggleStatus = async (nextStatus: 'approved' | 'rejected') => {
    if (!id) return;
    try {
      await actionMutation.mutateAsync({ userId: id, status: nextStatus });
      refetchActivity();
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message, variant: 'destructive' });
    }
  };

  const handleResetPassword = async (password: string) => {
    if (!id) return;
    try {
      setResettingPassword(true);
      const token = await getAuthToken();
      const { data: result, error } = await supabase.functions.invoke('admin-users', {
        body: { action: 'reset_password', userId: id, data: { password } },
        headers: { Authorization: `Bearer ${token}` },
      });

      if (error) throw new Error(error.message || 'فشل في تغيير كلمة المرور');
      if (!result?.success) throw new Error(result?.error || 'فشل في تغيير كلمة المرور');

      toast({ title: 'تم بنجاح', description: 'تم تحديث كلمة مرور ولي الأمر بنجاح.' });
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message || 'فشل في تغيير كلمة المرور', variant: 'destructive' });
      throw err;
    } finally {
      setResettingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!id) return;
    try {
      await deleteParentMutation.mutateAsync(id);
      toast({ title: 'تم الحذف بنجاح', description: 'تمت إزالة حساب ولي الأمر نهائياً.' });
      navigate('/parents');
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message || 'فشل الحذف', variant: 'destructive' });
    }
  };

  const handleSendQuickMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !messageText.trim()) return;
    try {
      await sendMessageMutation.mutateAsync({
        targets: [id],
        content: messageText.trim(),
      });
      toast({ title: 'تم الإرسال', description: 'تم إرسال رسالة التنبيه لولي الأمر بنجاح.' });
      setMessageText('');
      setShowMessageModal(false);
      refetchActivity();
    } catch (err: any) {
      toast({ title: 'خطأ في الإرسال', description: err.message, variant: 'destructive' });
    }
  };

  const handleCopyPhone = () => {
    if (!parent?.phone) return;
    navigator.clipboard.writeText(parent.phone);
    toast({ title: 'تم النسخ', description: 'تم نسخ رقم الهاتف للحافظة' });
  };

  return (
    <>
      <div className="flex flex-col gap-6 max-w-[1400px] mx-auto text-right pb-24 md:pb-12 animate-in fade-in duration-500 px-3 sm:px-0" dir="rtl">
        <QueryStateHandler
          loading={parentLoading && !parent}
          error={parentError}
          data={parent}
          onRetry={refetchParent}
          loadingMessage="جاري تحميل ملف ولي الأمر..."
        >
          {/* Clean Header Banner */}
          <header className="bg-gradient-to-l from-slate-900 via-slate-800 to-slate-900 border border-white/10 shadow-xl p-5 sm:p-7 rounded-3xl flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <button
                onClick={() => navigate('/parents')}
                className="w-11 h-11 rounded-2xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                title="العودة لقائمة أولياء الأمور"
              >
                <ArrowRight className="w-5 h-5" />
              </button>

              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-400 text-white flex items-center justify-center shadow-lg shrink-0 font-black text-2xl">
                {parent?.full_name?.[0] || <User className="w-7 h-7" />}
              </div>

              <div className="min-w-0 space-y-1.5">
                <h1 className="text-xl sm:text-2xl font-black text-white truncate">
                  {parent?.full_name || 'ولي أمر'}
                </h1>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge
                    className={cn(
                      'border-none font-bold text-[11px] px-2.5 py-0.5 rounded-full',
                      approvalStatus === 'rejected'
                        ? 'bg-rose-500/20 text-rose-300'
                        : approvalStatus === 'pending'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300',
                    )}
                  >
                    {approvalStatus === 'rejected'
                      ? 'حساب موقوف'
                      : approvalStatus === 'pending'
                        ? 'قيد المراجعة'
                        : 'حساب معتمد'}
                  </Badge>
                  <Badge className="bg-white/10 text-white/80 border-none font-bold text-[11px] px-2.5 py-0.5 rounded-full">
                    {seenInfo.label}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {parent?.phone && (
                <a
                  href={`tel:${parent.phone}`}
                  className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center gap-2 transition-colors"
                >
                  <Phone className="w-4 h-4 text-emerald-400" />
                  <span dir="ltr">{parent.phone}</span>
                </a>
              )}
              <Button
                onClick={openEditDialog}
                variant="secondary"
                className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white border-none font-bold text-xs gap-2"
              >
                <Edit2 className="w-4 h-4" />
                تعديل البيانات
              </Button>
              <Button
                onClick={() => setShowMessageModal(true)}
                className="h-11 px-5 rounded-xl bg-white text-slate-900 hover:bg-slate-100 font-black text-xs gap-2"
              >
                <Mail className="w-4 h-4 text-amber-600" />
                إرسال رسالة تنبيه
              </Button>
            </div>
          </header>

          {/* Structured 2-Column Content */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Main Column */}
            <div className="lg:col-span-7 space-y-6">
              {/* Contact & Profile Card */}
              <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
                      <Info className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">البيانات الأساسية والتواصل</h2>
                      <p className="text-[11px] font-bold text-slate-400">معلومات الحساب المسجلة</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black text-slate-400">رقم الهاتف</p>
                      <p className="text-sm font-black text-slate-900 mt-0.5" dir="ltr">
                        {parent?.phone || 'غير مسجل'}
                      </p>
                    </div>
                    {parent?.phone && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={handleCopyPhone}
                        className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-indigo-600 shrink-0"
                        title="نسخ الرقم"
                      >
                        <Copy className="w-4 h-4" />
                      </Button>
                    )}
                  </div>

                  <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center gap-3">
                    <Calendar className="w-5 h-5 text-indigo-500 shrink-0" />
                    <div>
                      <p className="text-[10px] font-black text-slate-400">تاريخ التسجيل</p>
                      <p className="text-sm font-black text-slate-900 mt-0.5">
                        {parent?.created_at
                          ? new Date(parent.created_at).toLocaleDateString('ar-EG', {
                              year: 'numeric',
                              month: 'long',
                              day: 'numeric',
                            })
                          : 'غير محدد'}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* Children & Curriculum */}
              <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">الأبناء المسجلون</h2>
                      <p className="text-[11px] font-bold text-slate-400">إجمالي التابعين: {children.length} طلاب</p>
                    </div>
                  </div>
                </div>

                {children.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-black text-slate-500">لا يوجد أبناء مرتبطون بهذا الحساب</p>
                    <p className="text-xs text-slate-400 mt-1">يمكنك ربط الطلاب بهذا الحساب عبر رقم الهاتف من صفحة الطلاب.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {(children as any[]).map((c) => (
                      <div
                        key={c.id}
                        onClick={() => navigate(`/students/${c.id}`)}
                        className="p-4 rounded-2xl bg-slate-50/70 border border-slate-100 hover:bg-white hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer flex flex-col gap-3 group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-indigo-600 shrink-0 group-hover:bg-slate-900 group-hover:text-white transition-colors">
                              <User className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-black text-slate-900 truncate group-hover:text-indigo-600">
                                {c.name}
                              </h3>
                              <Badge className="bg-indigo-50 text-indigo-700 border-none text-[10px] font-bold mt-0.5">
                                {c.class_name || 'بدون فصل'}
                              </Badge>
                            </div>
                          </div>
                          <ChevronLeft className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 shrink-0" />
                        </div>

                        {c.curriculum && (
                          <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-1">
                            {c.curriculum.subjects.slice(0, 3).map((sub: any, idx: number) => (
                              <span
                                key={idx}
                                className="text-[10px] font-bold text-slate-600 px-2 py-0.5 rounded-lg bg-white border border-slate-100"
                              >
                                {sub.subject_name}
                              </span>
                            ))}
                            {c.curriculum.subjects.length > 3 && (
                              <span className="text-[10px] font-bold text-indigo-500 px-1.5 py-0.5">
                                +{c.curriculum.subjects.length - 3}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Real Financial Summary */}
              <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                      <CreditCard className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">الوضع المالي للأسرة</h2>
                      <p className="text-[11px] font-bold text-slate-400">محسوب تلقائياً من رسوم الأبناء</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/fees')}
                    className="h-9 rounded-xl text-xs font-black gap-1"
                  >
                    إدارة المصروفات
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Button>
                </div>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
                    <p className="text-[10px] font-bold text-slate-400">الإجمالي المطلوب</p>
                    <p className="text-base font-black text-slate-900 mt-1">
                      {(financialSummary?.totalDue || 0).toLocaleString('ar-EG')}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-100">
                    <p className="text-[10px] font-bold text-emerald-700">المدفوع</p>
                    <p className="text-base font-black text-emerald-800 mt-1">
                      {(financialSummary?.totalPaid || 0).toLocaleString('ar-EG')}
                    </p>
                  </div>
                  <div className={cn(
                    'p-3.5 rounded-2xl border',
                    (financialSummary?.remaining || 0) > 0
                      ? 'bg-rose-50/70 border-rose-100'
                      : 'bg-slate-50 border-slate-100',
                  )}>
                    <p className="text-[10px] font-bold text-slate-500">المتبقي</p>
                    <p className={cn(
                      'text-base font-black mt-1',
                      (financialSummary?.remaining || 0) > 0 ? 'text-rose-700' : 'text-slate-900',
                    )}>
                      {(financialSummary?.remaining || 0).toLocaleString('ar-EG')}
                    </p>
                  </div>
                </div>
              </section>
            </div>

            {/* Sidebar: Live Activity + Clean Governance */}
            <div className="lg:col-span-5 space-y-6">
              <AccountActivityCard
                lastSeen={parent?.last_seen}
                stats={activityStats}
                isLoading={activityLoading}
              />

              <AccountGovernanceCard
                roleLabel="ولي الأمر"
                accountName={parent?.full_name || 'ولي الأمر'}
                approvalStatus={approvalStatus}
                onToggleStatus={handleToggleStatus}
                statusPending={actionMutation.isPending}
                onResetPassword={handleResetPassword}
                resetPending={resettingPassword}
                onDeleteAccount={handleDeleteAccount}
                deletePending={deleteParentMutation.isPending}
              />
            </div>
          </div>
        </QueryStateHandler>
      </div>

      {/* Edit Profile Modal */}
      <Dialog open={showEditModal} onOpenChange={setShowEditModal}>
        <DialogContent dir="rtl" className="rounded-3xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black">تعديل بيانات ولي الأمر</DialogTitle>
            <DialogDescription className="text-xs font-bold text-slate-500">
              تحديث الاسم ورقم الهاتف في ملف الحساب
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-600">الاسم الكامل</label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                className="h-11 rounded-xl font-bold"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-600">رقم الهاتف</label>
              <Input
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                dir="ltr"
                className="h-11 rounded-xl font-bold"
              />
            </div>
            <DialogFooter className="gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowEditModal(false)} className="rounded-xl font-bold">
                إلغاء
              </Button>
              <Button type="submit" disabled={updateParentMutation.isPending} className="rounded-xl font-black bg-slate-900">
                {updateParentMutation.isPending ? 'جاري الحفظ...' : 'حفظ التغييرات'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Quick Message Modal */}
      <Dialog open={showMessageModal} onOpenChange={setShowMessageModal}>
        <DialogContent dir="rtl" className="rounded-3xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black">إرسال رسالة تنبيه لولي الأمر</DialogTitle>
            <DialogDescription className="text-xs font-bold text-slate-500">
              تصل الرسالة فوراً لولي الأمر مع إشعار في الخلفية
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSendQuickMessage} className="space-y-4">
            <Textarea
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={`اكتب رسالتك إلى ${parent?.full_name || 'ولي الأمر'}...`}
              rows={4}
              required
              className="rounded-2xl font-medium"
            />
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setShowMessageModal(false)} className="rounded-xl font-bold">
                إلغاء
              </Button>
              <Button
                type="submit"
                disabled={!messageText.trim() || sendMessageMutation.isPending}
                className="rounded-xl font-black bg-indigo-600 hover:bg-indigo-700 gap-2"
              >
                {sendMessageMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                إرسال الآن
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
