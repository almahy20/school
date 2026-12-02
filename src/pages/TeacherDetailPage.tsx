import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useToast } from '@/components/ui/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { Users, School, CheckCircle, ChevronLeft, Send, Loader2 } from 'lucide-react';
import { EditTeacherModal } from './TeachersPage';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  useTeacher,
  useTeacherClasses,
  useTeacherDetailStats,
  useTeacherAction,
  useDeleteTeacher,
  useAccountActivityStats,
  useAuthLastSignIn,
  useSendMessage,
} from '@/hooks/queries';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import { getAuthToken } from '@/utils/getAuthToken';
import { pickLatestTimestamp } from '@/utils/accountActivity';
import { supabase } from '@/integrations/supabase/client';
import {
  AccountDetailHeader,
  AccountBasicInfoCard,
  AccountActivityCard,
  AccountGovernanceCard,
} from '@/components/AccountGovernancePanel';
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
  const { data: authLastSignIn } = useAuthLastSignIn(id);

  const actionMutation = useTeacherAction();
  const deleteTeacherMutation = useDeleteTeacher();
  const sendMessageMutation = useSendMessage();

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
          <div className="space-y-6">
            <AccountDetailHeader
              name={teacher?.full_name || 'معلم'}
              roleLabel="حساب معلم"
              approvalStatus={approvalStatus}
              accentClass="from-slate-900 via-emerald-950 to-slate-900"
              onBack={() => navigate('/teachers')}
              backTitle="العودة لقائمة المعلمين"
              onEdit={authUser?.role === 'admin' ? () => setShowEdit(true) : undefined}
              onSendMessage={authUser?.role === 'admin' ? () => setShowMessageModal(true) : undefined}
              messageButtonLabel="إرسال رسالة تنبيه"
            />

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Main Column */}
            <div className="lg:col-span-7 space-y-6">
              <AccountBasicInfoCard
                phone={teacher?.phone}
                createdAt={teacher?.created_at}
                onCopyPhone={handleCopyPhone}
              />

              {/* Teaching Metrics */}
              <div className="grid grid-cols-2 gap-3.5">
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
              </div>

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
                lastSeen={pickLatestTimestamp(teacher?.last_seen, authLastSignIn)}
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
