import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import {
  ArrowRight, Users, School, Edit2, Phone, CheckCircle,
  ChevronLeft, Copy, Calendar, Mail, Send, Loader2
} from 'lucide-react';
import { EditTeacherModal } from './TeachersPage';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  useTeacher,
  useTeacherClasses,
  useTeacherDetailStats,
  useTeacherAction,
  useDeleteTeacher,
  useAccountActivityStats,
  useSendMessage,
} from '@/hooks/queries';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import { getAuthToken } from '@/utils/getAuthToken';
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

export default function TeacherDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user: authUser } = useAuth();

  const [showEdit, setShowEdit] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageText, setMessageText] = useState('');

  const { data: teacher, isLoading: teacherLoading, error: teacherError, refetch: refetchTeacher } = useTeacher(id);
  const { data: classes = [] } = useTeacherClasses(id);
  const { data: stats = { studentCount: 0, curriculumProgress: 0 }, isLoading: statsLoading } = useTeacherDetailStats(id);
  const { data: activityStats, isLoading: activityLoading, refetch: refetchActivity } = useAccountActivityStats(id);

  const actionMutation = useTeacherAction();
  const deleteTeacherMutation = useDeleteTeacher();
  const sendMessageMutation = useSendMessage();

  const seenInfo = formatLastSeenInfo(teacher?.last_seen);
  const approvalStatus = activityStats?.approvalStatus || (teacher?.approval_status as any) || 'approved';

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
      const { data, error } = await supabase.functions.invoke('admin-users', {
        body: { action: 'reset_password', userId: id, data: { password } },
        headers: { Authorization: `Bearer ${token}` },
      });

      if (error) throw new Error(error.message || 'فشل في تغيير كلمة المرور');
      if (data?.error) throw new Error(data.error);

      toast({ title: 'تم بنجاح', description: 'تم تحديث كلمة المرور للمعلم بنجاح.' });
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message || 'فشل في إعادة تعيين كلمة المرور', variant: 'destructive' });
      throw err;
    } finally {
      setResettingPassword(false);
    }
  };

  const handleDelete = async () => {
    if (!id) return;
    try {
      await deleteTeacherMutation.mutateAsync(id);
      toast({ title: 'تم الحذف بنجاح', description: 'تمت إزالة حساب المعلم نهائياً.' });
      navigate('/teachers');
    } catch (err: any) {
      toast({ title: 'خطأ', description: err.message, variant: 'destructive' });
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
      toast({ title: 'تم الإرسال', description: 'تم إرسال الرسالة للمعلم بنجاح.' });
      setMessageText('');
      setShowMessageModal(false);
      refetchActivity();
    } catch (err: any) {
      toast({ title: 'خطأ في الإرسال', description: err.message, variant: 'destructive' });
    }
  };

  const handleCopyPhone = () => {
    if (!teacher?.phone) return;
    navigator.clipboard.writeText(teacher.phone);
    toast({ title: 'تم النسخ', description: 'تم نسخ رقم الهاتف للحافظة' });
  };

  return (
    <>
      <div className="flex flex-col gap-6 max-w-[1400px] mx-auto pb-24 md:pb-12 px-3 sm:px-0 animate-in fade-in duration-500 text-right" dir="rtl">
        <QueryStateHandler
          loading={teacherLoading && !teacher}
          error={teacherError}
          data={teacher}
          onRetry={refetchTeacher}
          loadingMessage="جاري تحميل ملف المعلم..."
        >
          {/* Clean Header Banner */}
          <header className="bg-gradient-to-l from-slate-900 via-emerald-950 to-slate-900 border border-white/10 shadow-xl p-5 sm:p-7 rounded-3xl flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-center gap-4 min-w-0">
              <button
                onClick={() => navigate('/teachers')}
                className="w-11 h-11 rounded-2xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0"
                title="العودة لقائمة المعلمين"
              >
                <ArrowRight className="w-5 h-5" />
              </button>

              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 text-white flex items-center justify-center shadow-lg shrink-0 font-black text-2xl">
                {teacher?.full_name?.[0] || 'م'}
              </div>

              <div className="min-w-0 space-y-1.5">
                <h1 className="text-xl sm:text-2xl font-black text-white truncate">{teacher?.full_name}</h1>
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
              {teacher?.phone && (
                <a
                  href={`tel:${teacher.phone}`}
                  className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold text-xs flex items-center gap-2 transition-colors"
                >
                  <Phone className="w-4 h-4 text-emerald-400" />
                  <span dir="ltr">{teacher.phone}</span>
                </a>
              )}
              {authUser?.role === 'admin' && (
                <>
                  <Button
                    onClick={() => setShowEdit(true)}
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
                    <Mail className="w-4 h-4 text-emerald-600" />
                    إرسال تنبيه
                  </Button>
                </>
              )}
            </div>
          </header>

          {/* Structured 2-Column Content */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Main Column */}
            <div className="lg:col-span-7 space-y-6">
              {/* Teaching Summary + Contact Info */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-sm space-y-1">
                  <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                    <School className="w-4 h-4 text-indigo-500" /> الفصول المسندة
                  </p>
                  <p className="text-2xl font-black text-slate-900">{classes.length}</p>
                </div>
                <div className="bg-white border border-slate-100 rounded-2xl p-4 shadow-sm space-y-1">
                  <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-emerald-500" /> إجمالي الطلاب
                  </p>
                  <p className="text-2xl font-black text-slate-900">
                    {stats ? stats.studentCount : (statsLoading ? '...' : 0)}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-1 bg-white border border-slate-100 rounded-2xl p-4 shadow-sm space-y-1">
                  <p className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-amber-500" /> تاريخ الانضمام
                  </p>
                  <p className="text-sm font-black text-slate-900 pt-1">
                    {teacher?.created_at
                      ? new Date(teacher.created_at).toLocaleDateString('ar-EG', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                        })
                      : 'غير محدد'}
                  </p>
                </div>
              </div>

              {/* Contact Box */}
              <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600 shrink-0">
                      <Phone className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">بيانات التواصل</h2>
                      <p className="text-[11px] font-bold text-slate-400">معلومات الحساب الرسمية</p>
                    </div>
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-black text-slate-400">رقم الهاتف المسجل</p>
                    <p className="text-sm font-black text-slate-900 mt-0.5" dir="ltr">
                      {teacher?.phone || 'غير مسجل'}
                    </p>
                  </div>
                  {teacher?.phone && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={handleCopyPhone}
                      className="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-emerald-600"
                      title="نسخ الرقم"
                    >
                      <Copy className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </section>

              {/* Assigned Classes */}
              <section className="bg-white border border-slate-100 p-5 sm:p-6 rounded-3xl shadow-sm space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
                      <School className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-black text-slate-900">الفصول المسندة</h2>
                      <p className="text-[11px] font-bold text-slate-400">الفصول التي يشرف عليها المعلم</p>
                    </div>
                  </div>
                </div>

                {classes.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200">
                    <School className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-black text-slate-500">لا توجد فصول دراسية مسندة لهذا المعلم حالياً</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {classes.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => navigate(`/classes/${c.id}`)}
                        className="p-4 rounded-2xl bg-slate-50/70 border border-slate-100 hover:bg-white hover:border-indigo-200 hover:shadow-md transition-all cursor-pointer flex items-center justify-between gap-3 group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl bg-white border border-slate-100 flex items-center justify-center text-indigo-600 shrink-0 group-hover:bg-slate-900 group-hover:text-white transition-colors">
                            <CheckCircle className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black text-slate-900 truncate group-hover:text-indigo-600">
                              {c.name}
                            </p>
                            <p className="text-[11px] font-bold text-slate-400">
                              {c.grade_level || 'المرحلة الدراسية'}
                            </p>
                          </div>
                        </div>
                        <ChevronLeft className="w-4 h-4 text-slate-300 group-hover:text-indigo-600 shrink-0" />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>

            {/* Sidebar: Live Activity + Governance */}
            <div className="lg:col-span-5 space-y-6">
              <AccountActivityCard
                lastSeen={teacher?.last_seen}
                stats={activityStats}
                isLoading={activityLoading}
              />

              {authUser?.role === 'admin' && (
                <AccountGovernanceCard
                  roleLabel="المعلم"
                  accountName={teacher?.full_name || 'المعلم'}
                  approvalStatus={approvalStatus}
                  onToggleStatus={handleToggleStatus}
                  statusPending={actionMutation.isPending}
                  onResetPassword={handleResetPassword}
                  resetPending={resettingPassword}
                  onDeleteAccount={handleDelete}
                  deletePending={deleteTeacherMutation.isPending}
                />
              )}
            </div>
          </div>
        </QueryStateHandler>
      </div>

      {showEdit && teacher && (
        <EditTeacherModal
          teacher={{ ...teacher }}
          onClose={() => {
            setShowEdit(false);
            refetchTeacher();
          }}
        />
      )}

      <Dialog open={showMessageModal} onOpenChange={setShowMessageModal}>
        <DialogContent dir="rtl" className="rounded-3xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black">إرسال رسالة تنبيه للمعلم</DialogTitle>
            <DialogDescription className="text-xs font-bold text-slate-500">
              تصل الرسالة فوراً للمعلم مع إشعار في الخلفية
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSendQuickMessage} className="space-y-4">
            <Textarea
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder={`اكتب رسالتك إلى ${teacher?.full_name || 'المعلم'}...`}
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
                className="rounded-xl font-black bg-emerald-600 hover:bg-emerald-700 gap-2"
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
