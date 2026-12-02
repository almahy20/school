import { useState, useRef, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  Send, ChevronRight, Clock, CheckCircle2, AlertCircle,
  Loader2, User, School, XCircle, Trash2, MessageCircle, Phone,
  Check, CheckCheck, ExternalLink, ArrowDown
} from 'lucide-react';
import {
  useConversation,
  useConversationMessagesFlat,
  useSendConversationMessage,
  useMarkConversationRead,
  useDeleteConversationMessage,
  useUpdateConversationStatus,
  type ConversationStatus,
} from '@/hooks/queries/useConversations';
import { useParentChildrenBasic } from '@/hooks/queries';
import { formatDisplayDate } from '@/lib/date-utils';
import { supabase } from '@/integrations/supabase/client';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { ChatRoomShell } from '@/components/chat/ChatRoomShell';

const STATUS_CONFIG: Record<ConversationStatus, { label: string; color: string; icon: React.ElementType }> = {
  open:        { label: 'جديدة',         color: 'bg-rose-50 text-rose-600 border-rose-200',       icon: AlertCircle  },
  in_progress: { label: 'قيد المتابعة',  color: 'bg-amber-50 text-amber-700 border-amber-200',     icon: Clock        },
  resolved:    { label: 'تم الحل',       color: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: CheckCircle2 },
  closed:      { label: 'مغلقة',         color: 'bg-slate-100 text-slate-600 border-slate-200',    icon: XCircle      },
};

// ─── Message Bubble ───────────────────────────────────────────────────────────

function MessageBubble({
  msg,
  isFirstInGroup,
  onDelete,
}: {
  msg: { id: string; sender_role: string; sender_name?: string; content: string; is_read: boolean; created_at: string };
  isFirstInGroup: boolean;
  onDelete?: (id: string) => void;
}) {
  const isAdmin = msg.sender_role === 'admin' || msg.sender_role === 'teacher';

  return (
    <div
      className={cn(
        'flex items-end gap-2 group',
        isAdmin ? 'flex-row-reverse' : 'flex-row',
        isFirstInGroup ? 'mt-3' : 'mt-1',
      )}
    >
      <div className="w-7 shrink-0">
        {isFirstInGroup && (
          <div
            className={cn(
              'w-7 h-7 rounded-full flex items-center justify-center shadow-xs',
              isAdmin ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-200 text-slate-600',
            )}
          >
            {isAdmin ? <School className="w-3.5 h-3.5" /> : <User className="w-3.5 h-3.5" />}
          </div>
        )}
      </div>

      <div className={cn('max-w-[82%] sm:max-w-[70%] flex flex-col', isAdmin ? 'items-end' : 'items-start')}>
        {isFirstInGroup && (
          <span className="text-[10px] font-bold text-slate-500 px-1.5 mb-0.5">
            {isAdmin ? `الإدارة${msg.sender_name ? ` — ${msg.sender_name}` : ''}` : (msg.sender_name || 'ولي أمر')}
          </span>
        )}

        <div className={cn('flex items-end gap-1.5', isAdmin ? 'flex-row' : 'flex-row-reverse')}>
          {onDelete && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <button
                  type="button"
                  title="حذف الرسالة"
                  className="p-1.5 rounded-lg text-slate-300 hover:text-rose-500 hover:bg-white/80 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </AlertDialogTrigger>
              <AlertDialogContent className="rounded-3xl" dir="rtl">
                <AlertDialogHeader>
                  <AlertDialogTitle className="text-right font-black">حذف الرسالة</AlertDialogTitle>
                  <AlertDialogDescription className="text-right font-medium">
                    هل أنت متأكد من حذف هذه الرسالة من المحادثة؟
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter className="flex-row-reverse gap-2">
                  <AlertDialogAction onClick={() => onDelete(msg.id)} className="bg-rose-600 hover:bg-rose-700 rounded-xl font-black">
                    حذف
                  </AlertDialogAction>
                  <AlertDialogCancel className="rounded-xl font-bold">إلغاء</AlertDialogCancel>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          <div
            className={cn(
              'px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed shadow-sm',
              isAdmin
                ? cn('bg-indigo-600 text-white', isFirstInGroup ? 'rounded-tr-sm' : '')
                : cn('bg-white text-slate-800 border border-slate-200/70', isFirstInGroup ? 'rounded-tl-sm' : ''),
            )}
          >
            <p className="whitespace-pre-wrap break-words">{msg.content}</p>
            <div className={cn('flex items-center justify-end gap-1 mt-1', isAdmin ? 'text-indigo-200' : 'text-slate-400')}>
              <span className="text-[9px] font-medium">
                {new Date(msg.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
              </span>
              {isAdmin && (
                msg.is_read
                  ? <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
                  : <Check className="w-3 h-3 text-indigo-200" />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function AdminConversationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: conversation, isLoading: convsLoading } = useConversation(id ?? null);
  const {
    data: messages = [],
    isLoading: msgsLoading,
    hasPreviousPage,
    fetchPreviousPage,
    isFetchingPreviousPage,
  } = useConversationMessagesFlat(id ?? null);
  const { data: parentChildren = [] } = useParentChildrenBasic(
    conversation?.parent_id,
    conversation?.parent_phone ?? null,
  );

  const sendMessage = useSendConversationMessage();
  const markRead = useMarkConversationRead();
  const deleteMessage = useDeleteConversationMessage();
  const updateStatus = useUpdateConversationStatus();

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    requestAnimationFrame(() => {
      bottomRef.current?.scrollIntoView({ behavior, block: 'end' });
    });
  }, []);

  useEffect(() => {
    if (!id || !user?.id) return;
    const db = supabase as any;
    db.from('notifications')
      .update({ is_read: true })
      .eq('user_id', user.id)
      .eq('is_read', false)
      .contains('metadata', { conversation_id: id })
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ['notifications-unread-counts', user.id] });
        queryClient.invalidateQueries({ queryKey: ['notifications', user.id] });
      });
  }, [id, user?.id, queryClient]);

  useEffect(() => {
    if (conversation?.unread_by_admin && conversation.unread_by_admin > 0) {
      markRead.mutate({ conversationId: conversation.id, asRole: 'admin' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.id]);

  useEffect(() => {
    scrollToBottom('smooth');
  }, [messages.length, scrollToBottom]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 180);
  };

  const handleSend = async () => {
    const t = text.trim();
    if (!t || sendMessage.isPending || !id) return;
    setText('');
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    try {
      await sendMessage.mutateAsync({ conversationId: id, content: t });
    } catch (err: unknown) {
      void err;
    }
  };

  const handleStatusChange = (nextStatus: ConversationStatus) => {
    if (!conversation?.id) return;
    updateStatus.mutate({ id: conversation.id, status: nextStatus });
  };

  if (convsLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-4" dir="rtl">
        <MessageCircle className="w-12 h-12 text-slate-300" />
        <p className="text-sm font-black text-slate-500">لم يتم العثور على المحادثة</p>
        <Button variant="outline" onClick={() => navigate('/manage-conversations')} className="rounded-2xl font-bold text-sm">
          العودة لمركز الرسائل
        </Button>
      </div>
    );
  }

  const cfg = STATUS_CONFIG[conversation.status];
  const StatusIcon = cfg.icon;
  const studentLabels: string[] =
    (parentChildren as any[]).length > 0
      ? (parentChildren as any[]).map((c) => c.name).filter(Boolean)
      : conversation.student_name
        ? [conversation.student_name]
        : [];

  return (
    <ChatRoomShell onKeyboardResize={() => scrollToBottom('auto')}>
      {/* ── Two-Row Spacious Header (Full Parent Name & Children Never Clip) ─ */}
      <header className="shrink-0 bg-white border-b border-slate-100 shadow-xs z-20 px-3.5 sm:px-5 py-2.5 space-y-2">
        {/* Row 1: Back + Avatar + Full Parent Name + Phone Call */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => navigate('/manage-conversations')}
              className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 transition-colors shrink-0"
              title="العودة للقائمة"
            >
              <ChevronRight className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={() => navigate(`/parents/${conversation.parent_id}`)}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-right group"
              title="عرض ملف ولي الأمر"
            >
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-700 font-black text-sm shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                {conversation.parent_name?.[0] ?? <User className="w-4 h-4" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="text-sm sm:text-base font-black text-slate-900 leading-snug break-words group-hover:text-indigo-600 transition-colors">
                    {conversation.parent_name}
                  </p>
                  <ExternalLink className="w-3 h-3 text-slate-300 group-hover:text-indigo-500 shrink-0 hidden sm:inline" />
                </div>
              </div>
            </button>
          </div>

          {conversation.parent_phone && (
            <a
              href={`tel:${conversation.parent_phone}`}
              title={`اتصال بـ ${conversation.parent_phone}`}
              className="w-9 h-9 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center justify-center transition-colors shrink-0"
            >
              <Phone className="w-4 h-4" />
            </a>
          )}
        </div>

        {/* Row 2: Student Names + Subject + Compact Status Picker */}
        <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-50">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
            {studentLabels.slice(0, 3).map((stName, idx) => (
              <Badge
                key={idx}
                className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 text-[10px] font-bold border-none"
              >
                {stName}
              </Badge>
            ))}
            {studentLabels.length > 3 && (
              <span className="text-[10px] font-black text-indigo-500">+{studentLabels.length - 3}</span>
            )}
            <span className="text-[11px] text-slate-500 font-medium truncate">
              {conversation.subject}
            </span>
          </div>

          <Select
            value={conversation.status}
            onValueChange={(val) => handleStatusChange(val as ConversationStatus)}
            disabled={updateStatus.isPending}
          >
            <SelectTrigger className={cn('h-7 px-2.5 rounded-lg border text-[11px] font-black gap-1 w-auto shrink-0', cfg.color)}>
              <StatusIcon className="w-3 h-3 shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent dir="rtl" className="rounded-2xl">
              {(['open', 'in_progress', 'resolved', 'closed'] as ConversationStatus[]).map((st) => {
                const stCfg = STATUS_CONFIG[st];
                return (
                  <SelectItem key={st} value={st} className="text-xs font-bold rounded-xl">
                    {stCfg.label}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
      </header>

      {/* ── Messages Canvas ───────────────────────────────────────────────── */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 py-4 bg-[#EFEAE2]/55 relative"
      >
        {msgsLoading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
            <div className="w-12 h-12 rounded-2xl bg-white shadow-sm flex items-center justify-center">
              <MessageCircle className="w-6 h-6 text-slate-300" />
            </div>
            <p className="text-sm font-black text-slate-500">لا توجد رسائل في هذه المحادثة بعد</p>
          </div>
        ) : (
          <div className="max-w-3xl mx-auto pb-2">
            {hasPreviousPage && (
              <div className="flex justify-center mb-4">
                <button
                  onClick={() => fetchPreviousPage()}
                  disabled={isFetchingPreviousPage}
                  className="flex items-center gap-2 text-xs font-bold text-indigo-600 px-4 py-1.5 rounded-full bg-white border border-slate-200 shadow-xs hover:bg-indigo-50 transition-colors disabled:opacity-50"
                >
                  {isFetchingPreviousPage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : '↑'}
                  تحميل رسائل أقدم
                </button>
              </div>
            )}

            {messages.map((msg, i) => {
              const prev = messages[i - 1];
              const showDate =
                i === 0 ||
                (prev && new Date(msg.created_at).toDateString() !== new Date(prev.created_at).toDateString());
              const prevIsAdmin = prev ? prev.sender_role === 'admin' || prev.sender_role === 'teacher' : null;
              const currIsAdmin = msg.sender_role === 'admin' || msg.sender_role === 'teacher';
              const isFirstInGroup = showDate || prevIsAdmin !== currIsAdmin;

              return (
                <div key={msg.id}>
                  {showDate && (
                    <div className="flex justify-center my-4">
                      <span className="text-[10px] font-black text-slate-500 bg-white/90 border border-slate-200/70 px-3 py-1 rounded-full shadow-xs">
                        {formatDisplayDate(msg.created_at, { day: 'numeric', month: 'long', year: 'numeric' })}
                      </span>
                    </div>
                  )}
                  <MessageBubble
                    msg={msg}
                    isFirstInGroup={isFirstInGroup}
                    onDelete={(msgId) => deleteMessage.mutate(msgId)}
                  />
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}

        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="sticky bottom-3 mr-auto ml-2 w-9 h-9 rounded-full bg-white border border-slate-200 shadow-md flex items-center justify-center text-slate-600 hover:text-indigo-600"
            title="النزول لآخر رسالة"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* ── Composer Bar ──────────────────────────────────────────────────── */}
      {conversation.status !== 'closed' ? (
        <div className="shrink-0 px-3.5 sm:px-5 py-2.5 bg-white border-t border-slate-100 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]">
          <div className="flex items-end gap-2">
            <Textarea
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
              placeholder="اكتب ردك لولي الأمر..."
              rows={1}
              className="flex-1 min-h-[44px] max-h-[120px] resize-none rounded-2xl border-slate-200 bg-slate-50 focus:bg-white text-sm font-medium px-4 py-3 transition-all"
            />
            <Button
              onClick={handleSend}
              disabled={!text.trim() || sendMessage.isPending}
              size="icon"
              className="w-11 h-11 rounded-2xl bg-indigo-600 hover:bg-indigo-700 shrink-0 disabled:opacity-40 shadow-sm"
            >
              {sendMessage.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4 -rotate-45" />
              )}
            </Button>
          </div>
        </div>
      ) : (
        <div className="shrink-0 px-4 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.5rem)]">
          <p className="text-xs font-bold text-slate-500">تم إغلاق هذه المحادثة</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => handleStatusChange('open')}
            className="h-8 rounded-xl text-xs font-black"
          >
            إعادة فتح المحادثة
          </Button>
        </div>
      )}
    </ChatRoomShell>
  );
}
