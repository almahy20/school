import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useSubmitExamAttempt, type ExamQuestion } from '@/hooks/queries/useElectronicExams';

const mockRpc = vi.fn();
const mockFrom = vi.fn();
const mockGetSession = vi.fn();
const mockRefreshSession = vi.fn();

vi.mock('sonner', () => ({
  toast: {
    info: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'parent-1', schoolId: 'school-1', role: 'parent' }, session: { access_token: 'tok' } }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      refreshSession: (...args: unknown[]) => mockRefreshSession(...args),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

const strippedQuestions: ExamQuestion[] = [
  {
    id: 'q1',
    exam_id: 'exam-1',
    school_id: 'school-1',
    question_type: 'true_false',
    question_text: 'السؤال الأول',
    options: null,
    correct_answer: '',
    order_index: 0,
    created_at: '2026-01-01T00:00:00Z',
  },
];

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useSubmitExamAttempt safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { expires_at: Math.floor(Date.now() / 1000) + 3600 } },
    });
    mockRefreshSession.mockResolvedValue({ error: null });
  });

  it('never inserts score=0 into exam_attempts when RPC fails and review questions have no correct_answer', async () => {
    const mockInsert = vi.fn();
    mockFrom.mockReturnValue({ insert: mockInsert });

    mockRpc.mockImplementation((fnName: string) => {
      if (fnName === 'submit_exam_attempt') {
        return Promise.resolve({ data: null, error: { message: 'function missing', code: '42883' } });
      }
      if (fnName === 'get_exam_review_questions') {
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { result } = renderHook(() => useSubmitExamAttempt(), { wrapper: createWrapper() });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          examId: 'exam-1',
          studentId: 'student-1',
          answers: { q1: 'true' },
          timeSpentSeconds: 30,
          questions: strippedQuestions,
        }),
      ).rejects.toThrow();
    });

    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('falls back to 6-arg submit_exam_attempt when 7-arg signature is not found on server', async () => {
    mockRpc.mockImplementation((fnName: string, params: Record<string, unknown>) => {
      if (fnName === 'submit_exam_attempt' && 'p_auto_submit_reason' in params) {
        return Promise.resolve({
          data: null,
          error: { message: 'Could not find the function public.submit_exam_attempt(p_auto_submit_reason) in the schema cache', code: 'PGRST202' },
        });
      }
      if (fnName === 'submit_exam_attempt') {
        return Promise.resolve({
          data: {
            score: 1,
            total_score: 1,
            questions: [{ ...strippedQuestions[0], correct_answer: 'true', is_correct: true }],
          },
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    });

    const { result } = renderHook(() => useSubmitExamAttempt(), { wrapper: createWrapper() });

    let response: any;
    await act(async () => {
      response = await result.current.mutateAsync({
        examId: 'exam-1',
        studentId: 'student-1',
        answers: { q1: 'true' },
        timeSpentSeconds: 20,
        questions: strippedQuestions,
        autoSubmitReason: null,
      });
    });

    expect(response.score).toBe(1);
    expect(response.totalScore).toBe(1);
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });
});
