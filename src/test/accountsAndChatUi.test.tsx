import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { formatLastSeenInfo, isRecentlyActive } from '@/utils/accountActivity';
import ParentDetailPage from '@/pages/ParentDetailPage';
import TeacherDetailPage from '@/pages/TeacherDetailPage';
import AdminConversationDetailPage from '@/pages/AdminConversationDetailPage';

const mockUpdateStatus = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', role: 'admin', schoolId: 's1', fullName: 'مدير المدرسة' },
    session: { access_token: 'tok' },
  }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/hooks/queries', () => ({
  useParent: () => ({
    data: {
      id: 'p1',
      full_name: 'أحمد ولي أمر',
      phone: '01012345678',
      school_id: 's1',
      created_at: '2026-01-01T00:00:00Z',
      last_seen: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useParentChildrenBasic: () => ({
    data: [{ id: 'st1', name: 'علي أحمد', class_name: 'أولى أ', curriculum: null }],
    isLoading: false,
  }),
  useParentAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateParent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteParent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSendMessage: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAccountActivityStats: () => ({
    data: {
      approvalStatus: 'approved',
      totalNotifications: 10,
      readNotifications: 8,
      lastNotificationAt: '2026-12-01T10:00:00Z',
      pushDevicesCount: 2,
    },
    isLoading: false,
    refetch: vi.fn(),
  }),
  useParentFinancialSummary: () => ({
    data: { totalDue: 2000, totalPaid: 1500, remaining: 500, feesCount: 1, status: 'partial' },
  }),
  useTeacher: () => ({
    data: {
      id: 't1',
      full_name: 'محمد المعلم',
      phone: '01099998888',
      school_id: 's1',
      created_at: '2026-01-10T00:00:00Z',
      last_seen: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      approval_status: 'approved',
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useTeacherClasses: () => ({
    data: [{ id: 'c1', name: 'ثانية ب', grade_level: 'الصف الثاني' }],
    isLoading: false,
  }),
  useTeacherDetailStats: () => ({
    data: { studentCount: 24, curriculumProgress: 70 },
    isLoading: false,
  }),
  useTeacherAction: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteTeacher: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTeacher: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@/hooks/queries/useConversations', () => ({
  useConversation: () => ({
    data: {
      id: 'conv-1',
      parent_id: 'p1',
      parent_name: 'أحمد ولي أمر',
      parent_phone: '01012345678',
      student_name: 'علي أحمد',
      subject: 'متابعة الحضور',
      status: 'open',
      unread_by_admin: 0,
    },
    isLoading: false,
  }),
  useConversationMessagesFlat: () => ({
    data: [
      { id: 'm1', sender_role: 'parent', sender_name: 'أحمد ولي أمر', content: 'السلام عليكم', is_read: true, created_at: '2026-12-01T10:00:00Z' },
      { id: 'm2', sender_role: 'admin', sender_name: 'الإدارة', content: 'وعليكم السلام', is_read: true, created_at: '2026-12-01T10:01:00Z' },
    ],
    isLoading: false,
    hasPreviousPage: false,
    fetchPreviousPage: vi.fn(),
    isFetchingPreviousPage: false,
  }),
  useSendConversationMessage: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMarkConversationRead: () => ({ mutate: vi.fn() }),
  useDeleteConversationMessage: () => ({ mutate: vi.fn() }),
  useUpdateConversationStatus: () => ({ mutate: mockUpdateStatus, isPending: false }),
}));

vi.mock('@/pages/TeachersPage', () => ({
  EditTeacherModal: () => null,
}));

function renderWithRouter(ui: React.ReactElement, path: string, routePattern: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path={routePattern} element={ui} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Account Activity, Governance, & Chat Organization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('formats last_seen timestamps cleanly', () => {
    expect(formatLastSeenInfo(null).label).toBe('لم يسجل دخول بعد');
    const nowInfo = formatLastSeenInfo(new Date(Date.now() - 2 * 60 * 1000).toISOString());
    expect(nowInfo.label).toBe('نشط الآن');
    expect(nowInfo.isOnlineNow).toBe(true);
    expect(isRecentlyActive(new Date().toISOString(), 24)).toBe(true);
  });

  it('renders clean ParentDetailPage with live activity, real governance, and without clutter cards', () => {
    renderWithRouter(<ParentDetailPage />, '/parents/p1', '/parents/:id');

    expect(screen.getByText('أحمد ولي أمر')).toBeInTheDocument();
    expect(screen.getAllByText('نشط الآن').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('مفعّل (2 جهاز)')).toBeInTheDocument();
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(screen.getByText('حوكمة الحساب')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /حذف الحساب نهائياً/i })).toBeInTheDocument();

    // Removed unnecessary filler items
    expect(screen.queryByText('الربط العائلي')).not.toBeInTheDocument();
    expect(screen.queryByText('العنوان السكني')).not.toBeInTheDocument();
    expect(screen.queryByText(/Dossier/i)).not.toBeInTheDocument();
  });

  it('renders clean TeacherDetailPage with activity and governance without filler cards', () => {
    renderWithRouter(<TeacherDetailPage />, '/teachers/t1', '/teachers/:id');

    expect(screen.getByText('محمد المعلم')).toBeInTheDocument();
    expect(screen.getByText('ثانية ب')).toBeInTheDocument();
    expect(screen.getByText('نشاط الحساب')).toBeInTheDocument();
    expect(screen.getByText('حوكمة الحساب')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /حذف الحساب نهائياً/i })).toBeInTheDocument();

    expect(screen.queryByText('موقع العمل')).not.toBeInTheDocument();
    expect(screen.queryByText('ملخص الإشراف')).not.toBeInTheDocument();
  });

  it('renders structured AdminConversationDetailPage with parent header and status controls', () => {
    renderWithRouter(<AdminConversationDetailPage />, '/manage-conversations/conv-1', '/manage-conversations/:id');

    expect(screen.getAllByText('أحمد ولي أمر').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('السلام عليكم')).toBeInTheDocument();
    expect(screen.getByText('وعليكم السلام')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('اكتب ردك لولي الأمر...')).toBeInTheDocument();

    // Delete confirmation opens cleanly
    const deleteBtns = screen.getAllByTitle('حذف الرسالة');
    expect(deleteBtns.length).toBe(2);
    fireEvent.click(deleteBtns[0]);
    expect(screen.getByText('هل أنت متأكد من حذف هذه الرسالة من المحادثة؟')).toBeInTheDocument();
  });
});
