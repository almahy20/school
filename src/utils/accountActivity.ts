export interface LastSeenInfo {
  label: string;
  exactDate: string;
  isOnlineNow: boolean;
  isActiveToday: boolean;
  hasRecordedActivity: boolean;
}

/**
 * Returns the newest valid ISO timestamp from any number of optional candidates.
 */
export function pickLatestTimestamp(
  ...timestamps: Array<string | null | undefined>
): string | null {
  let latestValue: string | null = null;
  let latestMs = -Infinity;

  for (const candidate of timestamps) {
    if (!candidate) continue;
    const ms = new Date(candidate).getTime();
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms;
      latestValue = candidate;
    }
  }

  return latestValue;
}

/**
 * Formats an ISO `last_seen` / `last_sign_in_at` timestamp into an Arabic relative label + exact date.
 */
export function formatLastSeenInfo(lastSeen?: string | null): LastSeenInfo {
  if (!lastSeen) {
    return {
      label: 'لم يسجل دخول بعد',
      exactDate: 'غير مسجل',
      isOnlineNow: false,
      isActiveToday: false,
      hasRecordedActivity: false,
    };
  }

  const date = new Date(lastSeen);
  if (Number.isNaN(date.getTime())) {
    return {
      label: 'غير مسجل',
      exactDate: 'غير مسجل',
      isOnlineNow: false,
      isActiveToday: false,
      hasRecordedActivity: false,
    };
  }

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.max(0, Math.floor(diffMs / 60_000));
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  const exactDate = date.toLocaleString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  let label: string;
  if (diffMins < 10) {
    label = 'نشط الآن';
  } else if (diffMins < 60) {
    label = `منذ ${diffMins} دقيقة`;
  } else if (diffHours < 24) {
    label = `منذ ${diffHours} ${diffHours === 1 ? 'ساعة' : 'ساعات'}`;
  } else if (diffDays < 7) {
    label = `منذ ${diffDays} ${diffDays === 1 ? 'يوم' : 'أيام'}`;
  } else {
    label = date.toLocaleDateString('ar-EG', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  return {
    label,
    exactDate,
    isOnlineNow: diffMins < 10,
    isActiveToday: diffHours < 24,
    hasRecordedActivity: true,
  };
}

export function isRecentlyActive(lastSeen?: string | null, hours = 24): boolean {
  if (!lastSeen) return false;
  const ts = new Date(lastSeen).getTime();
  if (Number.isNaN(ts)) return false;
  return Date.now() - ts <= hours * 60 * 60 * 1000;
}
