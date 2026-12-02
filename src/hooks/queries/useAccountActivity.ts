import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { getAuthToken } from '@/utils/getAuthToken';
import { pickLatestTimestamp } from '@/utils/accountActivity';

export interface AccountActivityStats {
  approvalStatus: 'approved' | 'pending' | 'rejected';
  lastSignInAt: string | null;
  effectiveActivityAt: string | null;
  totalNotifications: number;
  readNotifications: number;
  lastNotificationAt: string | null;
  pushDevicesCount: number;
}

export interface ParentFinancialSummary {
  totalDue: number;
  totalPaid: number;
  remaining: number;
  feesCount: number;
  status: 'paid' | 'partial' | 'unpaid' | 'none';
}

export function useAccountActivityStats(userId: string | undefined | null) {
  const { session } = useAuth();

  return useQuery<AccountActivityStats>({
    queryKey: ['account-activity-stats', userId],
    queryFn: async () => {
      if (!userId) {
        return {
          approvalStatus: 'approved',
          lastSignInAt: null,
          effectiveActivityAt: null,
          totalNotifications: 0,
          readNotifications: 0,
          lastNotificationAt: null,
          pushDevicesCount: 0,
        };
      }

      const [
        roleRes,
        totalNotifRes,
        readNotifRes,
        lastNotifRes,
        pushRes,
        lastConvMsgRes,
        lastClassMsgRes,
        lastExamAttemptRes,
      ] = await Promise.all([
        supabase
          .from('user_roles')
          .select('approval_status')
          .eq('user_id', userId)
          .maybeSingle(),
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId),
        supabase
          .from('notifications')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .eq('is_read', true),
        supabase
          .from('notifications')
          .select('created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('push_subscriptions')
          .select('updated_at, created_at', { count: 'exact' })
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1),
        supabase
          .from('conversation_messages')
          .select('created_at')
          .eq('sender_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('class_chat_messages')
          .select('created_at')
          .eq('sender_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('exam_attempts')
          .select('completed_at, started_at')
          .eq('parent_id', userId)
          .order('started_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const rawStatus = roleRes.data?.approval_status;
      const approvalStatus: 'approved' | 'pending' | 'rejected' =
        rawStatus === 'pending' || rawStatus === 'rejected' ? rawStatus : 'approved';

      const latestPushRow = pushRes.data?.[0];
      const effectiveActivityAt = pickLatestTimestamp(
        latestPushRow?.updated_at,
        latestPushRow?.created_at,
        lastConvMsgRes.data?.created_at,
        lastClassMsgRes.data?.created_at,
        lastExamAttemptRes.data?.completed_at,
        lastExamAttemptRes.data?.started_at,
      );

      return {
        approvalStatus,
        lastSignInAt: null,
        effectiveActivityAt,
        totalNotifications: totalNotifRes.count || 0,
        readNotifications: readNotifRes.count || 0,
        lastNotificationAt: lastNotifRes.data?.created_at || null,
        pushDevicesCount: pushRes.count || 0,
      };
    },
    enabled: !!session && !!userId,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
}

/**
 * Non-blocking background enrichment for auth.users.last_sign_in_at via admin-users Edge Function.
 * Kept separate so Edge Function cold starts never block fast database activity metrics.
 */
export function useAuthLastSignIn(userId: string | undefined | null) {
  const { session } = useAuth();

  return useQuery<string | null>({
    queryKey: ['account-auth-signin', userId],
    queryFn: async () => {
      if (!userId) return null;
      try {
        const token = await getAuthToken();
        if (!token) return null;
        const { data } = await supabase.functions.invoke('admin-users', {
          body: { action: 'get_user_activity', userId },
          headers: { Authorization: `Bearer ${token}` },
        });
        return data?.last_sign_in_at ?? null;
      } catch {
        return null;
      }
    },
    enabled: !!session && !!userId,
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useParentFinancialSummary(studentIds: string[]) {
  const { user, session } = useAuth();
  const idsKey = [...studentIds].sort().join(',');

  return useQuery<ParentFinancialSummary>({
    queryKey: ['parent-financial-summary', idsKey, user?.schoolId],
    queryFn: async () => {
      if (studentIds.length === 0 || !user?.schoolId) {
        return { totalDue: 0, totalPaid: 0, remaining: 0, feesCount: 0, status: 'none' };
      }

      const { data: fees, error } = await supabase
        .from('fees')
        .select('id, amount')
        .eq('school_id', user.schoolId)
        .in('student_id', studentIds);

      if (error) throw error;
      if (!fees || fees.length === 0) {
        return { totalDue: 0, totalPaid: 0, remaining: 0, feesCount: 0, status: 'none' };
      }

      const feeIds = fees.map((f: any) => f.id).filter(Boolean);
      let totalPaid = 0;

      if (feeIds.length > 0) {
        const { data: payments } = await supabase
          .from('fee_payments')
          .select('amount')
          .in('fee_id', feeIds);
        totalPaid = (payments || []).reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);
      }

      const totalDue = fees.reduce((sum: number, f: any) => sum + (Number(f.amount) || 0), 0);
      const remaining = Math.max(0, totalDue - totalPaid);

      const status: ParentFinancialSummary['status'] =
        totalDue === 0
          ? 'none'
          : remaining === 0
            ? 'paid'
            : totalPaid > 0
              ? 'partial'
              : 'unpaid';

      return {
        totalDue,
        totalPaid,
        remaining,
        feesCount: fees.length,
        status,
      };
    },
    enabled: !!session && !!user?.schoolId,
    staleTime: 60 * 1000,
  });
}
