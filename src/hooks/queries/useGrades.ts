import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useClassStudents } from './useStudents';

export interface ExamTemplate {
  id: string;
  class_id: string;
  subject: string;
  exam_type: string;
  max_score: number;
  weight: number;
  term: string;
  title: string;
  teacher_id: string;
  created_at: string;
  school_id: string;
  score_type?: 'numeric' | 'text';
  expected_results?: string[];
}

export interface StudentGrade {
  studentId: string;
  studentName: string;
  score: string;
  gradeId?: string;
}

export function useExamTemplates(classId: string | null, subject: string | null, page = 1, pageSize = 10) {
  const { user, session } = useAuth();
  const queryKey = ['exam-templates', user?.schoolId, classId, subject, page, pageSize];
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId || !classId) return { data: [], count: 0 };
      
      // نحاول أولاً بالـ select الكامل
      // لو رجع 42703 (column does not exist) نعيد بـ select أدنى
      const selectFull = 'id, class_id, subject, exam_type, max_score, weight, term, title, teacher_id, created_at, school_id, score_type, expected_results';
      const selectMinimal = 'id, class_id, subject, term, created_at, school_id';

      const from = (page - 1) * pageSize;

      const runQuery = async (selectStr: string) => {
        let q: any = supabase
          .from('exam_templates')
          .select(selectStr, { count: 'exact' })
          .eq('school_id', user.schoolId)
          .eq('class_id', classId);
        if (subject) q = q.eq('subject', subject);
        return q.order('created_at', { ascending: false }).range(from, from + pageSize - 1);
      };

      let { data, error, count } = await runQuery(selectFull);

      // 42703 = column does not exist — الـ production database ناقص أعمدة
      if (error && error.code === '42703') {
        const fallback = await runQuery(selectMinimal);
        data  = fallback.data;
        error = fallback.error;
        count = fallback.count;
      }

      if (error) throw error;
      return { data: (data as ExamTemplate[]) || [], count: count || 0 };
    },
    enabled: !!session && !!(user?.schoolId && classId),
    placeholderData: keepPreviousData,
    staleTime: 3 * 60 * 1000,
    retry: 1,
    retryDelay: 1000,
  });
}

export function useStudentGrades(template: any | null, classId: string | null) {
  const { user, session } = useAuth();
  const templateId = template?.id;
  const classStudentsQuery = useClassStudents(classId);
  const queryKey = ['grades', 'template', templateId, classId, user?.schoolId];

  const gradesQuery = useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId || !classId || !templateId) return [];

      // جلب درجات المادة المحددة فقط بدون إعادة جلب جدول students
      const { data: byTemplate, error } = await supabase
        .from('grades')
        .select('id, student_id, score, exam_template_id, subject, term')
        .eq('school_id', user.schoolId)
        .eq('exam_template_id', templateId);

      if (error) throw error;
      if (byTemplate && byTemplate.length > 0) return byTemplate;

      // Fallback للدرجات القديمة التي لا تحتوي على exam_template_id
      if (template?.subject) {
        const termValue = template?.term || template?.title;
        let legacyQ = supabase
          .from('grades')
          .select('id, student_id, score, exam_template_id, subject, term')
          .eq('school_id', user.schoolId)
          .is('exam_template_id', null)
          .eq('subject', template.subject);
        if (termValue) legacyQ = legacyQ.eq('term', termValue);
        const { data: legacyRows } = await legacyQ;
        return legacyRows || [];
      }

      return [];
    },
    enabled: !!session && !!(user?.schoolId && classId && templateId),
    placeholderData: keepPreviousData,
    staleTime: 3 * 60 * 1000,
  });

  const data = useMemo<StudentGrade[]>(() => {
    const students = classStudentsQuery.data || [];
    if (!students.length) return [];
    const gradesList = gradesQuery.data || [];
    const gradeByStudent = new Map<string, any>();
    gradesList.forEach((g: any) => gradeByStudent.set(g.student_id, g));

    return students.map((s) => {
      const grade = gradeByStudent.get(s.id);
      return {
        studentId: s.id,
        studentName: s.name,
        score: grade ? String(grade.score) : '',
        gradeId: grade?.id,
      };
    });
  }, [classStudentsQuery.data, gradesQuery.data]);

  return {
    ...gradesQuery,
    data,
    isLoading: classStudentsQuery.isLoading && !(classStudentsQuery.data?.length),
    isFetching: classStudentsQuery.isFetching || gradesQuery.isFetching,
    error: classStudentsQuery.error || gradesQuery.error,
    refetch: async () => {
      await Promise.all([classStudentsQuery.refetch(), gradesQuery.refetch()]);
    },
  };
}

export function useCreateExamTemplate() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (template: Omit<ExamTemplate, 'id' | 'created_at' | 'school_id'>) => {
      if (!user?.schoolId) throw new Error('School ID is missing');
      const { data, error } = await supabase
        .from('exam_templates')
        .insert({ ...template, school_id: user.schoolId, teacher_id: user.id })
        .select()
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['exam-templates'] });
      queryClient.invalidateQueries({ queryKey: ['grades'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      queryClient.invalidateQueries({ queryKey: ['parent-dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['child-full-details'] });
    },
  });
}

export function useDeleteExamTemplate() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (templateId: string) => {
      // Cascade delete grades if not handled by FK
      await supabase.from('grades').delete().eq('exam_template_id', templateId);
      const { error } = await supabase.from('exam_templates').delete().eq('id', templateId);
      if (error) throw error;
    },
    onSuccess: () => {
      // ✅ FIX: Reduced from 7 to 3 invalidations — Realtime covers
      //    child-full-details, grades, and parent-children
      queryClient.invalidateQueries({ queryKey: ['exam-templates'] });
      queryClient.invalidateQueries({ queryKey: ['student-grades'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    },
  });
}

export function useUpsertGrades() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (grades: any[]) => {
      if (!grades.length) return;
      const templateId = grades[0].exam_template_id;

      // Clean id and prepare grades with school context
      const cleanedGrades = grades.map(({ id, teacher_id, ...rest }) => ({
        ...rest,
        school_id: user.schoolId,
      }));

      const studentIds = cleanedGrades.map(g => g.student_id);

      // Try upsert with onConflict; if unique constraint doesn't exist on remote DB, fallback to delete + insert
      const { error } = await supabase
        .from('grades')
        .upsert(cleanedGrades, { onConflict: 'student_id,exam_template_id' });

      if (error) {
        // Fallback: Delete existing grades for these students on this exam then insert
        const { error: delError } = await supabase
          .from('grades')
          .delete()
          .eq('exam_template_id', templateId)
          .in('student_id', studentIds);

        if (delError) throw delError;

        const { error: insError } = await supabase
          .from('grades')
          .insert(cleanedGrades);

        if (insError) throw insError;
      }

      // Log action to audit logs (safe against audit RPC failures)
      try {
        await (supabase as any).rpc('log_action', {
          p_action: 'UPSERT_GRADES',
          p_entity_type: 'grades',
          p_details: `رصد درجات لعدد ${grades.length} طلاب في اختبار ${templateId}`
        });
      } catch {
        // Ignore audit log error if RPC not available
      }
    },
    onMutate: async (newGrades) => {
      if (newGrades.length === 0) return;
      const templateId = newGrades[0].exam_template_id;
      const classId = newGrades[0].class_id;
      const queryKey = ['grades', 'template', templateId, classId];

      await queryClient.cancelQueries({ queryKey });
      const previousQueries = queryClient.getQueriesData({ queryKey });

      queryClient.setQueriesData({ queryKey }, (old: any) => {
        const existing: any[] = Array.isArray(old) ? old : [];
        const map = new Map<string, any>();
        existing.forEach((g) => map.set(g.student_id, g));
        newGrades.forEach((g) => {
          map.set(g.student_id, {
            ...(map.get(g.student_id) || {}),
            student_id: g.student_id,
            exam_template_id: g.exam_template_id,
            score: String(g.score),
          });
        });
        return Array.from(map.values());
      });

      return { previousQueries };
    },
    onError: (_err, _newGrades, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([key, val]) => {
          queryClient.setQueryData(key, val);
        });
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['student-grades'] });
      queryClient.invalidateQueries({ queryKey: ['grades'] });
      queryClient.invalidateQueries({ queryKey: ['card-matrix-grades'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      queryClient.invalidateQueries({ queryKey: ['parent-dashboard-summary'] });
      queryClient.invalidateQueries({ queryKey: ['child-full-details'] });
    },
  });
}

export function useGrades(studentId: string | null) {
  const queryKey = useMemo(() => ['grades', studentId], [studentId]);
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!studentId) return [];
      const { data, error } = await supabase
        .from('grades')
        .select('id, student_id, score, max_score, subject, term, exam_template_id, created_at')
        .eq('student_id', studentId)
        .order('created_at', { ascending: false })
        .limit(500);
      
      if (error) throw error;
      return data || [];
    },
    enabled: !!studentId,
    staleTime: 3 * 60 * 1000,
  });
}

export function useStudentDetailedGrades(studentId: string | null) {
  const { user, session } = useAuth();
  const queryKey = useMemo(() => ['grades', 'detailed', studentId, user?.schoolId], [studentId, user?.schoolId]);
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!studentId) return [];
      let q = supabase
        .from('grades')
        .select(`
          id, student_id, score, max_score, subject, term, exam_template_id, school_id, created_at,
          exam_templates (
            subject,
            max_score,
            title
          )
        `)
        .eq('student_id', studentId);

      if (user?.schoolId) {
        q = q.eq('school_id', user.schoolId);
      }

      const { data, error } = await q
        .order('created_at', { ascending: false })
        .limit(500);
      
      if (error) throw error;
      return data || [];
    },
    enabled: !!(session && studentId && (user?.schoolId || user?.isSuperAdmin)),
    staleTime: 3 * 60 * 1000,
  });
}
