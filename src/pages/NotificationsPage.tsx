import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useNotifications,
  useMarkAllAsRead,
  useMarkNotificationAsRead,
  useDeleteNotification,
  useClearReadNotifications,
  useUnreadCounts,
} from '@/hooks/queries/useNotifications';
import { useProfile, useUpdateNotificationPrefs } from '@/hooks/queries';
import { useAuth } from '@/contexts/AuthContext';
import {
  Bell, BellOff, Check, CheckCheck, Trash2, Clock, CreditCard,
  GraduationCap, MessageSquare, AlertCircle, ChevronLeft, Search,
  SlidersHorizontal, Volume2, VolumeX, Settings2
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { QueryStateHandler } from '@/components/QueryStateHandler';
import DataPagination from '@/components/ui/DataPagination';
import PageHeader from '@/components/layout/PageHeader';
import { logger } from '@/utils/logger';
import {
  getNotificationCategory,
  isNotificationSoundEnabled,
  resolveNotificationRoute,
  setNotificationSoundEnabled,
} from '@/utils/notifications';

const PAGE_SIZE = 15;

type FilterTab = 'all' | 'unread' | 'messages' | 'grades' | 'attendance' | 'fees' | 'system';

const FILTER_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'unread', label: 'غير مقروء' },
  { id: 'messages', label: 'الرسائل' },
  { id: 'grades', label: 'الدرجات' },
  { id: 'attendance', label: 'الحضور' },
  { id: 'fees', label: 'المصروفات' },
  { id: 'system', label: 'النظام' },
];

function getDateBucketLabel(isoDate: string): string {
  const date = new Date(isoDate);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((startOfToday.getTime() - startOfItem.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  return 'أقدم';
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPrefsPanel, setShowPrefsPanel] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => isNotificationSoundEnabled());

  const { data, isLoading, error, refetch } = useNotifications(page, PAGE_SIZE);
  const { data: unreadCountData } = useUnreadCounts();
  const { data: profile } = useProfile();
  const updatePrefsMutation = useUpdateNotificationPrefs();

  const [prefs, setPrefs] = useState({
    attendance: true,
    grades: true,
    messages: true,
    fees: true,
    system: true,
    muted: false,
  });

  const rawNotificationPrefs = profile?.notification_prefs || user?.notification_prefs || null;
  const prefsSyncKey = rawNotificationPrefs ? JSON.stringify(rawNotificationPrefs) : '';

  useEffect(() => {
    if (!prefsSyncKey) return;
    try {
      const parsed = JSON.parse(prefsSyncKey) as Record<string, boolean>;
      setPrefs((prev) => {
        const next = { ...prev, ...parsed };
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    } catch {
      // ignore malformed notification_prefs
    }
  }, [prefsSyncKey]);

  const notifications = useMemo(() => data?.data || [], [data?.data]);
  const totalItems = data?.count || 0;
  const unreadTotal = unreadCountData?.unread || notifications.filter((n) => !n.is_read).length;

  const markAllAsReadMutation = useMarkAllAsRead();
  const markSingleReadMutation = useMarkNotificationAsRead();
  const deleteNotificationMutation = useDeleteNotification();
  const clearReadMutation = useClearReadNotifications();

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notifications.filter((n) => {
      if (activeTab === 'unread' && n.is_read) return false;
      if (
        activeTab !== 'all' &&
        activeTab !== 'unread' &&
        getNotificationCategory(n.type) !== activeTab
      ) {
        return false;
      }
      if (q) {
        const hay = `${n.title || ''} ${n.message || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notifications, activeTab, searchQuery]);

  const groupedNotifications = useMemo(() => {
    const groups: Record<string, typeof filteredNotifications> = { 'اليوم': [], 'أمس': [], 'أقدم': [] };
    filteredNotifications.forEach((n) => {
      const label = getDateBucketLabel(n.created_at);
      groups[label].push(n);
    });
    return (['اليوم', 'أمس', 'أقدم'] as const)
      .filter((label) => groups[label].length > 0)
      .map((label) => ({ label, items: groups[label] }));
  }, [filteredNotifications]);

  const handleToggleSound = (enabled: boolean) => {
    setSoundEnabled(enabled);
    setNotificationSoundEnabled(enabled);
  };

  const handleTogglePref = async (key: keyof typeof prefs, val: boolean) => {
    const next = { ...prefs, [key]: val };
    setPrefs(next);
    try {
      await updatePrefsMutation.mutateAsync(next);
    } catch (err) {
      logger.error('Error updating notification prefs:', err);
    }
  };

  const handleOpenNotification = async (n: (typeof notifications)[number]) => {
    if (!n.is_read) {
      markSingleReadMutation.mutate(n.id);
    }
    const targetUrl = resolveNotificationRoute(n, user?.role);
    if (targetUrl && targetUrl !== '/notifications') {
      navigate(targetUrl);
    }
  };

  const handleDeleteNotification = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      await deleteNotificationMutation.mutateAsync(id);
    } catch (err) {
      logger.error('Error deleting notification:', err);
    }
  };

  const getTypeConfig = (type: string) => {
    switch (type) {
      case 'new_fee':
      case 'fee_payment':
        return { icon: CreditCard, color: 'text-amber-600', bg: 'bg-amber-50' };
      case 'new_grade':
      case 'new_exam':
      case 'exam_completed':
        return { icon: GraduationCap, color: 'text-indigo-600', bg: 'bg-indigo-50' };
      case 'attendance_alert':
        return { icon: AlertCircle, color: 'text-rose-600', bg: 'bg-rose-50' };
      case 'broadcast_message':
      case 'teacher_message':
      case 'class_chat_message':
        return { icon: MessageSquare, color: 'text-emerald-600', bg: 'bg-emerald-50' };
      case 'conversation_admin_reply':
      case 'conversation_new_message':
        return { icon: MessageSquare, color: 'text-indigo-600', bg: 'bg-indigo-50' };
      default:
        return { icon: Bell, color: 'text-slate-500', bg: 'bg-slate-100' };
    }
  };

  const hasReadItems = notifications.some((n) => n.is_read);

  return (
    <div className="page-wrapper max-w-[1000px] space-y-5" dir="rtl">
      <PageHeader
        icon={Bell}
        title="مركز التنبيهات"
        subtitle="إدارة الإشعارات، الفلاتر، وتفضيلات التنبيهات الفورية"
        action={
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowPrefsPanel((v) => !v)}
              className={cn(
                'h-10 px-3.5 rounded-xl border-slate-200 font-black text-xs gap-1.5',
                showPrefsPanel ? 'bg-indigo-50 border-indigo-200 text-indigo-700' : 'text-slate-700'
              )}
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span>التفضيلات</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={() => markAllAsReadMutation.mutate()}
              disabled={markAllAsReadMutation.isPending || unreadTotal === 0}
              className="h-10 px-4 rounded-xl border-slate-200 text-slate-700 font-black text-xs gap-1.5 hover:bg-slate-50"
            >
              <CheckCheck className="w-4 h-4 text-emerald-600" />
              <span>{markAllAsReadMutation.isPending ? 'جاري التحديث...' : 'تحديد الكل كمقروء'}</span>
            </Button>

            {hasReadItems && (
              <Button
                type="button"
                variant="outline"
                onClick={() => clearReadMutation.mutate()}
                disabled={clearReadMutation.isPending}
                className="h-10 px-3.5 rounded-xl border-rose-100 text-rose-600 bg-rose-50/60 hover:bg-rose-100 font-black text-xs gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>مسح المقروء</span>
              </Button>
            )}
          </div>
        }
      />

      {/* Notification Preferences Drawer */}
      {showPrefsPanel && (
        <div className="bg-white border border-slate-200/80 rounded-2xl sm:rounded-3xl p-5 shadow-sm space-y-4 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-indigo-600" />
              <h3 className="text-sm font-black text-slate-900">تخصيص استقبال الإشعارات</h3>
            </div>
            <p className="text-[11px] font-medium text-slate-400">
              التحكم في الصوت والتنبيهات التي تصلك في الخلفية
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-2 text-xs font-black text-slate-700">
                {soundEnabled ? <Volume2 className="w-4 h-4 text-indigo-600" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
                <span>صوت التنبيهات</span>
              </div>
              <Switch checked={soundEnabled} onCheckedChange={handleToggleSound} />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-2 text-xs font-black text-slate-700">
                <BellOff className="w-4 h-4 text-amber-600" />
                <span>كتم الإشعارات الخارجية</span>
              </div>
              <Switch checked={Boolean(prefs.muted)} onCheckedChange={(v) => handleTogglePref('muted', v)} />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-xs font-black text-slate-700">الرسائل والمحادثات</span>
              <Switch checked={prefs.messages !== false} onCheckedChange={(v) => handleTogglePref('messages', v)} />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-xs font-black text-slate-700">الدرجات والاختبارات</span>
              <Switch checked={prefs.grades !== false} onCheckedChange={(v) => handleTogglePref('grades', v)} />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-xs font-black text-slate-700">تنبيهات الحضور والغياب</span>
              <Switch checked={prefs.attendance !== false} onCheckedChange={(v) => handleTogglePref('attendance', v)} />
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-xs font-black text-slate-700">المصروفات والمدفوعات</span>
              <Switch checked={prefs.fees !== false} onCheckedChange={(v) => handleTogglePref('fees', v)} />
            </div>
          </div>
        </div>
      )}

      {/* Search + Category Filter Tabs */}
      <div className="bg-white border border-slate-100 rounded-2xl sm:rounded-3xl p-3.5 sm:p-4 shadow-sm space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث داخل التنبيهات..."
            className="pr-10 h-10 bg-slate-50 border-slate-200 rounded-xl text-xs sm:text-sm font-bold"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {FILTER_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'px-3.5 py-2 rounded-xl text-xs font-black whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5',
                  isActive
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100'
                )}
              >
                <span>{tab.label}</span>
                {tab.id === 'unread' && unreadTotal > 0 && (
                  <span className={cn(
                    'px-1.5 py-0.5 rounded-md text-[10px] font-black',
                    isActive ? 'bg-indigo-500 text-white' : 'bg-indigo-100 text-indigo-700'
                  )}>
                    {unreadTotal}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <QueryStateHandler
        loading={isLoading}
        error={error}
        data={notifications}
        onRetry={refetch}
        isEmpty={notifications.length === 0}
        loadingMessage="جاري مزامنة التنبيهات..."
        emptyMessage="سجلك خالٍ من التنبيهات حالياً. أهلاً بك!"
      >
        <div className="space-y-6">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-bold text-slate-400">
              {totalItems} تنبيه — الصفحة {page}
            </span>
          </div>

          {groupedNotifications.length === 0 ? (
            <div className="bg-white border border-slate-100 rounded-2xl p-10 text-center text-slate-400 font-bold text-sm">
              لا توجد تنبيهات مطابقة لهذا التصنيف حالياً.
            </div>
          ) : (
            <div className="space-y-6">
              {groupedNotifications.map((group) => (
                <div key={group.label} className="space-y-3">
                  <h4 className="text-xs font-black text-slate-400 px-1">{group.label}</h4>
                  <div className="space-y-3">
                    {group.items.map((n) => {
                      const config = getTypeConfig(n.type);
                      const route = resolveNotificationRoute(n, user?.role);
                      const hasTargetRoute = route !== '/notifications';
                      return (
                        <div
                          key={n.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => handleOpenNotification(n)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              void handleOpenNotification(n);
                            }
                          }}
                          className={cn(
                            'bg-white border p-4 sm:p-5 rounded-2xl sm:rounded-3xl shadow-sm flex items-start gap-3.5 sm:gap-5 group transition-all hover:shadow-md relative overflow-hidden cursor-pointer text-right',
                            !n.is_read ? 'border-indigo-200 bg-indigo-50/20' : 'border-slate-100'
                          )}
                        >
                          {!n.is_read && <div className="absolute top-0 right-0 w-1.5 h-full bg-indigo-600" />}

                          <div
                            className={cn(
                              'w-11 h-11 sm:w-12 sm:h-12 rounded-2xl flex items-center justify-center shrink-0',
                              config.bg,
                              config.color
                            )}
                          >
                            <config.icon className="w-5 h-5 sm:w-6 sm:h-6" />
                          </div>

                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-start justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className={cn('text-sm sm:text-base font-black', !n.is_read ? 'text-slate-900' : 'text-slate-600')}>
                                  {n.title}
                                </h3>
                                {!n.is_read && (
                                  <Badge className="bg-indigo-600 text-white border-none text-[10px] font-black px-2 py-0.5 rounded-lg">
                                    جديد
                                  </Badge>
                                )}
                              </div>
                              <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1 shrink-0">
                                <Clock className="w-3 h-3 text-slate-300" />
                                {new Date(n.created_at).toLocaleString('ar-EG', {
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>

                            <p className="text-xs sm:text-sm font-medium text-slate-500 leading-relaxed">
                              {n.message}
                            </p>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {!n.is_read && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  markSingleReadMutation.mutate(n.id);
                                }}
                                aria-label="تحديد كمقروء"
                                title="تحديد كمقروء"
                                className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 hover:bg-emerald-100 transition-colors flex items-center justify-center"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={(e) => handleDeleteNotification(e, n.id)}
                              disabled={deleteNotificationMutation.isPending}
                              aria-label="حذف التنبيه"
                              title="حذف التنبيه"
                              className="w-9 h-9 rounded-xl bg-slate-50 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors flex items-center justify-center"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>

                            {hasTargetRoute && (
                              <span className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 hidden sm:flex items-center justify-center">
                                <ChevronLeft className="w-4 h-4" />
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2">
            <DataPagination
              currentPage={page}
              totalItems={totalItems}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </div>
        </div>
      </QueryStateHandler>
    </div>
  );
}
