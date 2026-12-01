import { useQuery, useMutation, useQueryClient, keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
// ─── Constants ────────────────────────────────────────────────────────────────
/** الحد الأقصى لعدد المحادثات المُحمَّلة دفعة واحدة في القائمة */
const CONVERSATIONS_PAGE_SIZE = 50;
/** عدد الرسائل المُحمَّلة في كل صفحة داخل المحادثة الواحدة */
const MESSAGES_PAGE_SIZE = 50;
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { realtimeEngine } from '@/lib/RealtimeEngine';
import { useAuth } from '@/contexts/AuthContext';
import { logger } from '@/utils/logger';
import { useEffect, useMemo } from 'react';
import { useDeferredSecondaryQueries } from '@/hooks/useDeferredSecondaryQueries';
import { sendPushToUser, sendPushToUsers } from '@/utils/pushNotifications';

const db = supabase as any;

// ─── Types ────────────────────────────────────────────────────────────────────

export type ConversationStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type ConversationPriority = 'low' | 'normal' | 'high' | 'urgent';
export type SenderRole = 'parent' | 'admin' | 'teacher';

export interface Conversation {
  id: string;
  school_id: string;
  parent_id: string;
  student_id: string | null;
  subject: string;
  status: ConversationStatus;
  priority: ConversationPriority;
  last_message_at: string;
  last_message_preview: string | null;
  unread_by_admin: number;
  unread_by_parent: number;
  messages_count: number;
  created_at: string;
  updated_at: string;
  // Joined fields
  parent_name?: string;
  parent_phone?: string;
  student_name?: string;
}

export interface ConversationMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_role: SenderRole;
  content: string;
  is_read: boolean;
  deleted_by_admin: boolean;
  deleted_at: string | null;
  created_at: string;
  // Joined
  sender_name?: string;
}

// ─── Queries ─────────────────────────────────────────────────────────────────

/** قائمة المحادثات للأدمن */
export function useAdminConversations(status: string = 'all', search: string = '') {
  const { user, session } = useAuth();
  const queryKey = ['conversations', 'admin', user?.schoolId, status, search];

  return useQuery<Conversation[]>({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId) return [];

      let q = db
        .from('conversations')
        .select(`
          id, school_id, parent_id, student_id, subject, status, priority,
          last_message_at, last_message_preview, unread_by_admin, unread_by_parent,
          messages_count, created_at, updated_at,
          parent:profiles!conversations_parent_id_fkey(full_name, phone),
          student:students!conversations_student_id_fkey(name)
        `)
        .eq('school_id', user.schoolId);

      if (status !== 'all') q = q.eq('status', status);
      if (search.trim()) {
        q = q.ilike('subject', `%${search}%`);
      }

      const { data, error } = await q
        .order('last_message_at', { ascending: false })
        .limit(CONVERSATIONS_PAGE_SIZE);
      if (error) throw error;

      return (data || []).map((c: any) => ({
        ...c,
        parent_name:  c.parent?.full_name || 'ولي أمر',
        parent_phone: c.parent?.phone || '',
        student_name: c.student?.name || null,
      })) as Conversation[];
    },
    enabled: !!(session && user?.schoolId),
    staleTime: 5 * 1000,
    refetchInterval: 15000, // ???? ???? ???? ?????? ????????? ????? Realtime ????
    refetchOnWindowFocus: true,
    placeholderData: (prev: any) => prev,
  });
}

/** محادثة واحدة بالـ ID — للأدمن */
export function useConversation(conversationId: string | null | undefined) {
  const { session } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!conversationId) return;
    return realtimeEngine.subscribe(
      'conversations',
      (payload: any) => {
        queryClient.setQueryData(
          ['conversation', conversationId],
          (old: Conversation | null | undefined) => old ? { ...old, ...payload.new } : old
        );
      },
      { event: 'UPDATE', filter: `id=eq.${conversationId}` }
    );
  }, [conversationId, queryClient]);

  return useQuery<Conversation | null>({
    queryKey: ['conversation', conversationId],
    queryFn: async () => {
      if (!conversationId) return null;
      const { data, error } = await db
        .from('conversations')
        .select(`
          *,
          parent:profiles!conversations_parent_id_fkey(full_name, phone),
          student:students!conversations_student_id_fkey(name)
        `)
        .eq('id', conversationId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        ...data,
        parent_name:  data.parent?.full_name || 'ولي أمر',
        parent_phone: data.parent?.phone || '',
        student_name: data.student?.name || null,
      } as Conversation;
    },
    enabled: !!(session && conversationId),
    staleTime: 30 * 1000,
    placeholderData: (prev: any) => prev,
  });
}

/** قائمة محادثات ولي الأمر */
export function useParentConversations() {
  const { user, session } = useAuth();
  const queryKey = ['conversations', 'parent', user?.id];

  return useQuery<Conversation[]>({
    queryKey,
    queryFn: async () => {
      if (!user?.id) return [];

      const { data, error } = await db
        .from('conversations')
        .select(`
          *,
          student:students!conversations_student_id_fkey(name)
        `)
        .eq('parent_id', user.id)
        .order('last_message_at', { ascending: false })
        .limit(CONVERSATIONS_PAGE_SIZE);

      if (error) throw error;

      return (data || []).map((c: any) => ({
        ...c,
        student_name: c.student?.name || null,
      })) as Conversation[];
    },
    enabled: !!(session && user?.id),
    staleTime: 5 * 1000,
    refetchInterval: 15000, // ???? ???? ???? ?????? ????????? ????? Realtime ????
    refetchOnWindowFocus: true,
    placeholderData: (prev: any) => prev,
  });
}

/** رسائل محادثة واحدة — infinite scroll من الأقدم للأحدث */
export function useConversationMessages(conversationId: string | null) {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['conversation-messages', conversationId], [conversationId]);

  // Realtime للرسائل الجديدة — يُضاف مباشرة بدون refetch عبر القناة الموحدة
  useEffect(() => {
    if (!conversationId || !user?.id) return;

    const un1 = realtimeEngine.subscribe(
      'conversation_messages',
      (payload: any) => {
        // أضف الرسالة الجديدة لآخر صفحة في الـ cache مباشرة لسرعة فورية (<100ms)
        queryClient.setQueryData(queryKey, (old: any) => {
          if (!old?.pages?.length) {
            queryClient.invalidateQueries({ queryKey });
            return old;
          }
          const pages = [...old.pages];
          const lastPage = pages[pages.length - 1];
          // تجنب التكرار
          if (lastPage.some((m: ConversationMessage) => m.id === payload.new?.id)) return old;
          pages[pages.length - 1] = [...lastPage, payload.new as ConversationMessage];
          return { ...old, pages };
        });

        // تحديث إضافي فوري لجلب بيانات المرسل وقوائم المحادثات
        queryClient.invalidateQueries({ queryKey, refetchType: 'active' });
        queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
        queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
        queryClient.invalidateQueries({ queryKey: ['conversations-parent-unread'] });
      },
      { event: 'INSERT', filter: `conversation_id=eq.${conversationId}` }
    );

    const un2 = realtimeEngine.subscribe(
      'conversation_messages',
      () => {
        queryClient.invalidateQueries({ queryKey });
      },
      { event: 'UPDATE', filter: `conversation_id=eq.${conversationId}` }
    );

    return () => {
      un1();
      un2();
    };
  }, [conversationId, user?.id, queryClient, queryKey]);

  const infiniteQuery = useInfiniteQuery<ConversationMessage[]>({
    queryKey,
    initialPageParam: null as string | null,
    // cursor = created_at لآخر رسالة في الصفحة السابقة (تحميل تنازلياً ثم نعكس)
    getNextPageParam: (firstPage) =>
      firstPage.length === MESSAGES_PAGE_SIZE ? firstPage[0].created_at : undefined,
    queryFn: async ({ pageParam }) => {
      if (!conversationId) return [];

      let q = db
        .from('conversation_messages')
        .select(`
          *,
          sender:profiles!conversation_messages_sender_id_fkey(full_name)
        `)
        .eq('conversation_id', conversationId)
        .eq('deleted_by_admin', false)
        .order('created_at', { ascending: false })   // أحدث أولاً لجلب الصفحة الأخيرة
        .limit(MESSAGES_PAGE_SIZE);

      // cursor-based pagination: أجلب الرسائل الأقدم من cursor
      if (pageParam) {
        q = q.lt('created_at', pageParam);
      }

      const { data, error } = await q;
      if (error) throw error;

      // أعِد الترتيب تصاعدياً (الأقدم أولاً) للعرض الصحيح في الـ chat
      return (data || [])
        .reverse()
        .map((m: any) => ({
          ...m,
          sender_name: m.sender?.full_name || 'مجهول',
        })) as ConversationMessage[];
    },
    enabled: !!(session && conversationId),
    staleTime: 0, // داخل الشات: البيانات تعتبر فورية ويتم جلبها فوراً
    refetchInterval: 2500, // استطلاع دوري فائق السرعة كل 2.5 ثانية كشبكة أمان
    refetchOnWindowFocus: true,
  });

  // دمج كل الصفحات في array واحد مرتب تصاعدياً
  const allMessages = useMemo(
    () => (infiniteQuery.data?.pages ?? []).flat(),
    [infiniteQuery.data]
  );

  return { ...infiniteQuery, allMessages };
}

/**
 * Helper: للـ components التي تتوقع `data: ConversationMessage[]` مباشرة (backward-compat)
 * تُرجع نفس object مع `data` كـ alias لـ `allMessages`
 */
export function useConversationMessagesFlat(conversationId: string | null) {
  const query = useConversationMessages(conversationId);
  return {
    ...query,
    data: query.allMessages,
    isLoading: query.isLoading,
    error: query.error,
  };
}

// ─── Mutations ────────────────────────────────────────────────────────────────

/** إنشاء محادثة جديدة من ولي الأمر */
export function useCreateConversation() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      subject,
      studentId,
      firstMessage,
    }: {
      subject: string;
      studentId?: string;
      firstMessage: string;
    }) => {
      if (!user?.id || !user?.schoolId) throw new Error('بيانات المستخدم غير مكتملة');

      // 1. إنشاء المحادثة
      const { data: conv, error: convErr } = await db
        .from('conversations')
        .insert({
          school_id:  user.schoolId,
          parent_id:  user.id,
          student_id: studentId || null,
          subject:    subject.trim(),
          status:     'open',
          priority:   'normal',
        })
        .select()
        .single();

      if (convErr) throw convErr;

      // 2. إضافة أول رسالة
      const { data: firstMsg, error: msgErr } = await db
        .from('conversation_messages')
        .insert({
          conversation_id: conv.id,
          sender_id:       user.id,
          sender_role:     'parent',
          content:         firstMessage.trim(),
        })
        .select('id')
        .single();

      if (msgErr) throw msgErr;

      // Fire-and-forget push notification to school admins
      void (async () => {
        try {
          const { data: adminRows } = await db
            .from('user_roles')
            .select('user_id')
            .eq('school_id', user.schoolId)
            .eq('role', 'admin');
          const adminIds = (adminRows || []).map((r: any) => r.user_id).filter(Boolean);
          if (adminIds.length > 0) {
            await sendPushToUsers({
              userIds: adminIds,
              title: `رسالة جديدة من ${user.fullName || 'ولي أمر'}`,
              body: firstMessage.trim().slice(0, 140),
              url: `/manage-conversations/${conv.id}`,
              type: 'conversation_new_message',
              conversationId: conv.id,
              dedupKey: firstMsg?.id ? `conv-msg-${firstMsg.id}` : undefined,
            });
          }
        } catch (pushErr) {
          logger.warn('[useCreateConversation] Direct push warning:', pushErr);
        }
      })();

      return conv;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['conversations-parent-unread'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err: any) => {
      toast.error('حدث خطأ أثناء إنشاء المحادثة', { description: err.message });
    },
  });
}

/** إرسال رسالة في محادثة */
export function useSendConversationMessage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      content,
    }: {
      conversationId: string;
      content: string;
    }) => {
      if (!user?.id) throw new Error('المستخدم غير مسجّل الدخول');

      const senderRole: SenderRole =
        user.role === 'admin' || user.role === 'teacher' ? user.role : 'parent';

      const { data, error } = await db
        .from('conversation_messages')
        .insert({
          conversation_id: conversationId,
          sender_id:       user.id,
          sender_role:     senderRole,
          content:         content.trim(),
        })
        .select()
        .single();

      if (error) throw error;

      // Fire-and-forget push notification so recipients get background alerts immediately
      void (async () => {
        try {
          const { data: convRow } = await db
            .from('conversations')
            .select('parent_id, school_id')
            .eq('id', conversationId)
            .maybeSingle();

          if (!convRow) return;

          const bodyPreview = content.trim().slice(0, 140);
          const dedupKey = data?.id ? `conv-msg-${data.id}` : undefined;

          if (senderRole === 'admin' || senderRole === 'teacher') {
            if (convRow.parent_id && convRow.parent_id !== user.id) {
              await sendPushToUser({
                userId: convRow.parent_id,
                title: 'رد جديد من إدارة المدرسة',
                body: bodyPreview,
                url: '/conversations?chat=admin',
                type: 'conversation_admin_reply',
                conversationId,
                dedupKey,
              });
            }
          } else {
            const { data: adminRows } = await db
              .from('user_roles')
              .select('user_id')
              .eq('school_id', convRow.school_id)
              .eq('role', 'admin');
            const adminIds = (adminRows || [])
              .map((r: any) => r.user_id)
              .filter((uid: string) => uid && uid !== user.id);

            if (adminIds.length > 0) {
              await sendPushToUsers({
                userIds: adminIds,
                title: `رسالة جديدة من ${user.fullName || 'ولي أمر'}`,
                body: bodyPreview,
                url: `/manage-conversations/${conversationId}`,
                type: 'conversation_new_message',
                conversationId,
                dedupKey,
              });
            }
          }
        } catch (pushErr) {
          logger.warn('[useSendConversationMessage] Direct push warning:', pushErr);
        }
      })();

      return data;
    },
    onSuccess: (_, variables) => {
      // Realtime handles the update, but invalidate as safety net
      queryClient.invalidateQueries({ queryKey: ['conversation-messages', variables.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['conversations-parent-unread'] });
    },
    onError: (err: any) => {
      toast.error('فشل إرسال الرسالة', { description: err.message });
    },
  });
}

/** بدء أو فتح محادثة من طرف الإدارة مع ولي أمر */
export function useAdminStartOrOpenConversation() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      parentId,
      subject,
      firstMessage,
    }: {
      parentId: string;
      subject?: string;
      firstMessage: string;
    }) => {
      if (!user?.id || !user?.schoolId) throw new Error('بيانات المستخدم غير مكتملة');
      if (!parentId) throw new Error('يرجى اختيار ولي الأمر');

      const { data: existing } = await db
        .from('conversations')
        .select('id, status')
        .eq('school_id', user.schoolId)
        .eq('parent_id', parentId)
        .neq('status', 'closed')
        .order('last_message_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      let conversationId = existing?.id as string | undefined;

      if (!conversationId) {
        const title = (subject || firstMessage.trim().slice(0, 60) || 'تواصل من إدارة المدرسة').trim();
        const { data: conv, error: convErr } = await db
          .from('conversations')
          .insert({
            school_id: user.schoolId,
            parent_id: parentId,
            subject: title,
            status: 'open',
            priority: 'normal',
          })
          .select('id')
          .single();
        if (convErr) throw convErr;
        conversationId = conv.id;
      }

      const trimmed = firstMessage.trim();
      const { data: msg, error: msgErr } = await db
        .from('conversation_messages')
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          sender_role: user.role === 'teacher' ? 'teacher' : 'admin',
          content: trimmed,
        })
        .select('id')
        .single();
      if (msgErr) throw msgErr;

      void sendPushToUser({
        userId: parentId,
        title: 'رسالة جديدة من إدارة المدرسة',
        body: trimmed.slice(0, 140),
        url: '/conversations?chat=admin',
        type: 'conversation_admin_reply',
        conversationId,
        dedupKey: msg?.id ? `conv-msg-${msg.id}` : undefined,
      }).catch((pushErr) => {
        logger.warn('[useAdminStartOrOpenConversation] Direct push warning:', pushErr);
      });

      return { conversationId };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
    },
    onError: (err: any) => {
      toast.error('تعذر بدء المحادثة', { description: err.message });
    },
  });
}

/** تغيير حالة المحادثة (أدمن فقط) */
export function useUpdateConversationStatus() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      status,
      priority,
    }: {
      id: string;
      status?: ConversationStatus;
      priority?: ConversationPriority;
    }) => {
      const updates: any = { updated_at: new Date().toISOString() };
      if (status)   updates.status   = status;
      if (priority) updates.priority = priority;

      const { data, error } = await db
        .from('conversations')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      toast.success('تم تحديث الحالة');
    },
    onError: (err: any) => {
      toast.error('فشل تحديث الحالة', { description: err.message });
    },
  });
}

/** حذف رسالة (soft delete — أدمن فقط) */
export function useDeleteConversationMessage() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (messageId: string) => {
      const { error } = await db
        .from('conversation_messages')
        .update({ deleted_by_admin: true, deleted_at: new Date().toISOString() })
        .eq('id', messageId);

      if (error) throw error;
    },
    onSuccess: (_, messageId) => {
      // Remove from cache optimistically
      queryClient.setQueriesData(
        { queryKey: ['conversation-messages'], exact: false },
        (old: ConversationMessage[] | undefined) =>
          old ? old.filter(m => m.id !== messageId) : old
      );
      toast.success('تم حذف الرسالة');
    },
    onError: (err: any) => {
      toast.error('فشل حذف الرسالة', { description: err.message });
    },
  });
}

/** تعليم رسائل المحادثة كمقروءة */
export function useMarkConversationRead() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      conversationId,
      asRole,
    }: {
      conversationId: string;
      asRole: 'admin' | 'parent';
    }) => {
      // Reset unread counter
      const updates: any = {};
      if (asRole === 'admin')  updates.unread_by_admin  = 0;
      if (asRole === 'parent') updates.unread_by_parent = 0;

      const { error } = await db
        .from('conversations')
        .update(updates)
        .eq('id', conversationId);

      if (error) throw error;

      // Mark individual messages as read
      const senderRoleToMark = asRole === 'admin' ? 'parent' : 'admin';
      await db
        .from('conversation_messages')
        .update({ is_read: true })
        .eq('conversation_id', conversationId)
        .eq('sender_role', senderRoleToMark)
        .eq('is_read', false);
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['conversations'], exact: false });
      queryClient.invalidateQueries({ queryKey: ['conversation-messages', vars.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations-unread-count'] });
      queryClient.invalidateQueries({ queryKey: ['conversations-parent-unread'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-counts'] });
    },
  });
}

/** عدد المحادثات غير المقروءة للأدمن */
export function useUnreadConversationsCount() {
  const { user, session } = useAuth();
  // ⚡ شارة غير حرجة — نؤجّلها حتى لا تُزاحم استعلامات المحتوى الأساسي
  const deferredReady = useDeferredSecondaryQueries();

  return useQuery<number>({
    queryKey: ['conversations-unread-count', user?.schoolId],
    queryFn: async () => {
      if (!user?.schoolId) return 0;
      const { count, error } = await db
        .from('conversations')
        .select('*', { count: 'exact', head: true })
        .eq('school_id', user.schoolId)
        .gt('unread_by_admin', 0);

      if (error) return 0;
      return count || 0;
    },
    enabled: !!(deferredReady && session && user?.schoolId && user?.role === 'admin'),
    staleTime: 60 * 1000,
    // ✅ FIX: Removed refetchInterval — RealtimeNotificationsManager already
    //    invalidates 'conversations-unread-count' on new conversation messages
  });
}

/** عدد الرسائل غير المقروءة لولي الأمر (محادثات الإدارة + دردشة الفصول) */
export function useUnreadConversationsParentCount() {
  const { user, session } = useAuth();
  // ⚡ شارة غير حرجة — نؤجّلها حتى لا تُزاحم استعلامات المحتوى الأساسي
  const deferredReady = useDeferredSecondaryQueries();

  return useQuery<number>({
    queryKey: ['conversations-parent-unread', user?.id],
    queryFn: async () => {
      if (!user?.id) return 0;

      // عدد محادثات الإدارة غير المقروءة
      const { count: convCount, error: convErr } = await db
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('parent_id', user.id)
        .gt('unread_by_parent', 0);

      if (convErr) {
        logger.warn('[useParentUnreadConversationsCount] Failed to fetch unread conversations count:', convErr);
      }

      // عدد إشعارات دردشة الفصل غير المقروءة
      const { count: chatCount, error: notifErr } = await db
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('type', 'class_chat_message')
        .eq('is_read', false);

      if (notifErr) {
        logger.warn('[useParentUnreadConversationsCount] Failed to fetch unread chat notifications count:', notifErr);
      }

      return (convCount || 0) + (chatCount || 0);
    },
    enabled: !!(deferredReady && session && user?.id && user?.role === 'parent'),
    staleTime: 30 * 1000,
    // ✅ FIX: Removed refetchInterval — RealtimeNotificationsManager already
    //    invalidates 'conversations-parent-unread' on new messages/class chat
  });
}
