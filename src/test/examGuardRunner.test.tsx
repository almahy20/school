import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, render, screen, fireEvent } from '@testing-library/react';
import { useExamRunner } from '@/hooks/useExamRunner';
import { ExamFooterActions } from '@/components/exams/ExamFooterActions';
import type { ElectronicExam, ExamQuestion } from '@/hooks/queries/useElectronicExams';

const mockSubmitAsync = vi.fn();
const mockFetchDraft = vi.fn();
const mockSaveDraft = vi.fn();
const mockDeleteDraft = vi.fn();
const mockStartExamGuard = vi.fn();
const mockStopExamGuard = vi.fn();

let nativeMode = false;
let nativeHandlers: {
  onExitDetected?: (data: { reason: 'user_leave' | 'unpinned' | 'multi_window'; isCallActive: boolean }) => void;
  onCallStateChanged?: (data: { active: boolean; state: number }) => void;
  onExternalAudioDetected?: (data: { active: boolean }) => void;
  onWindowFocusLost?: (data: { isPinned: boolean }) => void;
} = {};

const mockQuestions: ExamQuestion[] = [
  {
    id: 'q1',
    exam_id: 'exam-1',
    school_id: 'school-1',
    question_type: 'true_false',
    question_text: 'السؤال الأول',
    options: null,
    correct_answer: 'true',
    order_index: 0,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'q2',
    exam_id: 'exam-1',
    school_id: 'school-1',
    question_type: 'true_false',
    question_text: 'السؤال الثاني',
    options: null,
    correct_answer: 'false',
    order_index: 1,
    created_at: '2026-01-01T00:00:01Z',
  },
];

const mockExam: ElectronicExam = {
  id: 'exam-1',
  school_id: 'school-1',
  class_id: 'class-1',
  teacher_id: 'teacher-1',
  title: 'اختبار تجريبي',
  subject: 'علوم',
  duration_minutes: 30,
  instructions: null,
  status: 'published',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'parent-1', schoolId: 'school-1' } }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}));

vi.mock('@/hooks/queries/useElectronicExams', () => ({
  useExamQuestions: () => ({ data: mockQuestions, isLoading: false }),
  useSubmitExamAttempt: () => ({ mutateAsync: mockSubmitAsync, isPending: false }),
  safeParseOptions: (opts: unknown) => (Array.isArray(opts) ? opts.map(String) : []),
  fetchExamDraft: (...args: unknown[]) => mockFetchDraft(...args),
  saveExamDraft: (...args: unknown[]) => mockSaveDraft(...args),
  deleteExamDraft: (...args: unknown[]) => mockDeleteDraft(...args),
}));

vi.mock('@/lib/examGuard', () => ({
  isNativeAndroid: () => nativeMode,
  checkExamEnvironment: () => Promise.resolve({ callActive: false, musicActive: false, audioMode: 0, externalAudioActive: false }),
  startExamGuard: (...args: unknown[]) => mockStartExamGuard(...args),
  stopExamGuard: (...args: unknown[]) => mockStopExamGuard(...args),
  attachExamGuardListeners: (handlers: typeof nativeHandlers) => {
    nativeHandlers = handlers;
    return () => {
      nativeHandlers = {};
    };
  },
}));

describe('useExamRunner Anti-Cheat & Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    nativeMode = false;
    nativeHandlers = {};
    mockFetchDraft.mockResolvedValue(null);
    mockSaveDraft.mockResolvedValue(undefined);
    mockDeleteDraft.mockResolvedValue(undefined);
    mockStartExamGuard.mockResolvedValue({ locked: true });
    mockStopExamGuard.mockResolvedValue(undefined);
    mockSubmitAsync.mockResolvedValue({
      score: 1,
      totalScore: 1,
      questions: mockQuestions,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  it('auto-submits immediately on native Android intentional exit', async () => {
    nativeMode = true;
    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    expect(result.current.screen).toBe('taking');
    expect(mockStartExamGuard).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.updateAnswer('q1', 'true');
    });

    await act(async () => {
      nativeHandlers.onExitDetected?.({ reason: 'user_leave', isCallActive: false });
    });

    await waitFor(() => {
      expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    });

    expect(mockSubmitAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        examId: 'exam-1',
        studentId: 'student-1',
        answers: { q1: 'true' },
        tabSwitchesCount: 1,
      }),
    );
    expect(result.current.screen).toBe('result');
    expect(result.current.autoSubmitReason).toBe('intentional_exit');
    expect(mockStopExamGuard).toHaveBeenCalled();
  });

  it('pauses the exam (no violation) while a cellular call is active and resumes after it ends', async () => {
    nativeMode = true;
    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    act(() => {
      nativeHandlers.onCallStateChanged?.({ active: true, state: 1 });
    });

    // سياسة: المكالمة تُوقف الاختبار مؤقتاً بلا أي مخالفة
    expect(result.current.isPaused).toBe(true);
    expect(result.current.tabSwitchCount).toBe(0);
    expect(result.current.showCheatWarning).toBe(false);

    // حتى لو أطلق النظام أحداث الخروج/فقدان التركيز/الصوت أثناء المكالمة النشطة، لا تسليم ولا مخالفة إضافية
    act(() => {
      nativeHandlers.onExitDetected?.({ reason: 'user_leave', isCallActive: true });
      nativeHandlers.onWindowFocusLost?.({ isPinned: true });
      nativeHandlers.onExternalAudioDetected?.({ active: true });
    });

    expect(mockSubmitAsync).not.toHaveBeenCalled();
    expect(result.current.screen).toBe('taking');
    expect(result.current.tabSwitchCount).toBe(0);
    expect(result.current.isPaused).toBe(true);

    // انتهاء المكالمة → استئناف تلقائي بلا تسليم
    act(() => {
      nativeHandlers.onCallStateChanged?.({ active: false, state: 0 });
      nativeHandlers.onExternalAudioDetected?.({ active: false });
    });

    expect(result.current.isPaused).toBe(false);
    expect(mockSubmitAsync).not.toHaveBeenCalled();
  });

  it('warns on first floating window focus loss and auto-submits on second', async () => {
    nativeMode = true;
    let now = 1_000_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    act(() => {
      now += 2000;
      nativeHandlers.onWindowFocusLost?.({ isPinned: true });
    });

    expect(result.current.tabSwitchCount).toBe(1);
    expect(result.current.showCheatWarning).toBe(true);
    expect(mockSubmitAsync).not.toHaveBeenCalled();

    await act(async () => {
      now += 2000;
      nativeHandlers.onWindowFocusLost?.({ isPinned: true });
    });

    await waitFor(() => {
      expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    });
    expect(result.current.autoSubmitReason).toBe('max_violations');

    dateSpy.mockRestore();
  });

  it('resumes saved answers seamlessly after sudden device power-off without auto-submitting', async () => {
    localStorage.setItem(
      'exam_progress_exam-1_student-1',
      JSON.stringify({
        startTime: Date.now() - 60_000,
        startedAt: new Date(Date.now() - 60_000).toISOString(),
        answers: { q1: 'true' },
        currentQ: 0,
        tabSwitchCount: 0,
        forceSubmitReason: null,
      }),
    );

    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    await waitFor(() => {
      expect(result.current.screen).toBe('taking');
    });

    expect(result.current.answers).toEqual({ q1: 'true' });
    expect(mockSubmitAsync).not.toHaveBeenCalled();
  });

  it('completes forced auto-submit on reopen if app was closed right after intentional exit', async () => {
    localStorage.setItem(
      'exam_progress_exam-1_student-1',
      JSON.stringify({
        startTime: Date.now() - 60_000,
        startedAt: new Date(Date.now() - 60_000).toISOString(),
        answers: { q1: 'true' },
        currentQ: 0,
        tabSwitchCount: 1,
        forceSubmitReason: 'intentional_exit',
      }),
    );

    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    await waitFor(() => {
      expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    });

    expect(result.current.screen).toBe('result');
    expect(result.current.autoSubmitReason).toBe('intentional_exit');
  });

  it('warns on first web tab switch and auto-submits on second', async () => {
    nativeMode = false;
    let now = 2_000_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    const { result } = renderHook(() =>
      useExamRunner({ exam: mockExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    // Advance past 1500ms initial grace period
    now += 2000;

    let visState = 'hidden';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visState,
    });

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current.tabSwitchCount).toBe(1);
    expect(result.current.showCheatWarning).toBe(true);
    expect(mockSubmitAsync).not.toHaveBeenCalled();

    now += 2000;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    await waitFor(() => {
      expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    });
    expect(result.current.autoSubmitReason).toBe('max_violations');

    visState = 'visible';
    dateSpy.mockRestore();
  });

  it('prevents backtracking when prevent_backtracking is enabled', () => {
    const strictExam: ElectronicExam = {
      ...mockExam,
      prevent_backtracking: true,
    };

    const { result } = renderHook(() =>
      useExamRunner({ exam: strictExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    expect(result.current.preventBacktracking).toBe(true);
    expect(result.current.currentQ).toBe(0);

    act(() => {
      result.current.navigateToQ(1);
    });
    expect(result.current.currentQ).toBe(1);

    // Attempt to go back to Q0 — should be blocked
    act(() => {
      result.current.navigateToQ(0);
    });
    expect(result.current.currentQ).toBe(1);
  });

  it('advances automatically when per-question timer expires and submits after last question', async () => {
    vi.useFakeTimers();
    const timedExam: ElectronicExam = {
      ...mockExam,
      question_time_limit_seconds: 15,
    };

    const { result } = renderHook(() =>
      useExamRunner({ exam: timedExam, studentId: 'student-1' }),
    );

    act(() => {
      result.current.handleStart();
    });

    expect(result.current.questionTimeLeft).toBe(15);
    expect(result.current.preventBacktracking).toBe(true);
    expect(result.current.currentQ).toBe(0);

    // Advance 15 seconds -> auto-advances to question 2 (index 1)
    act(() => {
      vi.advanceTimersByTime(15_000);
    });

    expect(result.current.currentQ).toBe(1);
    expect(result.current.questionTimeLeft).toBe(15);
    expect(mockSubmitAsync).not.toHaveBeenCalled();

    // Advance another 15 seconds on the last question -> auto-submits exam
    await act(async () => {
      vi.advanceTimersByTime(15_000);
      await Promise.resolve();
    });

    expect(mockSubmitAsync).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('hides Previous button and disables backward dots in ExamFooterActions when preventBacktracking is true', () => {
    const onNavigate = vi.fn();
    render(
      <ExamFooterActions
        currentQ={1}
        totalQuestions={2}
        questions={mockQuestions}
        answers={{ q1: 'true' }}
        preventBacktracking={true}
        hasPerQuestionTimer={true}
        onNavigate={onNavigate}
        onSubmitClick={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /السابق/i })).not.toBeInTheDocument();
    expect(screen.getByText('الانتقال للأمام فقط')).toBeInTheDocument();

    const dot1 = screen.getByRole('button', { name: '1' });
    expect(dot1).toBeDisabled();
    fireEvent.click(dot1);
    expect(onNavigate).not.toHaveBeenCalled();
  });
});
