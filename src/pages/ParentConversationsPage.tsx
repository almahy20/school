import { useState, useRef, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { ChatRoomShell } from '@/components/chat/ChatRoomShell';
import {
  Send, Loader2, School, MessageCircle, Users, ArrowRight, ChevronLeft,
  Check, CheckCheck, Clock, AlertCircle, CheckCircle2, XCircle,
} from 'lucide-react';
import {
  useParentConversations,
  useConversationMessagesFlat,
  useCreateConversation,
  useSendConversationMessage,
  useMarkConversationRead,
  type ConversationStatus,
} from '@/hooks/queries/useConversations';
import {
  useParentClassChatRooms,
  useEnsureClassChatRoom,
  useClassChatUnreadCounts,
} from '@/hooks/queries/useClassChat';
import { useParentChildren } from '@/hooks/queries';
import PageHeader from '@/components/layout/PageHeader';

const STATUS_BADGE: Record<ConversationStatus, { label: string; color: string; icon: React.ElementType }> = {
  open:        { label: 'جديدة',        color: 'bg-indigo-50 text-indigo-700',   icon: AlertCircle  },
  in_progress: { label: 'قيد المتابعة', color: 'bg-amber-50 text-amber-700',     icon: Clock        },
  resolved:    { label: 'تم الحل',      color: 'bg-emerald-50 text-emerald-700', icon: CheckCircle2 },
  closed:      { label: 'مغلقة',        color: 'bg-slate-100 text-slate-500',    icon: XCircle      },
};

function dateSeparator(iso: string) {
  return new Date(iso).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
}

// ─── Message Bubble ───────────────────────────────────────────────────────────

function Bubble({
  content,
  isMe,
  isFirstInGroup,
  isRead,
  time,
  senderName,
}: {
  content: string;
  isMe: boolean;
  isFirstInGroup: boolean;
  isRead?: boolean;
  time: string;
  senderName?: string;
}) {
  return (
    <div className={cn('flex items-end gap-2', isMe ? 'flex-row' : 'flex-row-reverse', isFirstInGroup ? 'mt-3' : 'mt-1')}>
      <div className={cn('max-w-[82%] sm:max-w-[70%] flex flex-col', isMe ? 'items-start' : 'items-end')}>
        {isFirstInGroup && !isMe && (
          <p className="text-[10px] font-black text-slate-500 mb-0.5 px-1.5">
            {senderName || 'إدارة المدرسة'}
          </p>
        )}
        <div
          className={cn(
            'px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed shadow-sm',
            isMe
              ? cn('bg-indigo-600 text-white', isFirstInGroup ? 'rounded-tr-sm' : '')
              : cn('bg-white text-slate-800 border border-slate-200/70', isFirstInGroup ? 'rounded-tl-sm' : ''),
          )}
        >
          <p className="whitespace-pre-wrap break-words">{content}</p>
          <div className={cn('flex items-center justify-end gap-1 mt-1', isMe ? 'text-indigo-200' : 'text-slate-400')}>
            <span className="text-[9px] font-medium leading-none">
              {new Date(time).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
            </span>
            {isMe && (
              isRead
                ? <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
                : <Check className="w-3 h-3 text-indigo-200" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Chat View shell ──────────────────────────────────────────────────────────

function ChatView({
  onBack,
  headerIcon,
  headerTitle,
  headerSubtitle,
  headerBadge,
  onKeyboardResize,
  children,
}: {
  onBack: () => void;
  headerIcon: React.ReactNode;
  headerTitle: string;
  headerSubtitle: string;
  headerBadge?: React.ReactNode;
  onKeyboardResize?: () => void;
  children: React.ReactNode;
}) {
  const { setHideBottomNav } = useOutletContext<{ setHideBottomNav?: (v: boolean) => void }>() || {};
  useEffect(() => {
    setHideBottomNav?.(true);
    return () => setHideBottomNav?.(false);
  }, [setHideBottomNav]);

  return (
    <ChatRoomShell onKeyboardResize={onKeyboardResize}>
      {/* Header */}
      <header className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 py-3 bg-white border-b border-slate-100 shadow-xs z-20">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            onClick={onBack}
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 transition-colors shrink-0"
            title="العودة"
          >
            <ArrowRight className="w-5 h-5" />
          </button>
          <div className="shrink-0">{headerIcon}</div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-black text-slate-900 leading-snug break-words">{headerTitle}</p>
            <p className="text-[11px] text-slate-400 font-medium truncate">{headerSubtitle}</p>
          </div>
        </div>
        {headerBadge && <div className="shrink-0">{headerBadge}</div>}
      </header>
      {children}
    </ChatRoomShell>
  );
}

// ─── Admin Chat ───────────────────────────────────────────────────────────────

function AdminChatView({ onBack }: { onBack: () => void }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [selectedChild, setSelectedChild] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const { data: conversations = [], isLoading: convsLoading } = useParentConversations();
  const { data: children = [] } = useParentChildren();
  const conversation = conversations[0] ?? null;
  const {
    data: messages = [],
    isLoading: msgsLoading,
    hasPreviousPage,
    fetchPreviousPage,
    isFetchingPreviousPage,
  } = useConversationMessagesFlat(conversation?.id ?? null);
  const sendMessage = useSendConversationMessage();
  const markRead = useMarkConversationRead();
  const create = useCreateConversation();

  useEffect(() => {
    if (conversation?.unread_by_parent > 0) {
      markRead.mutate({ conversationId: conversation.id, asRole: 'parent' });
    }
    if (conversation?.id && user?.id) {
      const db = supabase as any;
      db.from('notifications')
        .update({ is_read: true })
        .eq('user_id', user.id)
        .eq('is_read', false)
        .in('type', ['conversation_admin_reply', 'conversation_new_message'])
        .contains('metadata', { conversation_id: conversation.id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.id]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior, block: 'end' });
    });
  }, []);

  useEffect(() => {
    scrollToBottom('smooth');
  }, [messages.length, scrollToBottom]);

  const handleSend = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    try {
      if (conversation && conversation.status !== 'closed') {
        await sendMessage.mutateAsync({ conversationId: conversation.id, content: t });
      } else {
        const subject = t.length > 60 ? t.slice(0, 60) + '…' : t;
        await create.mutateAsync({ subject, firstMessage: t, studentId: selectedChild || undefined });
        setSelectedChild('');
      }
    } catch (err: unknown) {
      void err;
    }
  };

  const isSending = sendMessage.isPending || create.isPending;
  const isLoading = convsLoading || msgsLoading;
  const hasMessages = !!(conversation && messages.length > 0);
  const statusInfo = conversation ? STATUS_BADGE[conversation.status] : null;
  const StatusIcon = statusInfo?.icon;

  return (
    <ChatView
      onBack={onBack}
      onKeyboardResize={() => scrollToBottom('auto')}
      headerIcon={
        <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center">
          <School className="w-5 h-5 text-indigo-600" />
        </div>
      }
      headerTitle="إدارة المدرسة"
      headerSubtitle={conversation?.subject || 'تواصل مباشر مع الإدارة'}
      headerBadge={
        statusInfo && StatusIcon ? (
          <Badge className={cn('border-none font-black text-[10px] px-2.5 py-1 rounded-full flex items-center gap-1', statusInfo.color)}>
            <StatusIcon className="w-3 h-3" />
            {statusInfo.label}
          </Badge>
        ) : null
      }
    >
      {/* Messages Canvas */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-6 py-4 bg-[#EFEAE2]/55">
        {isLoading ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
          </div>
        ) : !hasMessages ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-14 h-14 rounded-2xl bg-white shadow-sm flex items-center justify-center">
              <MessageCircle className="w-7 h-7 text-indigo-400" />
            </div>
            <p className="text-sm font-black text-slate-600">ابدأ المحادثة مع إدارة المدرسة</p>
            <p className="text-xs font-medium text-slate-400">اكتب رسالتك في الأسفل وسيصلك تنبيه فور الرد</p>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto pb-2">
            {hasPreviousPage && (
              <div className="flex justify-center mb-3">
                <button
                  onClick={() => fetchPreviousPage()}
                  disabled={isFetchingPreviousPage}
                  className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 px-4 py-1.5 rounded-full bg-white border border-slate-200 shadow-xs hover:bg-indigo-50 transition-colors disabled:opacity-50"
                >
                  {isFetchingPreviousPage ? <Loader2 className="w-3 h-3 animate-spin" /> : '↑'}
                  رسائل أقدم
                </button>
              </div>
            )}
            {messages.map((msg, i) => {
              const prev = messages[i - 1];
              const showDate =
                i === 0 ||
                (prev && new Date(msg.created_at).toDateString() !== new Date(prev.created_at).toDateString());
              const currIsMe = msg.sender_id === user?.id;
              const prevIsMe = prev ? prev.sender_id === user?.id : null;
              const isFirstInGroup = showDate || currIsMe !== prevIsMe;

              return (
                <div key={msg.id}>
                  {showDate && (
                    <div className="flex justify-center my-4">
                      <span className="bg-white/90 text-[10px] font-black text-slate-500 px-3 py-1 rounded-full shadow-xs border border-slate-200/70">
                        {dateSeparator(msg.created_at)}
                      </span>
                    </div>
                  )}
                  <Bubble
                    content={msg.content}
                    isMe={currIsMe}
                    isFirstInGroup={isFirstInGroup}
                    isRead={(msg as any).is_read}
                    time={msg.created_at}
                    senderName="إدارة المدرسة"
                  />
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* Input */}
      <div className="shrink-0 px-3.5 sm:px-5 py-2.5 sm:py-3 bg-white border-t border-slate-100 pb-[calc(env(safe-area-inset-bottom,0px)+0.6rem)]">
        <div className="space-y-2">
          {conversation?.status === 'closed' && (
            <p className="text-[11px] font-bold text-slate-500 bg-slate-50 px-3 py-1.5 rounded-xl text-center">
              تم إغلاق المحادثة السابقة — إرسال رسالة جديدة سيفتح موضوعاً جديداً تلقائياً
            </p>
          )}
          {(!conversation || conversation.status === 'closed') && (children as any[]).length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-black text-slate-400">بخصوص:</span>
              <button
                type="button"
                onClick={() => setSelectedChild('')}
                className={cn(
                  'px-3 py-1 rounded-xl text-xs font-bold border transition-all',
                  !selectedChild
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : 'bg-slate-50 text-slate-500 border-slate-200',
                )}
              >
                عام
              </button>
              {(children as any[]).map((c: any) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedChild(c.id)}
                  className={cn(
                    'px-3 py-1 rounded-xl text-xs font-bold border transition-all',
                    selectedChild === c.id
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                      : 'bg-slate-50 text-slate-500 border-slate-200',
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              value={text}
              onFocus={() => scrollToBottom('auto')}
              onChange={(e) => {
                setText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder="اكتب رسالتك لإدارة المدرسة..."
              rows={1}
              className="flex-1 min-h-[44px] max-h-[120px] resize-none rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-indigo-300 text-sm font-medium px-4 py-3 outline-none transition-all"
            />
            <Button
              onClick={handleSend}
              disabled={!text.trim() || isSending}
              size="icon"
              className="w-11 h-11 rounded-2xl bg-indigo-600 hover:bg-indigo-700 shrink-0 disabled:opacity-40 shadow-sm"
            >
              {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4 -rotate-45" />}
            </Button>
          </div>
        </div>
      </div>
    </ChatView>
  );
}

// ─── Chat Card ────────────────────────────────────────────────────────────────

function ChatCard({
  icon, title, desc, color, badge, meta, onClick, disabled,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  color: 'indigo' | 'emerald';
  badge?: number;
  meta?: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const colorMap = {
    indigo: { bg: 'bg-indigo-50', border: 'border-indigo-100', hover: 'hover:border-indigo-300 hover:shadow-md' },
    emerald: { bg: 'bg-emerald-50', border: 'border-emerald-100', hover: 'hover:border-emerald-300 hover:shadow-md' },
  };
  const c = colorMap[color];

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group text-right p-5 rounded-3xl bg-white border transition-all duration-300 active:scale-[0.99] flex flex-col gap-3.5 relative shadow-sm',
        c.border,
        c.hover,
        disabled && 'opacity-60 cursor-not-allowed',
      )}
    >
      {!!badge && badge > 0 && (
        <span className="absolute top-4 left-4 min-w-[22px] h-[22px] px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow">
          {badge}
        </span>
      )}

      <div className="flex items-center justify-between">
        <div className={cn('w-11 h-11 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-105', c.bg)}>
          {icon}
        </div>
        <ChevronLeft className="w-4 h-4 text-slate-300 group-hover:text-slate-600 transition-colors" />
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-black text-slate-900 text-base">{title}</h3>
          {meta && <span className="text-[10px] font-bold text-slate-400">{meta}</span>}
        </div>
        <p className="text-xs text-slate-500 font-medium mt-1 line-clamp-2 leading-relaxed">{desc}</p>
      </div>
    </button>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function ParentConversationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [openingClassId, setOpeningClassId] = useState<string | null>(null);
  const navigate = useNavigate();
  const isAdminChat = searchParams.get('chat') === 'admin';

  const { data: conversations = [] } = useParentConversations();
  const { data: classRooms = [], isLoading: roomsLoading } = useParentClassChatRooms();
  const { data: children = [], isLoading: childrenLoading } = useParentChildren();
  const { data: classChatUnread = {} } = useClassChatUnreadCounts();
  const ensureRoom = useEnsureClassChatRoom();

  const adminConv = conversations[0] ?? null;
  const adminUnread = adminConv?.unread_by_parent || 0;

  const classEntries = (children as any[])
    .filter((c: any) => c.class_id || c.classId)
    .reduce<{ classId: string; className: string }[]>((acc, c) => {
      const classId = c.class_id || c.classId;
      const className = c.className || c.class_name || 'الفصل';
      if (!acc.find((e) => e.classId === classId)) acc.push({ classId, className });
      return acc;
    }, []);

  const handleOpenClass = async (classId: string, className: string) => {
    const existing = classRooms.find((r) => r.class_id === classId);
    if (existing) {
      navigate(`/conversations/class/${existing.id}`);
      return;
    }
    setOpeningClassId(classId);
    try {
      const room = await ensureRoom.mutateAsync({ classId, className });
      navigate(`/conversations/class/${room.id}`);
    } catch (err: unknown) {
      void err;
    } finally {
      setOpeningClassId(null);
    }
  };

  if (isAdminChat) {
    return <AdminChatView onBack={() => setSearchParams({})} />;
  }

  const isLoadingClasses = roomsLoading || childrenLoading;

  return (
    <div className="max-w-4xl mx-auto pb-28 md:pb-10 px-3 sm:px-0 animate-in fade-in duration-500" dir="rtl">
      <div className="pb-5">
        <PageHeader
          icon={MessageCircle}
          title="التواصل"
          subtitle="رسائلك المباشرة مع إدارة المدرسة وغرف الفصول"
        />
      </div>

      {/* Section: Admin */}
      <section className="mb-7">
        <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest mb-3 px-1">
          التواصل مع المدرسة
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <ChatCard
            icon={<School className="w-6 h-6 text-indigo-600" />}
            title="محادثة إدارة المدرسة"
            desc={adminConv?.last_message_preview || 'ابدأ محادثة خاصة ومباشرة مع الإدارة'}
            meta={
              adminConv?.last_message_at
                ? new Date(adminConv.last_message_at).toLocaleDateString('ar-EG', { month: 'short', day: 'numeric' })
                : undefined
            }
            color="indigo"
            badge={adminUnread}
            onClick={() => setSearchParams({ chat: 'admin' })}
          />
        </div>
      </section>

      {/* Section: Class Rooms */}
      <section>
        <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest mb-3 px-1">
          دردشة الفصول
        </p>
        {isLoadingClasses ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
          </div>
        ) : classEntries.length === 0 ? (
          <div className="text-center py-10 text-sm font-bold text-slate-400 bg-white rounded-3xl border border-slate-100">
            لا يوجد أبناء مرتبطون بفصول حالياً
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {classEntries.map(({ classId, className }) => {
              const room = classRooms.find((r) => r.class_id === classId);
              const unread = room ? (classChatUnread[room.id] || 0) : 0;
              const isOpening = openingClassId === classId;
              return (
                <ChatCard
                  key={classId}
                  icon={
                    isOpening ? (
                      <Loader2 className="w-6 h-6 text-emerald-600 animate-spin" />
                    ) : (
                      <Users className="w-6 h-6 text-emerald-600" />
                    )
                  }
                  title={className}
                  desc="دردشة أولياء الأمور الجماعية للفصل"
                  color="emerald"
                  badge={unread}
                  onClick={() => handleOpenClass(classId, className)}
                  disabled={isOpening || ensureRoom.isPending}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
