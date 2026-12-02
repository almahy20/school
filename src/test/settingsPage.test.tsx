import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import SettingsPage from '@/pages/SettingsPage';

let mockUser: any = {
  id: 'u-parent',
  fullName: 'أحمد محمد',
  phone: '01000000000',
  role: 'parent',
  schoolId: 's1',
  isSuperAdmin: false,
};

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    signOut: vi.fn(),
  }),
}));

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'light', setTheme: vi.fn() }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({
    permission: 'granted' as NotificationPermission,
    isSubscribed: true,
    subscribeToNotifications: vi.fn(),
    unsubscribeFromNotifications: vi.fn(),
  }),
}));

vi.mock('@/hooks/usePWAInstall', () => ({
  usePWAInstall: () => ({ canInstall: false, isStandalone: false, promptInstall: vi.fn() }),
}));

vi.mock('@/hooks/queries', () => ({
  useProfile: () => ({ data: null }),
  useBranding: () => ({ data: { name: 'مدرسة الأوائل', logo_url: '' }, isLoading: false }),
  useUpdateSchool: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe('SettingsPage organization and SQL/test-tool visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const renderSettings = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <MemoryRouter>
        <QueryClientProvider client={qc}>
          <SettingsPage />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  };

  it('hides SQL snippets, developer push-test tools, and admin controls for parents/teachers', () => {
    mockUser = {
      id: 'u-teacher',
      fullName: 'معلم الاختبار',
      phone: '01011111111',
      role: 'teacher',
      schoolId: 's1',
      isSuperAdmin: false,
    };

    renderSettings();

    expect(screen.getByText('إشعارات الجوال والنظام')).toBeInTheDocument();
    expect(screen.getByText('مفعّلة')).toBeInTheDocument();

    // Never expose raw SQL snippet or developer test push panel
    expect(screen.queryByText(/نسخ كود SQL/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Supabase SQL/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/أدوات اختبار وصول الإشعار/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/إرسال إشعار تجريبي/i)).not.toBeInTheDocument();

    // Admin cards stay hidden for teacher
    expect(screen.queryByText('إدارة الكوادر والمستخدمين')).not.toBeInTheDocument();
  });

  it('shows organized branding and admin shortcut cards for school admins without developer SQL tools', async () => {
    mockUser = {
      id: 'u-admin',
      fullName: 'مدير المدرسة',
      phone: '01022222222',
      role: 'admin',
      schoolId: 's1',
      isSuperAdmin: false,
    };

    renderSettings();

    await waitFor(() => {
      expect(screen.getByText('الهوية البصرية للمدرسة')).toBeInTheDocument();
    }, { timeout: 5000 });

    expect(screen.getByText('إدارة الكوادر والمستخدمين')).toBeInTheDocument();
    expect(screen.getByText('حفظ البيانات والخصوصية')).toBeInTheDocument();
    expect(screen.queryByText(/نسخ كود SQL/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/إرسال إشعار تجريبي/i)).not.toBeInTheDocument();
  });
});
