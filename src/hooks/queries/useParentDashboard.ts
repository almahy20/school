import { useQuery, keepPreviousData, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useMemo } from 'react';
import { logger } from '@/utils/logger';
import { isNetworkError } from '@/utils/networkErrors';
import { DEFAULT_STALE_TIME } from '@/lib/queryClient';

const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

// ── مساعدات حساب مشتركة ──────────────────────────────────────────────────────

function calcAttendanceRate(attendance: any[]): number {
  if (!attendance || attendance.length === 0) return 0;
  const presentCount = attendance.filter((a) => a.status === 'present').length;
  return Math.round((presentCount / attendance.length) * 100);
}

function calcAvgGrade(grades: any[]): number {
  const numeric = (grades || []).filter(
    (g) => !isNaN(Number(g.score)) && Number(g.max_score) > 0
  );
  if (numeric.length === 0) return 0;
  return Math.round(
    numeric.reduce((sum: number, g: any) => sum + (Number(g.score) / Number(g.max_score)) * 100, 0) /
      numeric.length
  );
}

function calcFeesRemaining(fees: any[], currentTerm: string, monthlyFee: number): {
  totalFeesRemaining: number;
  currentMonthFee: any | undefined;
  processedFees: any[];
} {
  const nowObj = new Date();
  const processedFees = [...(fees || [])];
  const currentMonthFee = processedFees.find((f) => f.term === currentTerm);

  if (!currentMonthFee && monthlyFee > 0) {
    processedFees.push({
      id: `virtual-${currentTerm}`,
      term: currentTerm,
      month: nowObj.getMonth() + 1,
      year: nowObj.getFullYear(),
      amount_due: monthlyFee,
      amount_paid: 0,
      status: 'unpaid',
      created_at: nowObj.toISOString(),
    });
  }

  const pastFeesRemaining = (fees || [])
    .filter((f) => f.term !== currentTerm)
    .reduce((sum: number, f: any) => sum + (Number(f.amount_due) - Number(f.amount_paid)), 0);

  const currentMonthAmountDue = monthlyFee;
  const currentMonthAmountPaid = currentMonthFee ? Number(currentMonthFee.amount_paid) : 0;
  const currentMonthRemaining = Math.max(0, currentMonthAmountDue - currentMonthAmountPaid);
  const totalFeesRemaining = Math.max(0, pastFeesRemaining + currentMonthRemaining);

  return { totalFeesRemaining, currentMonthFee, processedFees };
}

function getCurrentTerm(): string {
  const now = new Date();
  return 'شهر ' + MONTHS_AR[now.getMonth()] + ' ' + now.getFullYear();
}

async function fetchStudentsByParentPhone(
  user: { id: string; phone?: string; schoolId?: string },
  autoHealLinks = true
): Promise<any[] | null> {
  if (!user?.phone) return null;
  const cleanPhone = user.phone.replace(/\D/g, '');
  if (!cleanPhone) return null;

  const phoneVariants = [
    cleanPhone,
    cleanPhone.startsWith('0') ? cleanPhone.slice(1) : '0' + cleanPhone,
    cleanPhone.startsWith('20') ? cleanPhone.slice(2) : '20' + cleanPhone,
    '+20' + (cleanPhone.startsWith('0') ? cleanPhone.slice(1) : cleanPhone),
  ].filter(Boolean);

  const { data: phoneStudents, error } = await supabase
    .from('students')
    .select('id, name, class_id, monthly_fee, school_id, classes(name)')
    .in('parent_phone', phoneVariants);

  if (error || !phoneStudents || phoneStudents.length === 0) return null;

  if (autoHealLinks) {
    const linksToInsert = phoneStudents.map((s: any) => ({
      school_id: s.school_id || user.schoolId,
      student_id: s.id,
      parent_id: user.id,
    }));
    supabase.from('student_parents').upsert(linksToInsert, { onConflict: 'student_id,parent_id' }).then();
  }

  return phoneStudents.map((s: any) => ({
    id: s.id,
    name: s.name,
    class_id: s.class_id,
    className: s.classes?.name,
    avgGrade: 0,
    attendanceRate: 0,
    feesRemaining: Number(s.monthly_fee) || 0,
  }));
}

export function useParentChildren() {
  const { user, session } = useAuth();
  const queryKey = useMemo(() => ['parent-children', user?.id, user?.schoolId], [user?.id, user?.schoolId]);

  return useQuery({
    queryKey,
    queryFn: async () => {
      if (!user?.id || !user?.schoolId) {
        logger.warn('[useParentChildren] Missing user data:', { userId: user?.id, schoolId: user?.schoolId, role: user?.role });
        return [];
      }
      
      logger.log('[useParentChildren] Starting query for user:', user.id, 'school:', user.schoolId);
      
      try {
        // ✅ Optimization: ONE single RPC call for everything
        // This eliminates the "Waterfall Effect" and reduces requests by 100%
        logger.log('[useParentChildren] Calling RPC get_parent_dashboard_summary...');
        const { data, error } = await (supabase as any).rpc('get_parent_dashboard_summary', { 
          p_parent_id: user.id,
          p_school_id: user.schoolId 
        });
        
        if (error) {
          logger.error('[useParentChildren] RPC Error:', error);
          
          // ✅ Fallback: Try direct query if RPC fails
          logger.log('[useParentChildren] Trying fallback direct query...');
          
          // Fetch student-parent links with basic info
          const { data: fallbackData, error: fallbackError } = await supabase
            .from('student_parents')
            .select(`
              student_id,
              students (
                id,
                name,
                class_id,
                monthly_fee,
                classes (name)
              )
            `)
            .eq('parent_id', user.id);
          
          if (fallbackError) {
            logger.error('[useParentChildren] Fallback Error:', fallbackError);
            throw fallbackError;
          }
          
          if (!fallbackData || fallbackData.length === 0) {
            return [];
          }
          
          // Fetch grades, attendance, and fees for all students in parallel
          const studentIds = fallbackData.map((item: any) => item.students?.id).filter(Boolean);
          
          const [gradesResult, attendanceResult, feesResult] = await Promise.all([
            // Get grades — الحقول المطلوبة فقط
            supabase
              .from('grades')
              .select('student_id, score, max_score')
              .eq('school_id', user.schoolId)
              .in('student_id', studentIds),
            
            // Get attendance — status فقط لحساب النسبة
            supabase
              .from('attendance')
              .select('student_id, status')
              .eq('school_id', user.schoolId)
              .in('student_id', studentIds)
              .order('date', { ascending: false })
              .limit(1000), // آخر 1000 سجل كافية لحساب النسبة
            
            // Get fees — الحقول المطلوبة فقط
            supabase
              .from('fees')
              .select('student_id, amount_due, amount_paid')
              .eq('school_id', user.schoolId)
              .in('student_id', studentIds)
          ]);
          
          // Transform fallback data to match expected format with REAL data
          logger.log('[useParentChildren] Fallback data fetched:', fallbackData?.length, 'students');
          logger.log('[useParentChildren] Attendance records:', attendanceResult.data?.length);
          
          return fallbackData.map((item: any) => {
            const studentId = item.students?.id;
            const monthlyFee = Number(item.students?.monthly_fee) || 0;

            // Calculate average grade using shared helper
            const studentGrades = (gradesResult.data || []).filter((g: any) => g.student_id === studentId);
            const avgGrade = calcAvgGrade(studentGrades);

            // Calculate attendance rate using shared helper
            const studentAttendance = (attendanceResult.data || []).filter((a: any) => a.student_id === studentId);

            logger.log(`[useParentChildren] Student ${item.students?.name}:`, {
              totalAttendanceRecords: studentAttendance.length,
              attendanceData: studentAttendance
            });

            const attendanceRate = calcAttendanceRate(studentAttendance);
            logger.log(`[useParentChildren] Attendance rate: ${attendanceRate}%`);

            // Calculate fees remaining
            const studentFees = (feesResult.data || []).filter((f: any) => f.student_id === studentId);
            const totalDue = studentFees.reduce((sum: number, f: any) => sum + parseFloat(f.amount_due || 0), 0);
            const totalPaid = studentFees.reduce((sum: number, f: any) => sum + parseFloat(f.amount_paid || 0), 0);
            const feesRemaining = Math.max(0, totalDue - totalPaid);
            
            return {
              id: studentId,
              name: item.students?.name,
              class_id: item.students?.class_id,
              className: item.students?.classes?.name,
              avgGrade,
              attendanceRate,
              feesRemaining
            };
          });
        }
        
        logger.log('[useParentChildren] RPC returned data:', data?.length, 'students');
        if (data && data.length > 0) {
          logger.log('[useParentChildren] First student sample received');
          
          // ✅ Check if data has attendanceRate field
          const firstStudent = data[0];
          if (!Object.prototype.hasOwnProperty.call(firstStudent, 'attendanceRate')) {
            logger.warn('[useParentChildren] RPC returned data without attendanceRate, using fallback...');
            throw new Error('RPC returned incomplete data');
          }
          return data;
        }

        // If RPC returned 0 students, attempt fallback by phone matching (matching admin behavior)
        const phoneFallback = await fetchStudentsByParentPhone(user, true);
        if (phoneFallback) {
          return phoneFallback;
        }
        
        return data || [];
      } catch (err) {
        logger.error('[useParentChildren] Unexpected error:', err);
        
        // Final catch fallback: try phone matching
        try {
          const catchFallback = await fetchStudentsByParentPhone(user, true);
          if (catchFallback) return catchFallback;
        } catch (_e) { /* ignore */ }

        throw err;
      }
    },
    // ✅ إضافة session و schoolId للـ enabled guard لمنع انطلاق الاستعلام قبل مصادقة الـ SDK
    enabled: !!(session && user?.id && user?.role === 'parent' && user?.schoolId),
    staleTime: 20 * 1000,
    placeholderData: keepPreviousData,
    retry: 1,
    retryDelay: 1000,
  });
}

export async function fetchChildFullDetails({
  studentId,
  schoolId,
  queryClient,
}: {
  studentId: string;
  schoolId?: string | null;
  queryClient: QueryClient;
}) {
  const current_term = getCurrentTerm();

  // Alias for readability
  const isNetworkOrTimeoutErr = isNetworkError;

  const tryGetCached = (): any | null => {
    try {
      const prev = queryClient.getQueryData(['child-full-details', studentId]) as any;
      return prev || null;
    } catch { return null; }
  };

  try {
    logger.log('[useChildFullDetails] Calling RPC get_child_full_details for student:', studentId);
    const { data, error } = await (supabase as any).rpc('get_child_full_details', {
      p_student_id: studentId,
      p_school_id: schoolId || null,
    });

    if (error) {
      logger.warn('[useChildFullDetails] RPC failed, falling back to direct queries:', error);
      throw error;
    }

    if (!data) return null;

    const { student, grades, attendance, fees, payments, curriculum, current_term: rpc_term } = data;
    const term = rpc_term || current_term;

    const avgGrade = calcAvgGrade(grades);
    const attendanceRate = calcAttendanceRate(attendance);
    const { totalFeesRemaining, processedFees } = calcFeesRemaining(
      fees,
      term,
      Number(student?.monthly_fee) || 0
    );

    logger.log('[useChildFullDetails] RPC succeeded for student:', studentId);
    return {
      ...student,
      className: student?.classes?.name,
      grades: grades || [],
      attendance: attendance || [],
      fees: processedFees,
      payments: payments || [],
      curriculum: curriculum || [],
      avgGrade,
      attendanceRate,
      feesRemaining: totalFeesRemaining,
      currentTerm: term,
      summary: { avgGrade, attendanceRate, feesRemaining: totalFeesRemaining, currentTerm: term },
    };
  } catch (rpcError: any) {
    const rpcWasNetErr = isNetworkOrTimeoutErr(rpcError);

    if (rpcWasNetErr) {
      const cached = tryGetCached();
      if (cached && cached.id) {
        logger.debug('[useChildFullDetails] Network error during RPC — returning STALE CACHED result (no fallback spree).');
        return cached;
      }
    }

    logger.warn('[useChildFullDetails] Falling back to direct table queries...');

    if (rpcWasNetErr && typeof navigator !== 'undefined' && !navigator.onLine) {
      const cached = tryGetCached();
      if (cached && cached.id) return cached;
    }

    let studentQuery = supabase
      .from('students')
      .select('*, classes(id, name, curriculum_id)')
      .eq('id', studentId);
    if (schoolId) studentQuery = studentQuery.eq('school_id', schoolId);

    let gradesQuery = supabase
      .from('grades')
      .select('*, exam_templates(id, title, term, subject, max_score)')
      .eq('student_id', studentId)
      .order('created_at', { ascending: true })
      .limit(500);
    if (schoolId) gradesQuery = gradesQuery.eq('school_id', schoolId);

    let attendanceQuery = supabase
      .from('attendance')
      .select('id, student_id, status, date, school_id, class_id, notes')
      .eq('student_id', studentId)
      .order('date', { ascending: false })
      .limit(365);
    if (schoolId) attendanceQuery = attendanceQuery.eq('school_id', schoolId);

    let feesQuery = supabase
      .from('fees')
      .select('id, student_id, description, amount_due, amount_paid, status, term, created_at')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false });
    if (schoolId) feesQuery = feesQuery.eq('school_id', schoolId);

    const [studentResult, gradesResult, attendanceResult, feesResult, curriculumResult] =
      await Promise.all([
        studentQuery.maybeSingle(),
        gradesQuery,
        attendanceQuery,
        feesQuery,
        (async () => {
          let studQuery = supabase
            .from('students')
            .select('classes!inner(curriculum_id)')
            .eq('id', studentId);
          if (schoolId) studQuery = studQuery.eq('school_id', schoolId);
          const { data: stud } = await studQuery.maybeSingle();
          const curriculumId = (stud as any)?.classes?.curriculum_id;
          if (!curriculumId) return { data: [], error: null };
          return supabase
            .from('curriculum_subjects')
            .select('id, curriculum_id, subject_name, description')
            .eq('curriculum_id', curriculumId)
            .order('subject_name');
        })(),
      ]);

    if (studentResult.error) {
      logger.error('[useChildFullDetails] Fallback failed at student fetch:', studentResult.error);
      if (isNetworkOrTimeoutErr(studentResult.error)) {
        const cached = tryGetCached();
        if (cached && cached.id) return cached;
      }
      throw studentResult.error;
    }

    const rawStudent = studentResult.data as any;
    if (!rawStudent) return null;

    const student = {
      id: rawStudent.id,
      name: rawStudent.name,
      class_id: rawStudent.class_id,
      parent_phone: rawStudent.parent_phone,
      school_id: rawStudent.school_id,
      monthly_fee: Number(rawStudent.monthly_fee) || 0,
      address: rawStudent.address || null,
      classes: rawStudent.classes,
    };

    const grades = gradesResult.data || [];
    const attendance = attendanceResult.data || [];
    const fees = feesResult.data || [];
    const curriculum = (curriculumResult as any).data || [];

    const avgGrade = calcAvgGrade(grades);
    const attendanceRate = calcAttendanceRate(attendance);
    const { totalFeesRemaining, processedFees } = calcFeesRemaining(
      fees,
      current_term,
      student.monthly_fee
    );

    const feeIds = fees.map((f: any) => f.id).filter(Boolean);
    let payments: any[] = [];
    if (feeIds.length > 0) {
      try {
        let pQuery = supabase
          .from('fee_payments')
          .select('id, fee_id, amount, payment_date, notes, school_id')
          .in('fee_id', feeIds)
          .order('payment_date', { ascending: false });
        if (schoolId) pQuery = pQuery.eq('school_id', schoolId);
        const { data: pData } = await pQuery;
        payments = pData || [];
      } catch (pErr) {
        if (!isNetworkOrTimeoutErr(pErr)) {
          logger.warn('[useChildFullDetails] payments fetch (non-fatal) failed:', pErr);
        }
      }
    }

    logger.log('[useChildFullDetails] Fallback succeeded for student:', studentId);
    return {
      ...student,
      className: student.classes?.name,
      grades,
      attendance,
      fees: processedFees,
      payments,
      curriculum,
      avgGrade,
      attendanceRate,
      feesRemaining: totalFeesRemaining,
      currentTerm: current_term,
      summary: {
        avgGrade,
        attendanceRate,
        feesRemaining: totalFeesRemaining,
        currentTerm: current_term,
      },
    };
  }
}

export function useChildFullDetails(studentId: string | undefined) {
  const { session, user } = useAuth();
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ['child-full-details', studentId],
    queryFn: async () => {
      if (!studentId || (!user?.schoolId && !user?.isSuperAdmin)) return null;
      return fetchChildFullDetails({ studentId, schoolId: user.schoolId, queryClient });
    },
    enabled: !!(session && studentId && (user?.schoolId || user?.isSuperAdmin)),
    staleTime: DEFAULT_STALE_TIME,
    placeholderData: (previousData) => {
      if (previousData) return previousData;
      if (!studentId) return undefined;

      // 1. الفحص من الكاش المباشر
      const cached = queryClient.getQueryData(['child-full-details', studentId]) as any;
      if (cached) return cached;

      // 2. الجسر اللحظي (Cache Bridging): قراءة الطالب فورياً من قائمة الطلاب المحملة مسبقاً (المصفوفة أو المقسمة لصفحات)
      const studentsQueries = queryClient.getQueriesData<any>({ queryKey: ['students'] });
      for (const [, list] of studentsQueries) {
        const items = Array.isArray(list)
          ? list
          : (list && Array.isArray(list.data) ? list.data : null);
        if (items) {
          const found = items.find((s: any) => s.id === studentId);
          if (found) {
            return {
              ...found,
              className: found.classes?.name,
              grades: [],
              attendance: [],
              fees: [],
              payments: [],
              curriculum: [],
              avgGrade: 0,
              attendanceRate: 0,
              feesRemaining: Number(found.monthly_fee) || 0,
              currentTerm: getCurrentTerm(),
              summary: { avgGrade: 0, attendanceRate: 0, feesRemaining: Number(found.monthly_fee) || 0, currentTerm: getCurrentTerm() },
              _isPlaceholder: true,
            };
          }
        }
      }

      // 3. الجسر اللحظي لأولياء الأمور من كاش parent-children
      const parentQueries = queryClient.getQueriesData<any[]>({ queryKey: ['parent-children'] });
      for (const [, list] of parentQueries) {
        if (Array.isArray(list)) {
          const found = list.find((s: any) => s.id === studentId);
          if (found) {
            return {
              ...found,
              className: found.className || found.classes?.name,
              grades: [],
              attendance: [],
              fees: [],
              payments: [],
              curriculum: [],
              avgGrade: found.avgGrade || 0,
              attendanceRate: found.attendanceRate || 0,
              feesRemaining: Number(found.feesRemaining ?? found.monthly_fee) || 0,
              currentTerm: getCurrentTerm(),
              summary: {
                avgGrade: found.avgGrade || 0,
                attendanceRate: found.attendanceRate || 0,
                feesRemaining: Number(found.feesRemaining ?? found.monthly_fee) || 0,
                currentTerm: getCurrentTerm(),
              },
              _isPlaceholder: true,
            };
          }
        }
      }

      return undefined;
    },
    refetchOnWindowFocus: false,
    retry: (failureCount, error: any) => {
      if (error?.code === 'PGRST202' || (error?.status >= 400 && error?.status < 500)) {
        return false;
      }
      return failureCount < 1;
    },
    retryDelay: 1000,
  });
}
