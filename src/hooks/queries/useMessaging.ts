import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { logger } from '@/utils/logger';
import { sendPushToUser } from '@/utils/pushNotifications';

export function useProfiles(search = '', page = 1, pageSize = 20) {
  const { user, session } = useAuth();
  const queryKey = ['profiles', user?.schoolId, search, page, pageSize];
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId) return { data: [], count: 0 };
      
      let q = supabase
        .from('profiles')
        .select('id, full_name', { count: 'exact' })
        .eq('school_id', user.schoolId)
        .neq('id', user.id);

      if (search) {
        q = q.ilike('full_name', `%${search}%`);
      }

      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      const { data, error, count } = await q
        .order('full_name')
        .range(from, to);

      if (error) throw error;
      return { data: data || [], count: count || 0 };
    },
    enabled: !!(session && user?.schoolId),
    staleTime: 15 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useSendMessage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  
  return useMutation({
    // التنفيذ المتفائل: إظهار الرسالة في القائمة فوراً
    onMutate: async ({ targets, content, senderName, studentId }: { targets: string[], content: string, senderName?: string, studentId?: string }) => {
      await queryClient.cancelQueries({ queryKey: ['messages', user?.id] });
      const previousMessages = queryClient.getQueryData(['messages', user?.id]);
      
      const optimisticMessages = targets.map((targetId, index) => ({
        id: `temp-msg-${Date.now()}-${index}`,
        sender_id: user?.id,
        receiver_id: targetId,
        content: content.trim(),
        is_read: false,
        created_at: new Date().toISOString(),
        school_id: user?.schoolId,
        student_id: studentId || null,
        sender: { full_name: user?.fullName || 'أنا' },
        receiver: { full_name: 'جاري الإرسال...' } // Placeholder
      }));

      queryClient.setQueriesData({ queryKey: ['messages', user?.id] }, (old: any) => {
        if (!Array.isArray(old)) return [...optimisticMessages];
        return [...optimisticMessages, ...old]; // Prepend new messages
      });

      return { previousMessages };
    },
    onError: (err, newMsg, context) => {
      if (context?.previousMessages) {
        queryClient.setQueriesData({ queryKey: ['messages', user?.id] }, context.previousMessages);
      }
    },
    mutationFn: async ({ targets, content, senderName, studentId }: { targets: string[], content: string, senderName?: string, studentId?: string }) => {
      if (!user?.id || !user?.schoolId) {
        throw new Error('معلومات المستخدم غير مكتملة');
      }

      // 1. Send to messages table
      const messages = targets.map(targetId => ({
        sender_id: user.id,
        receiver_id: targetId,
        content: content.trim(),
        is_read: false,
        school_id: user.schoolId,
        student_id: studentId || null
      }));

      const { data: insertedRows, error: msgError } = await supabase
        .from('messages')
        .insert(messages)
        .select('id, receiver_id');
      if (msgError) {
        logger.error('Message insert error:', msgError);
        throw msgError;
      }

      const senderTitle = `رسالة جديدة من ${senderName || user.fullName || 'إدارة المدرسة'}`;
      const bodyPreview = content.trim().slice(0, 140);

      // Fire-and-forget background push directly so delivery never depends solely on pg_net Vault
      void (async () => {
        try {
          const rows = Array.isArray(insertedRows) && insertedRows.length > 0
            ? insertedRows
            : targets.map((receiver_id) => ({ id: null as string | null, receiver_id }));
          await Promise.allSettled(
            rows.map((row) =>
              sendPushToUser({
                userId: row.receiver_id,
                title: senderTitle,
                body: bodyPreview,
                url: '/messages',
                type: 'broadcast_message',
                dedupKey: row.id ? `msg-${row.id}` : undefined,
              })
            )
          );
        } catch (pushErr) {
          logger.warn('[useSendMessage] Direct background push warning:', pushErr);
        }
      })();

      return { targets, content };
    },
    onSettled: () => {
      // إجبار التحديث بصمت
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      queryClient.invalidateQueries({ queryKey: ['notifications-unread-counts'] });
      queryClient.invalidateQueries({ queryKey: ['admin-activities'] });
    }
  });
}
