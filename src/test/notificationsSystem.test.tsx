import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import NotificationsPage from '@/pages/NotificationsPage';
import { getNotificationCategory, resolveNotificationRoute } from '@/utils/notifications';

const mockNavigate = vi.fn();
const mockMarkSingleRead = vi.fn();
const mockMarkAllRead = vi.fn();
const mockDeleteNotif = vi.fn();
const mockClearRead = vi.fn();
const mockUpdatePrefs = vi.fn().mockResolvedValue({});

const sampleNotifications = [
  {
    id: 'n1',
    user_id: 'u1',
    type: 'conversation_new_message',
    title: 'رسالة من ولي أمر',
    message: 'استفسار عن اختبار العلوم',
    is_read: false,
    metadata: { conversation_id: 'conv-42', url: '/manage-conversations/conv-42' },
    created_at: new Date().toISOString(),
  },
  {
    id: 'n2',
    user_id: 'u1',
    type: 'new_grade',
    title: 'رصد درجة جديدة',
    message: 'تم رصد درجة مادة الرياضيات',
    is_read: true,
    metadata: { student_id: 'st-9' },
    created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  },
];

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', role: 'admin', schoolId: 's1', notification_prefs: { messages: true, grades: true, attendance: true, fees: true, muted: false } },
  }),
}));

vi.mock('@/hooks/queries/useNotifications', () => ({
  useNotifications: () => ({
    data: { data: sampleNotifications, count: 2 },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useUnreadCounts: () => ({ data: { unread: 1 } }),
  useMarkAllAsRead: () => ({ mutate: mockMarkAllRead, isPending: false }),
  useMarkNotificationAsRead: () => ({ mutate: mockMarkSingleRead, isPending: false }),
  useDeleteNotification: () => ({ mutateAsync: mockDeleteNotif, isPending: false }),
  useClearReadNotifications: () => ({ mutate: mockClearRead, isPending: false }),
}));

vi.mock('@/hooks/queries', () => ({
  useProfile: () => ({ data: null }),
  useUpdateNotificationPrefs: () => ({ mutateAsync: mockUpdatePrefs, isPending: false }),
}));

describe('Upgraded Notifications System & Center', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('categorizes and resolves target routes accurately by role and type', () => {
    expect(getNotificationCategory('conversation_admin_reply')).toBe('messages');
    expect(getNotificationCategory('new_grade')).toBe('grades');
    expect(getNotificationCategory('exam_completed')).toBe('grades');
    expect(getNotificationCategory('attendance_alert')).toBe('attendance');
    expect(getNotificationCategory('fee_payment')).toBe('fees');

    expect(resolveNotificationRoute({ type: 'conversation_new_message', metadata: { conversation_id: 'c7' } }, 'admin')).toBe('/manage-conversations/c7');
    expect(resolveNotificationRoute({ type: 'new_grade', metadata: { student_id: 'st-1' } }, 'parent')).toBe('/parent/child/st-1');
    expect(resolveNotificationRoute({ type: 'exam_completed', metadata: { class_id: 'cls-5', student_id: 'st-1' } }, 'admin')).toBe('/classes/cls-5');
    expect(resolveNotificationRoute({ type: 'new_fee', metadata: {} }, 'admin')).toBe('/fees');
  });

  it('does not auto-mark all notifications read on mount, marks single read on click, and filters categories', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <NotificationsPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(mockMarkAllRead).not.toHaveBeenCalled();

    // Filter tabs & time buckets render cleanly
    expect(screen.getByText('اليوم')).toBeInTheDocument();
    expect(screen.getByText('أمس')).toBeInTheDocument();

    // Switch to grades tab
    fireEvent.click(screen.getByRole('button', { name: 'الدرجات' }));
    expect(screen.queryByText('رسالة من ولي أمر')).not.toBeInTheDocument();
    expect(screen.getByText('رصد درجة جديدة')).toBeInTheDocument();

    // Switch back to all and click unread notification
    fireEvent.click(screen.getByRole('button', { name: 'الكل' }));
    fireEvent.click(screen.getByText('رسالة من ولي أمر'));

    expect(mockMarkSingleRead).toHaveBeenCalledWith('n1');
    expect(mockNavigate).toHaveBeenCalledWith('/manage-conversations/conv-42');

    // Open preferences drawer and toggle quiet mute
    fireEvent.click(screen.getByRole('button', { name: /التفضيلات/i }));
    await waitFor(() => {
      expect(screen.getByText('تخصيص استقبال الإشعارات')).toBeInTheDocument();
    });
    expect(screen.getByText('صوت التنبيهات')).toBeInTheDocument();
    expect(screen.getByText('كتم الإشعارات الخارجية')).toBeInTheDocument();
  });
});
