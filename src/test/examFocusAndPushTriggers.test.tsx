import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { getNotificationCategory, resolveNotificationRoute } from '@/utils/notifications';
import ExamTakingView from '@/components/exams/ExamTakingView';
import AppLayout from '@/components/AppLayout';
import type { ElectronicExam } from '@/hooks/queries/useElectronicExams';

let mockScreenState: 'confirm' | 'taking' | 'result' = 'confirm';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'parent-1', fullName: 'ولي أمر', role: 'parent', schoolId: 's1', isSuperAdmin: false },
    session: { access_token: 'tok' },
  }),
}));

vi.mock('@/hooks/queries', () => ({
  useUnreadCounts: () => ({ data: { unread: 2 } }),
  useBranding: () => ({ data: { name: 'مدرسة النور', logo_url: null, theme_color: '#1A3C8F' } }),
}));

vi.mock('@/hooks/queries/useConversations', () => ({
  useUnreadConversationsCount: () => ({ data: 0 }),
  useUnreadConversationsParentCount: () => ({ data: 0 }),
}));

vi.mock('@/hooks/useCleanBranding', () => ({
  useCleanBranding: () => ({ cleanName: 'مدرسة النور', logo: null, themeColor: '#1A3C8F' }),
}));

vi.mock('@/hooks/usePWAInstall', () => ({
  usePWAInstall: () => ({ canInstall: false, isInstalling: false, promptInstall: vi.fn() }),
}));

vi.mock('@/hooks/usePushNotifications', () => ({
  usePushNotifications: () => ({
    permission: 'granted',
    isSubscribed: true,
    subscribeToNotifications: vi.fn(),
    unsubscribeFromNotifications: vi.fn(),
  }),
}));

vi.mock('@/components/Sidebar', () => ({
  default: () => <nav data-testid="app-sidebar">Sidebar Nav</nav>,
}));

vi.mock('@/components/GlobalAnnouncement', () => ({
  GlobalAnnouncement: () => <div data-testid="global-announcement">Announcement</div>,
}));

vi.mock('@/components/PushNotificationPrompt', () => ({
  default: () => <div data-testid="push-prompt">PushPrompt</div>,
}));

vi.mock('@/components/NetworkStatusBanner', () => ({
  default: () => null,
}));

vi.mock('@/components/GlobalSyncIndicator', () => ({
  default: () => null,
}));

vi.mock('@/hooks/useExamRunner', async () => {
  const React = await import('react');
  return {
    useExamRunner: () => {
      const [screenState, setScreenState] = React.useState<'confirm' | 'taking' | 'result'>(mockScreenState);
      return {
        screen: screenState,
        currentQ: 0,
        answers: {},
        timeLeft: 900,
        questionTimeLeft: null,
        perQuestionLimit: null,
        preventBacktracking: false,
        showEndDialog: false,
        setShowEndDialog: vi.fn(),
        submitResult: null,
        tabSwitchCount: 0,
        showCheatWarning: false,
        setShowCheatWarning: vi.fn(),
        cheatWarningMsg: '',
        autoSubmitReason: null,
        isPaused: false,
        questions: [
          {
            id: 'q1',
            exam_id: 'ex-1',
            school_id: 's1',
            question_type: 'true_false',
            question_text: 'الشمس نجم مضيء',
            options: null,
            correct_answer: 'true',
            order_index: 0,
            created_at: '2026-01-01T00:00:00Z',
          },
        ],
        qLoading: false,
        isExpired: false,
        isNotStarted: false,
        isSubmitting: false,
        formatTime: (s: number) => `${Math.floor(s / 60)}:00`,
        updateAnswer: vi.fn(),
        navigateToQ: vi.fn(),
        handleStart: () => setScreenState('taking'),
        handleSubmit: vi.fn(),
      };
    },
  };
});

const sampleExam: ElectronicExam = {
  id: 'ex-1',
  school_id: 's1',
  class_id: 'c1',
  teacher_id: 't1',
  title: 'اختبار العلوم الشهري',
  subject: 'العلوم',
  duration_minutes: 15,
  instructions: null,
  status: 'published',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('Exam Full-Screen Focus Mode & Exam Notification Routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockScreenState = 'confirm';
  });

  it('categorizes new_exam notifications and routes parents to /exams', () => {
    expect(getNotificationCategory('new_exam')).toBe('grades');
    expect(resolveNotificationRoute({ type: 'new_exam', metadata: {} }, 'parent')).toBe('/exams');
  });

  it('hides all app navigation, dropdowns, sidebar, and exit buttons when exam starts', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <MemoryRouter initialEntries={['/exams']}>
        <QueryClientProvider client={qc}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route
                path="/exams"
                element={
                  <ExamTakingView
                    exam={sampleExam}
                    studentId="st-1"
                    studentName="محمد أحمد"
                    onFinish={vi.fn()}
                    onBack={vi.fn()}
                  />
                }
              />
            </Route>
          </Routes>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    // Before starting: App chrome (sidebar, bottom nav, announcement, back button) is visible
    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('global-announcement')).toBeInTheDocument();
    expect(screen.getByText('العودة لقائمة الاختبارات')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('بحث سريع عن الطلاب أو المعلمين...')).toBeInTheDocument();
    expect(screen.getByText('التواصل')).toBeInTheDocument();

    // Start exam
    fireEvent.click(screen.getByRole('button', { name: /ابدأ الاختبار الآن/i }));

    await waitFor(() => {
      expect(screen.getByTestId('exam-taking-fullscreen')).toBeInTheDocument();
    });

    // All navigation controls, search bar, sidebar, bottom nav, prompts, and early exit buttons must be gone
    expect(screen.queryByTestId('app-sidebar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('global-announcement')).not.toBeInTheDocument();
    expect(screen.queryByTestId('push-prompt')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText('بحث سريع عن الطلاب أو المعلمين...')).not.toBeInTheDocument();
    expect(screen.queryByText('العودة لقائمة الاختبارات')).not.toBeInTheDocument();
    expect(screen.queryByText('التواصل')).not.toBeInTheDocument();
    expect(screen.queryByTitle('إنهاء الاختبار')).not.toBeInTheDocument();

    // Exam question is focused & visible
    expect(screen.getByText('الشمس نجم مضيء')).toBeInTheDocument();
  });
});
