import { logger } from './logger';

const NOTIFICATION_SOUND_KEY = 'notification_sound_enabled_v1';

export function isNotificationSoundEnabled(): boolean {
  try {
    return localStorage.getItem(NOTIFICATION_SOUND_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setNotificationSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(NOTIFICATION_SOUND_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors in private mode
  }
}

export function getNotificationCategory(
  type?: string | null
): 'messages' | 'grades' | 'attendance' | 'fees' | 'system' {
  switch (type) {
    case 'broadcast_message':
    case 'teacher_message':
    case 'conversation_new_message':
    case 'conversation_admin_reply':
    case 'class_chat_message':
      return 'messages';
    case 'new_grade':
    case 'new_exam':
    case 'exam_completed':
      return 'grades';
    case 'attendance_alert':
      return 'attendance';
    case 'new_fee':
    case 'fee_payment':
      return 'fees';
    default:
      return 'system';
  }
}

export function resolveNotificationRoute(
  notification: { type?: string | null; metadata?: Record<string, any> | null },
  userRole?: string | null
): string {
  const metaUrl = notification?.metadata?.url;
  if (typeof metaUrl === 'string' && metaUrl.startsWith('/')) {
    return metaUrl;
  }

  const type = notification?.type;
  const studentId = notification?.metadata?.student_id;

  if (type === 'conversation_admin_reply') return '/conversations?chat=admin';
  if (type === 'conversation_new_message') {
    const convId = notification?.metadata?.conversation_id;
    return convId ? `/manage-conversations/${convId}` : '/manage-conversations';
  }
  if (type === 'class_chat_message') {
    const roomId = notification?.metadata?.room_id;
    return roomId ? `/conversations/class/${roomId}` : '/conversations';
  }
  if (type === 'broadcast_message' || type === 'teacher_message') {
    return userRole === 'parent' ? '/conversations' : '/manage-conversations';
  }
  if (type === 'new_exam') {
    return userRole === 'parent' ? '/exams' : '/classes';
  }
  if (type === 'exam_completed') {
    const classId = notification?.metadata?.class_id;
    if (classId) return `/classes/${classId}`;
    return studentId ? `/students/${studentId}` : '/classes';
  }
  if (type === 'new_grade') {
    if (userRole === 'parent') return studentId ? `/parent/child/${studentId}` : '/';
    return studentId ? `/students/${studentId}` : '/classes';
  }
  if (type === 'attendance_alert') {
    if (userRole === 'parent') return studentId ? `/parent/child/${studentId}` : '/';
    return '/attendance';
  }
  if (type === 'new_fee' || type === 'fee_payment') {
    if (userRole === 'parent') return studentId ? `/parent/child/${studentId}` : '/';
    return '/fees';
  }
  return '/notifications';
}

/**
 * Plays a gentle Web Audio API chime when notification sounds are enabled.
 * Safe in browsers & Android WebView with zero external audio assets.
 */
export const playNotificationSound = () => {
  if (!isNotificationSoundEnabled()) return;
  if (typeof window === 'undefined') return;

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.14, 0.08); // D5
    playTone(880.0, 0.1, 0.22, 0.07); // A5
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Autoplay may be blocked before first user gesture
  }
};

/**
 * Show a local notification.
 * Prefers the Service Worker registration so the notification:
 *  - Works when the app tab is in the background
 *  - Supports the notificationclick handler in sw.js (click-to-navigate)
 *  - Falls back to the basic Notification API if SW is unavailable
 */
export const sendLocalNotification = async (
  title: string,
  body: string,
  options?: { icon?: string; url?: string; tag?: string }
) => {
  if (!('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const icon = options?.icon || '/icons/badge-72.png';
  const url = options?.url || '/notifications';
  const tag = options?.tag || 'general-notification';

  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(title, {
        body,
        icon,
        badge: '/icons/badge-72.png',
        dir: 'rtl',
        tag,
        renotify: true,
        data: { url },
        actions: [
          { action: 'open', title: 'فتح' },
          { action: 'dismiss', title: 'تجاهل' },
        ],
      } as NotificationOptions);
    } else {
      new Notification(title, { body, icon, dir: 'rtl' });
    }
  } catch (err) {
    logger.warn('[Notifications] Failed to show notification:', err);
    try {
      new Notification(title, { body, icon, dir: 'rtl' });
    } catch (_) {
      // Silently ignore
    }
  }
};
