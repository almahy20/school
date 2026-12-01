import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import {
  MessageSquare, Clock, CheckCircle2, AlertCircle, Loader2,
  Search, User, XCircle, Users2, ChevronLeft, Plus,
  Megaphone, Send, ShieldCheck, Users, School,
} from 'lucide-react';
import {
  useAdminConversations,
  useUnreadConversationsCount,
  useAdminStartOrOpenConversation,
  type Conversation,
  type ConversationStatus,
} from '@/hooks/queries/useConversations';
import {
  useAdminClassChatRooms,
  useEnsureClassChatRoom,
  type ClassChatRoom,
} from '@/hooks/queries/useClassChat';
import { useAllParents, useProfiles, useSendMessage, useBranding } from '@/hooks/queries';
import { useQuery } from '@tanstack/react-query';
import { useToast } from '@/components/ui/use-toast';
import PageHeader from '@/components/layout/PageHeader';
import { QueryStateHandler } from '@/components/QueryStateHandler';

type Tab = 'conversations' | 'class-chat' | 'broadcast';

const STATUS_CONFIG: Record<ConversationStatus, { label: string; color: string; icon: React.ElementType }> = {
  open:        { label: 'جديدة',         color: 'bg-rose-50 text-rose-600',       icon: AlertCircle  },
  in_progress: { label: 'قيد المتابعة',  color: 'bg-amber-50 text-amber-600',     icon: Clock        },
  resolved:    { label: 'تم الحل',       color: 'bg-emerald-50 text-emerald-600', icon: CheckCircle2 },
  closed:      { label: 'مغلقة',         color: 'bg-slate-100 text-slate-500',    icon: XCircle      },
};

const FILTERS = [
  { value: 'all',         label: 'الكل'         },
  { value: 'open',        label: 'جديدة'        },
  { value: 'in_progress', label: 'قيد المتابعة' },
  { value: 'resolved',    label: 'تم الحل'      },
  { value: 'closed',      label: 'مغلقة'        },
];

// ─── Conversation Row ─────────────────────────────────────────────────────────

function ConversationRow({ conv, onClick }: { conv: Conversation; onClick: () => void }) {
  const cfg = STATUS_CONFIG[conv.status];
  const StatusIcon = cfg.icon;
  const hasUnread = conv.unread_by_admin > 0;

  return (
    <button
      onClick={onClick}
      className={cn(
        'w-full text-right px-4 sm:px-5 py-4 flex items-center gap-3.5 transition-all border-b border-slate-100 last:border-0 hover:bg-slate-50 group',
        hasUnread && 'bg-indigo-50/25',
      )}
    >
      <div className={cn(
        'w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm shrink-0 transition-colors',
        hasUnread
          ? 'bg-indigo-600 text-white'
          : 'bg-slate-100 text-slate-600 group-hover:bg-indigo-50 group-hover:text-indigo-600',
      )}>
        {conv.parent_name?.[0] ?? <User className="w-4 h-4" />}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <p className={cn('text-sm truncate', hasUnread ? 'font-black text-slate-900' : 'font-bold text-slate-800')}>
              {conv.parent_name}
            </p>
            {conv.student_name && (
              <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md shrink-0 hidden sm:inline">
                {conv.student_name}
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-400 shrink-0 font-bold">
            {new Date(conv.last_message_at).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' })}
          </span>
        </div>

        <p className="text-xs text-slate-600 truncate font-medium mb-1">
          {conv.last_message_preview || conv.subject || '—'}
        </p>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-slate-400 font-bold truncate">
            {conv.subject}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <Badge className={cn('px-2 py-0.5 rounded-full text-[9px] font-black border-none flex items-center gap-1', cfg.color)}>
              <StatusIcon className="w-2.5 h-2.5" />
              {cfg.label}
            </Badge>
            {hasUnread && (
              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">
                {conv.unread_by_admin}
              </span>
            )}
          </div>
        </div>
      </div>

      <ChevronLeft className="w-4 h-4 text-slate-300 group-hover:text-indigo-500 shrink-0 transition-colors" />
    </button>
  );
}

// ─── Conversations Tab ────────────────────────────────────────────────────────

function ConversationsTab() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [parentSearch, setParentSearch] = useState('');
  const [selectedParentId, setSelectedParentId] = useState('');
  const [openingMsg, setOpeningMsg] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: conversations = [], isLoading, error, refetch } = useAdminConversations(filter, debouncedSearch);
  const { data: unreadCount = 0 } = useUnreadConversationsCount();
  const { data: allParents = [] } = useAllParents({ enabled: newChatOpen });
  const startConversation = useAdminStartOrOpenConversation();

  const matchingParents = useMemo(() => {
    const q = parentSearch.trim().toLowerCase();
    if (!q) return allParents.slice(0, 30);
    return allParents
      .filter((p) => (p.full_name || '').toLowerCase().includes(q) || (p.phone || '').includes(q))
      .slice(0, 30);
  }, [allParents, parentSearch]);

  const handleCreateAdminChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedParentId || !openingMsg.trim()) return;
    try {
      const res = await startConversation.mutateAsync({
        parentId: selectedParentId,
        firstMessage: openingMsg.trim(),
      });
      setNewChatOpen(false);
      setSelectedParentId('');
      setOpeningMsg('');
      if (res?.conversationId) {
        navigate(`/manage-conversations/${res.conversationId}`);
      }
    } catch {
      // toast handled by mutation
    }
  };

  return (
    <div className="space-y-4">
      {/* Search + Filters + New Chat */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث باسم ولي الأمر أو موضوع الرسالة..."
              className="h-11 pr-10 rounded-2xl border-slate-200 bg-slate-50 text-sm font-medium focus:bg-white"
            />
          </div>
          <Button
            onClick={() => setNewChatOpen(true)}
            className="h-11 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs gap-1.5 shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">محادثة جديدة</span>
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar w-full sm:w-auto pb-1 sm:pb-0">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'px-3.5 py-1.5 rounded-xl text-xs font-black whitespace-nowrap transition-all border shrink-0',
                  filter === f.value
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            <span className="text-[11px] font-bold text-slate-400">{conversations.length} محادثة</span>
            {unreadCount > 0 && (
              <Badge className="bg-rose-50 text-rose-600 font-black text-[10px] border-none px-2.5 py-0.5 rounded-full flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                {unreadCount} غير مقروءة
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Conversations List */}
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        <QueryStateHandler
          loading={isLoading}
          error={error}
          data={conversations}
          onRetry={refetch}
          isEmpty={false}
          loadingMessage="جاري تحميل المحادثات..."
          emptyMessage=""
        >
          {conversations.map((conv) => (
            <ConversationRow
              key={conv.id}
              conv={conv}
              onClick={() => navigate(`/manage-conversations/${conv.id}`)}
            />
          ))}
        </QueryStateHandler>

        {!isLoading && conversations.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 gap-3 px-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-slate-50 flex items-center justify-center">
              <Users2 className="w-6 h-6 text-slate-300" />
            </div>
            <p className="text-sm font-black text-slate-600">
              {search ? 'لم يتم العثور على محادثات مطابقة' : 'لا توجد محادثات بعد'}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setNewChatOpen(true)}
              className="rounded-xl text-xs font-black gap-1.5 mt-1"
            >
              <Plus className="w-3.5 h-3.5" /> بدء محادثة مع ولي أمر
            </Button>
          </div>
        )}
      </div>

      {/* Start New Conversation Modal */}
      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent dir="rtl" className="rounded-3xl max-w-md">
          <DialogHeader>
            <DialogTitle className="font-black">بدء محادثة جديدة مع ولي أمر</DialogTitle>
            <DialogDescription className="text-xs font-bold text-slate-500">
              اختر ولي الأمر واكتب رسالتك للبدء أو استكمال المحادثة المفتوحة
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateAdminChat} className="space-y-4">
            <div className="space-y-2">
              <Input
                value={parentSearch}
                onChange={(e) => setParentSearch(e.target.value)}
                placeholder="ابحث باسم ولي الأمر أو رقمه..."
                className="h-10 rounded-xl text-sm"
              />
              <div className="max-h-40 overflow-y-auto rounded-2xl border border-slate-100 bg-slate-50 p-1.5 space-y-1">
                {matchingParents.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4 font-bold">لا توجد نتائج</p>
                ) : (
                  matchingParents.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => setSelectedParentId(p.id)}
                      className={cn(
                        'w-full text-right px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-between transition-colors',
                        selectedParentId === p.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white text-slate-700 hover:bg-indigo-50',
                      )}
                    >
                      <span className="truncate">{p.full_name}</span>
                      <span className={cn('text-[10px]', selectedParentId === p.id ? 'text-indigo-200' : 'text-slate-400')} dir="ltr">
                        {p.phone}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <Textarea
              value={openingMsg}
              onChange={(e) => setOpeningMsg(e.target.value)}
              placeholder="اكتب رسالتك هنا..."
              rows={3}
              required
              className="rounded-2xl text-sm"
            />

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setNewChatOpen(false)} className="rounded-xl font-bold">
                إلغاء
              </Button>
              <Button
                type="submit"
                disabled={!selectedParentId || !openingMsg.trim() || startConversation.isPending}
                className="rounded-xl font-black bg-indigo-600 hover:bg-indigo-700 gap-2"
              >
                {startConversation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                فتح المحادثة وإرسال
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Broadcast Tab ────────────────────────────────────────────────────────────

function BroadcastTab() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { data: branding } = useBranding();

  const [content, setContent] = useState('');
  const [targetType, setTargetType] = useState<'all' | 'specific'>('all');
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery), 400);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const { data: profilesData, isLoading: profilesLoading, error: profilesError, refetch: refetchProfiles } =
    useProfiles(debouncedSearch, 1, 50);
  const profiles = profilesData?.data || [];

  const { data: allProfilesCache } = useQuery({
    queryKey: ['all-profiles', user?.schoolId],
    queryFn: async () => {
      if (!user?.schoolId) return [];
      const { data } = await supabase
        .from('profiles')
        .select('id')
        .eq('school_id', user.schoolId)
        .neq('id', user.id);
      return (data || []).map((p: any) => p.id);
    },
    enabled: !!user?.schoolId && targetType === 'all',
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });

  const sendMessageMutation = useSendMessage();

  const handleSend = async () => {
    if (!content.trim()) {
      toast({ title: 'خطأ', description: 'يرجى كتابة نص الرسالة', variant: 'destructive' });
      return;
    }
    if (targetType === 'specific' && !selectedProfileId) {
      toast({ title: 'خطأ', description: 'يرجى اختيار المستخدم المستهدف', variant: 'destructive' });
      return;
    }

    try {
      const targets: string[] = targetType === 'all' ? (allProfilesCache || []) : [selectedProfileId];

      if (targetType === 'all' && targets.length === 0) {
        toast({ title: 'تنبيه', description: 'لا يوجد مستخدمون آخرون', variant: 'destructive' });
        return;
      }

      await sendMessageMutation.mutateAsync({ targets, content: content.trim() });

      toast({
        title: 'تم الإرسال بنجاح',
        description: targetType === 'all'
          ? `تم إرسال الرسالة لـ ${targets.length} مستخدم`
          : 'تم إرسال الرسالة للمستخدم المختار',
      });
      setContent('');
      setSelectedProfileId('');
    } catch (err: any) {
      toast({ title: 'خطأ في الإرسال', description: err.message, variant: 'destructive' });
    }
  };

  return (
    <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 sm:p-7 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-900">إرسال إعلان أو تنبيه جماعي</h2>
            <p className="text-[11px] font-bold text-slate-400">بث من {branding?.name}</p>
          </div>
        </div>

        <div className="flex p-1 bg-slate-100 rounded-2xl w-full sm:w-fit shrink-0">
          <button
            onClick={() => setTargetType('all')}
            className={cn(
              'flex-1 sm:flex-initial text-center px-4 py-2 rounded-xl text-xs font-black transition-all',
              targetType === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
            )}
          >
            بث للجميع
          </button>
          <button
            onClick={() => setTargetType('specific')}
            className={cn(
              'flex-1 sm:flex-initial text-center px-4 py-2 rounded-xl text-xs font-black transition-all',
              targetType === 'specific' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700',
            )}
          >
            رسالة لمستخدم محدد
          </button>
        </div>
      </div>

      {targetType === 'specific' && (
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <Input
              placeholder="ابحث باسم المستخدم..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="h-11 pr-10 rounded-2xl bg-slate-50 border-slate-200 font-medium text-sm focus:bg-white"
            />
          </div>

          <QueryStateHandler
            loading={profilesLoading}
            error={profilesError}
            data={profiles}
            onRetry={refetchProfiles}
            isEmpty={profiles.length === 0}
            loadingMessage="جاري جلب القائمة..."
            emptyMessage="لم يتم العثور على مستخدمين."
          >
            <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto p-3 bg-slate-50 rounded-2xl border border-slate-100">
              {profiles.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedProfileId(p.id)}
                  className={cn(
                    'flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold border transition-all',
                    selectedProfileId === p.id
                      ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-200',
                  )}
                >
                  <User className={cn('w-3.5 h-3.5', selectedProfileId === p.id ? 'text-white' : 'text-slate-400')} />
                  {p.full_name}
                </button>
              ))}
            </div>
          </QueryStateHandler>
        </div>
      )}

      <div className="space-y-2">
        <label className="text-xs font-black text-slate-500">نص الرسالة</label>
        <Textarea
          placeholder="اكتب رسالتك هنا..."
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="min-h-[150px] p-4 rounded-2xl bg-slate-50 border-slate-200 text-sm font-medium leading-relaxed focus:bg-white resize-none"
        />
      </div>

      <div className="flex justify-end">
        <Button
          onClick={handleSend}
          disabled={sendMessageMutation.isPending}
          className="h-11 px-7 rounded-2xl bg-slate-900 text-white font-black gap-2 hover:bg-slate-800 text-xs sm:text-sm"
        >
          {sendMessageMutation.isPending ? 'جاري الإرسال...' : (
            <>
              إرسال الآن
              <Send className="w-4 h-4 -rotate-45" />
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

// ─── Class Chat Tab ───────────────────────────────────────────────────────────

function ClassChatTab() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [openingClassId, setOpeningClassId] = useState<string | null>(null);

  const { data: rooms = [], isLoading } = useAdminClassChatRooms();
  const ensureRoom = useEnsureClassChatRoom();

  const filteredRooms = useMemo(() => {
    if (!search.trim()) return rooms;
    const s = search.trim().toLowerCase();
    return rooms.filter(
      (r) =>
        (r.class_name && r.class_name.toLowerCase().includes(s)) ||
        (r.grade_level && r.grade_level.toLowerCase().includes(s)) ||
        (r.name && r.name.toLowerCase().includes(s)),
    );
  }, [rooms, search]);

  const handleOpenClassChat = async (room: ClassChatRoom) => {
    if (room.room_id) {
      navigate(`/manage-conversations/class/${room.room_id}`);
      return;
    }

    setOpeningClassId(room.class_id);
    try {
      const created = await ensureRoom.mutateAsync({
        classId: room.class_id,
        className: room.class_name || room.name || 'الفصل',
      });
      navigate(`/manage-conversations/class/${created.id}`);
    } catch (err: unknown) {
      void err;
    } finally {
      setOpeningClassId(null);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-6 h-6 animate-spin text-slate-300" />
      </div>
    );
  }

  if (rooms.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3 text-center bg-white rounded-3xl border border-slate-100 shadow-sm">
        <div className="w-14 h-14 rounded-2xl bg-slate-50 flex items-center justify-center">
          <School className="w-6 h-6 text-slate-300" />
        </div>
        <p className="text-base font-black text-slate-700">لا توجد فصول دراسية مسجلة في المدرسة</p>
        <p className="text-xs text-slate-400 max-w-xs">يمكنك إضافة فصول دراسية من صفحة الفصول لبدء المحادثات مع أولياء الأمور</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4 space-y-3">
        <div className="relative">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم الفصل أو المرحلة..."
            className="h-11 pr-10 rounded-2xl border-slate-200 bg-slate-50 text-sm font-medium focus:bg-white"
          />
        </div>

        <div className="flex items-center justify-between px-1">
          <p className="text-xs font-black text-slate-500">فصول المدرسة ({filteredRooms.length})</p>
          <span className="text-[10px] font-black text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl">
            دردشة جماعية لأولياء أمور الفصل
          </span>
        </div>
      </div>

      {filteredRooms.length === 0 ? (
        <div className="text-center py-12 bg-white rounded-3xl border border-slate-100 text-sm font-bold text-slate-400">
          لم يتم العثور على فصول تطابق البحث
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredRooms.map((room) => {
            const isOpening = openingClassId === room.class_id;
            const hasExistingRoom = !!room.room_id;

            return (
              <button
                key={room.class_id}
                onClick={() => handleOpenClassChat(room)}
                disabled={isOpening || ensureRoom.isPending}
                className="group text-right p-5 rounded-3xl bg-white border border-slate-100 hover:border-emerald-200 hover:shadow-md transition-all flex flex-col gap-3.5 cursor-pointer disabled:opacity-60"
              >
                <div className="flex items-center justify-between">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 flex items-center justify-center group-hover:bg-emerald-100 transition-colors shrink-0">
                    {isOpening ? (
                      <Loader2 className="w-5 h-5 text-emerald-600 animate-spin" />
                    ) : (
                      <Users className="w-5 h-5 text-emerald-600" />
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {room.grade_level && (
                      <Badge variant="outline" className="text-[10px] font-bold border-slate-200 text-slate-500 rounded-lg px-2">
                        {room.grade_level}
                      </Badge>
                    )}
                    <ChevronLeft className="w-4 h-4 text-slate-300 group-hover:text-emerald-500 transition-colors" />
                  </div>
                </div>

                <div>
                  <h3 className="font-black text-slate-900 text-base leading-snug">
                    {room.class_name || room.name}
                  </h3>
                  <div className="flex items-center justify-between mt-2">
                    <p className="text-[11px] text-slate-400 font-bold">دردشة أولياء الأمور</p>
                    <span
                      className={cn(
                        'text-[10px] font-black px-2 py-0.5 rounded-lg',
                        hasExistingRoom ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500',
                      )}
                    >
                      {hasExistingRoom ? 'محادثة نشطة' : 'جاهز للبدء'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function AdminConversationsPage() {
  const [searchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as Tab) || 'conversations';
  const [tab, setTab] = useState<Tab>(initialTab);
  const { data: unreadCount = 0 } = useUnreadConversationsCount();

  return (
    <div className="max-w-4xl mx-auto animate-in fade-in duration-500 px-3 sm:px-0 pb-28 md:pb-10" dir="rtl">
      <div className="pb-4">
        <PageHeader
          icon={MessageSquare}
          title="مركز الرسائل"
          subtitle="المحادثات المباشرة مع أولياء الأمور، دردشة الفصول، والبث الجماعي"
        />
      </div>

      {/* Tab switcher */}
      <div className="flex p-1.5 bg-white rounded-2xl border border-slate-100 shadow-sm mb-5 w-full sm:w-fit overflow-x-auto no-scrollbar">
        <button
          onClick={() => setTab('conversations')}
          className={cn(
            'flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all shrink-0 flex-1 sm:flex-initial',
            tab === 'conversations' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700',
          )}
        >
          <MessageSquare className="w-4 h-4" />
          رسائل أولياء الأمور
          {unreadCount > 0 && (
            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">
              {unreadCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setTab('class-chat')}
          className={cn(
            'flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all shrink-0 flex-1 sm:flex-initial',
            tab === 'class-chat' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700',
          )}
        >
          <Users className="w-4 h-4" />
          دردشة الفصول
        </button>
        <button
          onClick={() => setTab('broadcast')}
          className={cn(
            'flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all shrink-0 flex-1 sm:flex-initial',
            tab === 'broadcast' ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:text-slate-700',
          )}
        >
          <Megaphone className="w-4 h-4" />
          بث رسالة
        </button>
      </div>

      {tab === 'conversations' && <ConversationsTab />}
      {tab === 'class-chat' && <ClassChatTab />}
      {tab === 'broadcast' && <BroadcastTab />}
    </div>
  );
}
