import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import { useClassStudents, useDeleteStudent } from '@/hooks/queries/useStudents';
import { useClassAttendance } from '@/hooks/queries/useAttendance';
import { useStudentGrades } from '@/hooks/queries/useGrades';

const studentsTableCalls = vi.fn();
const attendanceTableCalls = vi.fn();
const gradesTableCalls = vi.fn();

const mockRoster = [
  { id: 'st-1', name: 'أحمد علي', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
  { id: 'st-2', name: 'سارة محمود', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
  { id: 'st-3', name: 'طالب فصل آخر', class_id: 'class-2', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
];

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', schoolId: 'school-1', role: 'admin', isSuperAdmin: false },
    session: { access_token: 'tok' },
  }),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    from: (table: string) => {
      if (table === 'students') {
        studentsTableCalls(table);
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: mockRoster.filter((s) => s.class_id === 'class-1'),
                    error: null,
                  }),
                }),
              }),
              order: () => ({
                limit: async () => ({
                  data: mockRoster.filter((s) => s.class_id === 'class-1'),
                  error: null,
                }),
              }),
            }),
          }),
          delete: () => ({
            eq: async () => ({ error: null }),
          }),
        };
      }

      if (table === 'attendance') {
        attendanceTableCalls(table);
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: async () => ({
                  data: [{ id: 'att-1', student_id: 'st-1', status: 'present' }],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }

      if (table === 'grades') {
        gradesTableCalls(table);
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({
                data: [{ id: 'gr-1', student_id: 'st-2', score: '48', exam_template_id: 'tpl-1', subject: 'رياضيات', term: 'أكتوبر' }],
                error: null,
              }),
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  },
}));

function createWrapper(client: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe('Unified class students & cache synchronization', () => {
  let client: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  });

  it('hydrates useClassStudents immediately from ["students", "all"] cache without hitting Supabase', () => {
    client.setQueryData(
      ['students', 'all', 'school-1', 'admin', 'admin-1'],
      mockRoster,
      { updatedAt: Date.now() }
    );

    const { result } = renderHook(() => useClassStudents('class-1'), {
      wrapper: createWrapper(client),
    });

    expect(result.current.data).toHaveLength(2);
    expect(result.current.data?.map((s) => s.id)).toEqual(['st-1', 'st-2']);
    expect(result.current.isLoading).toBe(false);
    expect(studentsTableCalls).not.toHaveBeenCalled();
  });

  it('fetches only attendance and grades deltas when date or templateId changes', async () => {
    client.setQueryData(
      ['students', 'all', 'school-1', 'admin', 'admin-1'],
      mockRoster,
      { updatedAt: Date.now() }
    );

    const { result: attHook, rerender: rerenderAtt } = renderHook(
      ({ date }) => useClassAttendance('class-1', date),
      {
        initialProps: { date: '2026-10-01' },
        wrapper: createWrapper(client),
      }
    );

    // Roster renders at 0ms from useClassStudents even before attendance finishes
    expect(attHook.current.data.map((r) => r.studentName)).toEqual(['أحمد علي', 'سارة محمود']);

    await waitFor(() => {
      expect(attHook.current.data[0].status).toBe('present');
    });

    rerenderAtt({ date: '2026-10-02' });
    await waitFor(() => {
      expect(attendanceTableCalls).toHaveBeenCalledTimes(2);
    });

    const { result: gradeHook, rerender: rerenderGrade } = renderHook(
      ({ tpl }) => useStudentGrades(tpl, 'class-1'),
      {
        initialProps: { tpl: { id: 'tpl-1', subject: 'رياضيات', term: 'أكتوبر' } },
        wrapper: createWrapper(client),
      }
    );

    await waitFor(() => {
      expect(gradeHook.current.data[1].score).toBe('48');
    });

    rerenderGrade({ tpl: { id: 'tpl-2', subject: 'علوم', term: 'أكتوبر' } });
    await waitFor(() => {
      expect(gradesTableCalls).toHaveBeenCalledTimes(2);
    });

    // Neither changing date nor changing template triggered any students table fetch
    expect(studentsTableCalls).not.toHaveBeenCalled();
  });

  it('syncs array, paginated, attendance, and grades caches when deleting a student', async () => {
    client.setQueryData(['students', 'all', 'school-1', 'admin', 'admin-1'], mockRoster);
    client.setQueryData(['students', 'class', 'class-1', 'school-1'], mockRoster.slice(0, 2));
    client.setQueryData(['students', 'list', 'school-1'], { data: mockRoster, count: 3 });
    client.setQueryData(['attendance', 'records', 'class-1', '2026-10-01', 'school-1'], []);
    client.setQueryData(['grades', 'template', 'tpl-1', 'class-1', 'school-1'], []);

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    const { result } = renderHook(() => useDeleteStudent(), {
      wrapper: createWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync('st-1');
    });

    const allStudents = client.getQueryData<any[]>(['students', 'all', 'school-1', 'admin', 'admin-1']);
    const classStudents = client.getQueryData<any[]>(['students', 'class', 'class-1', 'school-1']);
    const pagedStudents = client.getQueryData<{ data: any[]; count: number }>(['students', 'list', 'school-1']);

    expect(allStudents?.map((s) => s.id)).toEqual(['st-2', 'st-3']);
    expect(classStudents?.map((s) => s.id)).toEqual(['st-2']);
    expect(pagedStudents?.data.map((s) => s.id)).toEqual(['st-2', 'st-3']);
    expect(pagedStudents?.count).toBe(2);

    const invalidatedKeys = invalidateSpy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(invalidatedKeys).toContain(JSON.stringify(['attendance']));
    expect(invalidatedKeys).toContain(JSON.stringify(['grades']));
    expect(invalidatedKeys).toContain(JSON.stringify(['student-grades']));
    expect(invalidatedKeys).toContain(JSON.stringify(['card-matrix-grades']));
    expect(invalidatedKeys).toContain(JSON.stringify(['card-matrix-attendance']));
  });
});
