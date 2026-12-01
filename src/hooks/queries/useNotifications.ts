import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useDeferredSecondaryQueries } from '@/hooks/useDeferredSecondaryQueries';

// Cast supabase to 'any' for the notifications table since it's not in the auto-generated types
// but exists in the actual database. This is safe because we control the schema.
const db = supabase as any;

export interface Notification {
  id: string;
  user_id: string;
  school_id?: string | null;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  metadata?: Record<string, any> | null;
  created_at: string;
}

export function useNotifications(page = 1, pageSize = 15) {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ['notifications', user?.id, page, pageSize];
  const countKey = useMemo(() => ['notifications', user?.id, 'total-count'], [user?.id]);
  
  return useQuery<{ data: Notification[]; count: number }>({
    queryKey,
    queryFn: async () => {
      if (!user?.id) return { data: [], count: 0 };
      
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      const cachedCount = queryClient.getQueryData<number>(countKey);
      const needCount = cachedCount === undefined || page === 1;

      const { data, error, count } = await db
        .from('notifications')
        .select(
          'id, user_id, school_id, type, title, message, is_read, metadata, created_at',
          needCount ? { count: 'exact' } : undefined
        )
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .range(from, to);
      
      if (error) throw error;

      let resolvedCount = count ?? cachedCount ?? 0;
      if (count !== null && count !== undefined) {
        queryClient.setQueryData(countKey, count);
        resolvedCount = count;
      }

      return { data: data || [], count: resolvedCount };
    },
    enabled: !!(session && user?.id),
    staleTime: 20 * 1000,
    placeholderData: keepPreviousData,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    retry: 1,
    retryDelay: 1000,
  });
}

// Real-time subscription for notifications is handled exclusively by
// RealtimeNotificationsManager — no hook needed here.

export function useMarkAllAsRead() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  
  return useMutation({
    mutationFn: async () => {
      if (!user?.id) return;
      const { error } = await db
        .from('notifications')
        .update({ is_read: true })
        .eq('user_id', user.id)
        .eq('is_read', false);
      if (error) throw error;
    },
    // ✅ Optimistic Update — updates unread count and notification items in cache immediately
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications-unread-counts', user?.id] });
      await queryClient.cancelQueries({ queryKey: ['notifications'] });

      const previousCounts = queryClient.getQueryData(['notifications-unread-counts', user?.id]) as { unread: number } | undefined;
      const previousNotifications = queryClient.getQueriesData({ queryKey: ['notifications'] });

      // Optimistically update unread count to zero
      queryClient.setQueryData(['notifications-unread-counts', user?.id], {
        unread: 0,
      });

      // Optimistically update all notification items to is_read: true
      queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: any) => {
        if (!old) return old;
        if (Array.isArray(old)) {
          return old.map((n: any) => ({ ...n, is_read: true }));
        }
        if (old.data && Array.isArray(old.data)) {
          return {
            ...old,
            data: old.data.map((n: any) => ({ ...n, is_read: true })),
          };
        }
        return old;
      });

      return { previousCounts, previousNotifications };
    },
    onError: (_err, _vars, context) => {
      // Rollback on error
      if (context?.previousCounts) {
        queryClient.setQueryData(['notifications-unread-counts', user?.id], context.previousCounts);
      }
      if (context?.previousNotifications) {
        context.previousNotifications.forEach(([queryKey, data]) => {
          queryClient.setQueryData(queryKey, data);
        });
      }
    },
    onSuccess: () => {
      toast.success('تم تحديد الكل كمقروء');
    },
  });
}

export function useMarkNotificationAsRead() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (id: string) => {
      if (!user?.id) return;
      const { error } = await db
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id)
        .eq('user_id', user.id);
      if (error) throw error;
    },
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: ['notifications-unread-counts', user?.id] });
      await queryClient.cancelQueries({ queryKey: ['notifications'] });

      const previousCounts = queryClient.getQueryData(['notifications-unread-counts', user?.id]) as { unread: number } | undefined;
      const previousNotifications = queryClient.getQueriesData({ queryKey: ['notifications'] });

      let wasUnread = false;
      for (const [, val] of previousNotifications) {
        const list = Array.isArray(val) ? val : (val as any)?.data;
        const found = Array.isArray(list) ? list.find((n: any) => n.id === id) : null;
        if (found && !found.is_read) {
          wasUnread = true;
          break;
        }
      }

      if (wasUnread && previousCounts) {
        queryClient.setQueryData(['notifications-unread-counts', user?.id], {
          unread: Math.max(0, (previousCounts.unread || 0) - 1),
        });
      }

      queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: any) => {
        if (!old) return old;
        if (Array.isArray(old)) {
          return old.map((n: any) => (n.id === id ? { ...n, is_read: true } : n));
        }
        if (old.data && Array.isArray(old.data)) {
          return {
            ...old,
            data: old.data.map((n: any) => (n.id === id ? { ...n, is_read: true } : n)),
          };
        }
        return old;
      });

      return { previousCounts, previousNotifications };
    },
    onError: (_err, _id, context) => {
      if (context?.previousCounts) {
        queryClient.setQueryData(['notifications-unread-counts', user?.id], context.previousCounts);
      }
      if (context?.previousNotifications) {
        context.previousNotifications.forEach(([key, data]) => {
          queryClient.setQueryData(key, data);
        });
      }
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db
        .from('notifications')
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] });
      const previousNotifications = queryClient.getQueriesData({ queryKey: ['notifications'] });
      const previousCounts = queryClient.getQueryData(['notifications-unread-counts', user?.id]) as { unread: number } | undefined;

      let removedUnread = false;
      for (const [, val] of previousNotifications) {
        const list = Array.isArray(val) ? val : (val as any)?.data;
        const found = Array.isArray(list) ? list.find((n: any) => n.id === id) : null;
        if (found && !found.is_read) {
          removedUnread = true;
          break;
        }
      }

      if (removedUnread && previousCounts) {
        queryClient.setQueryData(['notifications-unread-counts', user?.id], {
          unread: Math.max(0, (previousCounts.unread || 0) - 1),
        });
      }

      queryClient.setQueriesData({ queryKey: ['notifications'] }, (old: any) => {
        if (!old) return old;
        if (Array.isArray(old)) return old.filter((n: any) => n.id !== id);
        if (old.data && Array.isArray(old.data)) {
          return {
            ...old,
            data: old.data.filter((n: any) => n.id !== id),
            count: Math.max(0, (old.count || 0) - 1),
          };
        }
        return old;
      });

      return { previousNotifications, previousCounts };
    },
    onError: (_err, _id, context) => {
      if (context?.previousCounts) {
        queryClient.setQueryData(['notifications-unread-counts', user?.id], context.previousCounts);
      }
      if (context?.previousNotifications) {
        context.previousNotifications.forEach(([key, data]) => {
          queryClient.setQueryData(key, data);
        });
      }
      toast.error('تعذر حذف التنبيه');
    },
    onSuccess: () => {
      toast.success('تم حذف التنبيه');
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.id], exact: false });
      queryClient.refetchQueries({
        queryKey: ['notifications-unread-counts', user?.id],
      });
    },
  });
}

export function useClearReadNotifications() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async () => {
      if (!user?.id) return;
      const { error } = await db
        .from('notifications')
        .delete()
        .eq('user_id', user.id)
        .eq('is_read', true);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success('تم مسح التنبيهات المقروءة');
      queryClient.invalidateQueries({ queryKey: ['notifications', user?.id], exact: false });
    },
    onError: () => {
      toast.error('تعذر مسح التنبيهات المقروءة');
    },
  });
}

export function useUnreadCounts() {
  const { user, session } = useAuth();
  const queryKey = useMemo(() => ['notifications-unread-counts', user?.id], [user?.id]);
  // ⚡ شارة غير حرجة — نؤجّلها حتى لا تُزاحم استعلامات المحتوى الأساسي
  const deferredReady = useDeferredSecondaryQueries();
  
  return useQuery<{ unread: number }>({
    queryKey,
    queryFn: async () => {
      if (!user?.id) return { unread: 0 };
      
      const { count, error } = await db
        .from('notifications')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('is_read', false);

      if (error) throw error;
      return { unread: count || 0 };
    },
    enabled: !!(deferredReady && session && user?.id),
    staleTime: 20 * 1000,
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    refetchOnReconnect: true,
  });
}

// Keep the old ones for compatibility but mark them for deprecation or wrap the new one
export function useUnreadNotificationsCount() {
  const { data } = useUnreadCounts();
  return { data: data?.unread || 0, isLoading: false };
}
