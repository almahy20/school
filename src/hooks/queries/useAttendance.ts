import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useClassStudents } from './useStudents';

// ─── Student Attendance ───────────────────────────────────────────────────────

export interface AttendanceRecord {
  studentId: string;
  studentName: string;
  status: 'present' | 'absent' | 'late' | null;
  grade_level?: string;
  class_name?: string;
}

export function useClassAttendance(classId: string | null, date: string) {
  const { user, session } = useAuth();
  const classStudentsQuery = useClassStudents(classId);
  const queryKey = ['attendance', 'records', classId, date, user?.schoolId];

  const recordsQuery = useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId || !classId) return [];

      const { data: records, error: rError } = await supabase
        .from('attendance')
        .select('id, student_id, status')
        .eq('school_id', user.schoolId)
        .eq('class_id', classId)
        .eq('date', date);
      if (rError) throw rError;
      return records || [];
    },
    enabled: !!(session && user?.schoolId && classId),
    placeholderData: keepPreviousData,
    staleTime: 2 * 60 * 1000,
  });

  const data = useMemo<AttendanceRecord[]>(() => {
    const students = classStudentsQuery.data || [];
    if (!students.length) return [];
    const records = recordsQuery.data || [];
    const statusByStudent = new Map<string, string>();
    records.forEach((r: any) => statusByStudent.set(r.student_id, r.status));

    return students.map((s) => ({
      studentId: s.id,
      studentName: s.name,
      status: (statusByStudent.get(s.id) as any) || null,
    }));
  }, [classStudentsQuery.data, recordsQuery.data]);

  return {
    ...recordsQuery,
    data,
    isLoading: classStudentsQuery.isLoading && !(classStudentsQuery.data?.length),
    isFetching: classStudentsQuery.isFetching || recordsQuery.isFetching,
    error: classStudentsQuery.error || recordsQuery.error,
    refetch: async () => {
      await Promise.all([classStudentsQuery.refetch(), recordsQuery.refetch()]);
    },
  };
}

export function useUpsertAttendance() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (records: any[]) => {
      if (!records || records.length === 0) return;
      const classId = records[0].class_id;
      const date = records[0].date;
      const schoolId = records[0].school_id;
      const studentIds = records.map(r => r.student_id);

      // Try upsert first
      const { error } = await supabase
        .from('attendance')
        .upsert(records, {
          onConflict: 'student_id,date,school_id'
        });

      if (error) {
        // Fallback: delete existing records for these students on this date and school, then insert
        const { error: delError } = await supabase
          .from('attendance')
          .delete()
          .eq('date', date)
          .in('student_id', studentIds);

        if (delError) {
          // If delete with in failed, try with school_id filter
          await supabase
            .from('attendance')
            .delete()
            .eq('school_id', schoolId)
            .eq('date', date)
            .in('student_id', studentIds);
        }

        const { error: insError } = await supabase
          .from('attendance')
          .insert(records);

        if (insError) throw insError;
      }

      try {
        await (supabase as any).rpc('log_action', {
          p_action: 'MARK_STUDENT_ATTENDANCE',
          p_entity_type: 'attendance',
          p_details: `رصد حضور لعدد ${records.length} طلاب لتاريخ ${date}`
        });
      } catch {
        // Ignore audit log error
      }
    },
    onMutate: async (newRecords) => {
      if (newRecords.length === 0) return;
      const { class_id, date } = newRecords[0];
      const queryKey = ['attendance', 'records', class_id, date];

      await queryClient.cancelQueries({ queryKey });
      const previousQueries = queryClient.getQueriesData({ queryKey });

      queryClient.setQueriesData({ queryKey }, (old: any) => {
        const existing: any[] = Array.isArray(old) ? old : [];
        const map = new Map<string, any>();
        existing.forEach((r) => map.set(r.student_id, r));
        newRecords.forEach((r) => map.set(r.student_id, { ...(map.get(r.student_id) || {}), student_id: r.student_id, status: r.status }));
        return Array.from(map.values());
      });

      return { previousQueries };
    },
    onError: (_err, _newRecords, context) => {
      if (context?.previousQueries) {
        context.previousQueries.forEach(([key, val]) => {
          queryClient.setQueryData(key, val);
        });
      }
    },
    onSettled: (data, error, variables) => {
      if (variables && variables.length > 0) {
        queryClient.invalidateQueries({ queryKey: ['attendance'] });
        queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
        queryClient.invalidateQueries({ queryKey: ['teacher-stats'] });
        queryClient.invalidateQueries({ queryKey: ['parent-children'] });
        queryClient.invalidateQueries({ queryKey: ['parent-dashboard-summary'] });
        queryClient.invalidateQueries({ queryKey: ['child-full-details'] });
      }
    },
  });
}

export function useStudentAttendance(studentId: string | null) {
  const { user, session } = useAuth();
  const queryKey = ['attendance', 'student', studentId, user?.schoolId];
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!studentId) return [];
      let q = supabase
        .from('attendance')
        .select('id, student_id, status, date, school_id, class_id, created_at')
        .eq('student_id', studentId);

      if (user?.schoolId) {
        q = q.eq('school_id', user.schoolId);
      }

      const { data, error } = await q
        .order('date', { ascending: false })
        .limit(365); // حد معقول: سنة دراسية كاملة
      
      if (error) throw error;
      return data || [];
    },
    enabled: !!(session && studentId && (user?.schoolId || user?.isSuperAdmin)),
    placeholderData: keepPreviousData,
    staleTime: 30 * 60 * 1000,
  });
}

// ─── Teacher Attendance ───────────────────────────────────────────────────────

export interface TeacherAttendanceRecord {
  teacherId: string;
  teacherName: string;
  status: 'present' | 'absent' | 'late' | 'excused' | null;
}

export function useTeacherAttendance(date: string) {
  const { user, session } = useAuth();
  const queryKey = ['teacher-attendance', user?.schoolId, date];
  
  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId) return [];

      // جلب roles و profiles و attendance بالتوازي التام في طلب شبكة واحد (Zero Waterfall)
      const [rolesRes, profilesRes, attendanceRes] = await Promise.all([
        (supabase.from('user_roles') as any)
          .select('user_id')
          .eq('school_id', user.schoolId)
          .eq('role', 'teacher')
          .eq('approval_status', 'approved'),
        supabase
          .from('profiles')
          .select('id, full_name')
          .eq('school_id', user.schoolId)
          .order('full_name'),
        (supabase as any)
          .from('teacher_attendance')
          .select('id, teacher_id, status, date, school_id')
          .eq('school_id', user.schoolId)
          .eq('date', date),
      ]);

      if (rolesRes.error) throw rolesRes.error;
      if (profilesRes.error) throw profilesRes.error;
      if (attendanceRes.error) throw attendanceRes.error;

      const approvedTeacherIds = new Set((rolesRes.data || []).map((r: any) => r.user_id));
      const teachers = (profilesRes.data || []).filter((p: any) => approvedTeacherIds.has(p.id));
      const records = attendanceRes.data || [];

      if (!teachers.length) return [];

      return teachers.map(t => {
        const record = records.find(r => r.teacher_id === t.id);
        return { 
          teacherId: t.id, 
          teacherName: t.full_name || 'غير محدد', 
          status: (record?.status as any) || null 
        };
      }) as TeacherAttendanceRecord[];
    },
    enabled: !!(session && user?.schoolId && date),
    staleTime: 2 * 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useUpsertTeacherAttendance() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async (records: any[]) => {
      if (!records || records.length === 0) return;

      const db = supabase as any;
      const date = records[0].date;

      const { error } = await db
        .from('teacher_attendance')
        .upsert(records, {
          onConflict: 'teacher_id,date,school_id'
        });

      if (error) throw error;

      await db.rpc('log_action', {
        p_action: 'MARK_TEACHER_ATTENDANCE',
        p_entity_type: 'teacher_attendance',
        p_details: `رصد حضور لعدد ${records.length} معلمين لتاريخ ${date}`
      });
    },
    onMutate: async (newRecords) => {
      if (newRecords.length === 0) return;
      const date = newRecords[0].date;
      const queryKey = ['teacher-attendance', user?.schoolId, date];

      await queryClient.cancelQueries({ queryKey });
      const previousData = queryClient.getQueryData(queryKey);

      queryClient.setQueryData(queryKey, (old: any) => {
        if (!old) return old;
        return old.map((t: any) => {
          const record = newRecords.find(r => r.teacher_id === t.teacherId);
          return record ? { ...t, status: record.status } : t;
        });
      });

      return { previousData, queryKey };
    },
    onError: (err, newRecords, context) => {
      if (context?.previousData) {
        queryClient.setQueryData(context.queryKey, context.previousData);
      }
    },
    onSettled: (data, error, variables) => {
      if (variables && variables.length > 0) {
        queryClient.invalidateQueries({ queryKey: ['teacher-attendance'] });
        queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
      }
    },
  });
}
