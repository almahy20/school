import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClassExamsView from '@/components/dashboard/ClassExamsView';

const mockTemplates = [
  { id: 't1', title: 'أكتوبر', term: 'أكتوبر', subject: 'رياضيات', score_type: 'numeric', max_score: 50, class_id: 'c1', school_id: 's1', created_at: '2026-10-10' },
  { id: 't2', title: 'أكتوبر', term: 'أكتوبر', subject: 'علوم', score_type: 'numeric', max_score: 40, class_id: 'c1', school_id: 's1', created_at: '2026-10-11' },
];
const mockTemplatesResult = { data: mockTemplates, count: mockTemplates.length };
const mockGrades = [{ studentId: 'st-1', studentName: 'أحمد علي', score: '45' }];
const mockEmptyGrades: any[] = [];
const mockEmptyAttendance: any[] = [];
const mockRefetch = vi.fn();
const mockMutateAsync = vi.fn();
const mockToast = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', schoolId: 's1', role: 'admin' }, session: { access_token: 'tok' } }),
}));

vi.mock('@/components/ui/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock('@/hooks/useSessionState', () => ({
  useSessionState: <T,>(_key: string, initial: T) => useState<T>(initial),
}));

vi.mock('@/hooks/queries', () => ({
  useExamTemplates: () => ({
    data: mockTemplatesResult,
    isLoading: false,
    error: null,
    refetch: mockRefetch,
  }),
  useStudentGrades: (template: any) => ({
    data: template ? mockGrades : mockEmptyGrades,
    isLoading: false,
    error: null,
    refetch: mockRefetch,
  }),
  useCreateExamTemplate: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
  useDeleteExamTemplate: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
  useUpsertGrades: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
}));

vi.mock('@/hooks/queries/useAttendance', () => ({
  useClassAttendance: () => ({ data: mockEmptyAttendance }),
}));

vi.mock('@/components/dashboard/CardGradesExportModal', () => ({
  CardGradesExportModal: () => null,
}));

describe('ClassExamsView card-based subjects navigation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const renderView = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <ClassExamsView classId="c1" className="الأول أ" />
      </QueryClientProvider>,
    );
  };

  it('opens a subject cards grid inside the folder before opening the dedicated grading view', async () => {
    renderView();

    const openFolderBtn = screen.getByRole('button', { name: 'فتح الكارت' });
    fireEvent.click(openFolderBtn);

    // Subjects appear as individual interactive cards instead of jumping straight into a horizontal tab strip + grading list
    await waitFor(() => {
      expect(screen.getAllByText('فتح ورصد الدرجات')).toHaveLength(2);
    });
    expect(screen.queryByPlaceholderText('بحث عن طالب...')).not.toBeInTheDocument();

    // Clicking a subject card opens its dedicated grading screen
    const scienceHeading = screen.getByRole('heading', { name: 'علوم' });
    fireEvent.click(scienceHeading);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('بحث عن طالب...')).toBeInTheDocument();
    });
    expect(screen.getByText('أحمد علي')).toBeInTheDocument();
    expect(screen.getByText('من 40')).toBeInTheDocument();

    // Navigating back returns to the subject cards grid
    fireEvent.click(screen.getByRole('button', { name: /مواد أكتوبر/ }));
    await waitFor(() => {
      expect(screen.getAllByText('فتح ورصد الدرجات')).toHaveLength(2);
    });
  });
});
