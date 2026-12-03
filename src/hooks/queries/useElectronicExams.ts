import { useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { realtimeEngine } from '@/lib/RealtimeEngine';
import { useAuth } from '@/contexts/AuthContext';
import { logger } from '@/utils/logger';
import { isExamAnswerCorrect } from '@/utils/arabicSearch';
import { sendPushToUsers } from '@/utils/pushNotifications';

const db = supabase as any;

// ─── Types ────────────────────────────────────────────────────────────────────

export type QuestionType = 'true_false' | 'multiple_choice' | 'fill_blank';
export type ExamStatus = 'draft' | 'published' | 'archived';

export interface ExamQuestion {
  id: string;
  exam_id: string;
  school_id: string;
  question_type: QuestionType;
  question_text: string;
  options: string[] | null; // for multiple_choice: ['أ...', 'ب...', 'ج...', 'د...']
  correct_answer: string;
  order_index: number;
  created_at: string;
  /** حكم السيرفر على إجابة الطالب في هذه المحاولة (يُعاد مع أسئلة نتيجة التسليم) */
  is_correct?: boolean;
}

export interface ElectronicExam {
  id: string;
  school_id: string;
  class_id: string;
  teacher_id: string;
  title: string;
  subject: string;
  duration_minutes: number;
  instructions: string | null;
  status: ExamStatus;
  available_from?: string | null;
  available_until?: string | null;
  language?: 'ar' | 'en';
  /** الحد الزمني لكل سؤال بالثواني (اختياري) */
  question_time_limit_seconds?: number | null;
  /** منع الطالب من الرجوع إلى الأسئلة السابقة */
  prevent_backtracking?: boolean;
  /** الحد الأساسي للمحاولات (1 افتراضياً) + المحاولات الإضافية الممنوحة للطالب */
  max_attempts?: number;
  created_at: string;
  updated_at: string;
  // joined
  class_name?: string;
  questions_count?: number;
  attempts_count?: number;
  avg_score?: number;
  /** لولي الأمر: عدد المحاولات التي استهلكها الطالب فعلاً */
  attempts_used?: number;
  /** لولي الأمر: عدد المحاولات الإضافية الممنوحة لهذا الطالب تحديداً */
  granted_attempts?: number;
}

/** محاولة إضافية ممنوحة لطالب بعينه (كل صف = محاولة إضافية واحدة) */
export interface ExamRetakeGrant {
  id: string;
  exam_id: string;
  student_id: string;
  school_id: string;
  granted_by: string | null;
  created_at: string;
}

/** فحص ما إذا كان النص مكتوباً بالإنجليزية لتحديد اتجاه LTR وترقيم A/B/C/D */
export function isEnglishText(text?: string | null): boolean {
  if (!text) return false;
  const cleaned = text.replace(/[^a-zA-Z\u0600-\u06FF]/g, '').trim();
  if (!cleaned) return false;
  return /^[a-zA-Z]/.test(cleaned);
}

/** تحويل وتفريغ الخيارات بأمان لمنع أي استثناء في حال كانت المخزنة نصاً أو غير مصفوفة */
export function safeParseOptions(opts: any): string[] {
  if (!opts) return [];
  if (Array.isArray(opts)) return opts.map(String);
  if (typeof opts === 'string') {
    try {
      const parsed = JSON.parse(opts);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return [];
    }
  }
  if (typeof opts === 'object') {
    return Object.values(opts).map(String);
  }
  return [];
}

/** قراءة إجابات الطالب بأمان من المحاولة سواء كانت كائناً أو نص JSON */
export function safeParseAnswers(answers: any): Record<string, string> {
  if (!answers) return {};
  if (typeof answers === 'string') {
    try {
      const parsed = JSON.parse(answers);
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof answers === 'object' && answers !== null ? answers : {};
}

export interface ExamAttempt {
  id: string;
  exam_id: string;
  student_id: string;
  parent_id: string;
  answers: Record<string, string>; // question_id -> answer
  score: number;
  total_score: number;
  time_spent_seconds: number;
  tab_switches_count: number; // anti-cheat: number of tab/window switches during exam
  /** سبب الإنهاء الإجباري إن وُجد: خروج متعمد من التطبيق أو تجاوز حد المخالفات */
  auto_submit_reason?: 'intentional_exit' | 'max_violations' | null;
  /** رقم المحاولة للطالب في نفس الاختبار — يبدأ من 1 */
  attempt_number?: number;
  started_at: string;
  completed_at: string | null;
  // joined
  student_name?: string;
  /** إجمالي المحاولات التي أداها هذا الطالب في الاختبار */
  attempts_taken?: number;
}

// ─── Admin/Teacher Hooks ───────────────────────────────────────────────────────

/** قائمة اختبارات فصل معين — للأدمن/المعلم */
export function useClassElectronicExams(classId: string | null) {
  const { user, session } = useAuth();
  const queryKey = ['electronic-exams', 'class', classId, user?.schoolId];

  return useQuery<ElectronicExam[]>({
    queryKey,
    queryFn: async () => {
      if (!user?.schoolId || !classId) return [];

      const { data, error } = await db
        .from('electronic_exams')
        .select(`
          *,
          classes(name),
          exam_questions(id),
          exam_attempts(id, score, total_score)
        `)
        .eq('school_id', user.schoolId)
        .eq('class_id', classId)
        .order('created_at', { ascending: false })
        .limit(50); // الاختبارات لفصل واحد — 50 كافية

      if (error) throw error;

      return (data || []).map((e: any) => ({
        ...e,
        class_name: e.classes?.name || '',
        questions_count: Array.isArray(e.exam_questions) ? e.exam_questions.length : 0,
        attempts_count: Array.isArray(e.exam_attempts) ? e.exam_attempts.length : 0,
        avg_score: (() => {
          const attempts = Array.isArray(e.exam_attempts) ? e.exam_attempts : [];
          if (!attempts.length) return 0;
          const completed = attempts.filter((a: any) => a.total_score > 0);
          if (!completed.length) return 0;
          const sum = completed.reduce((acc: number, a: any) =>
            acc + Math.round((a.score / a.total_score) * 100), 0);
          return Math.round(sum / completed.length);
        })(),
      })) as ElectronicExam[];
    },
    enabled: !!(session && user?.schoolId && classId),
    staleTime: 3 * 60 * 1000,
  });
}

/** أسئلة اختبار واحد */
export function useExamQuestions(examId: string | undefined | null, options?: { excludeAnswer?: boolean }) {
  const { session } = useAuth();

  return useQuery<ExamQuestion[]>({
    queryKey: ['exam-questions', examId, options?.excludeAnswer ? 'no-answer' : 'with-answer'],
    queryFn: async () => {
      if (!examId) return [];

      if (options?.excludeAnswer) {
        // الجلب من دالة RPC الآمنة المخصصة للطلاب (بدون correct_answer والمتوافقة مع RLS الجديد)
        const { data, error } = await db.rpc('get_student_exam_questions', {
          p_exam_ids: [examId],
        });
        if (error) {
          logger.error('[useExamQuestions] get_student_exam_questions error:', error.message);
          throw error;
        }
        return (data || []) as ExamQuestion[];
      }

      const { data, error } = await db
        .from('exam_questions')
        .select('id, exam_id, school_id, question_type, question_text, options, correct_answer, order_index, created_at')
        .eq('exam_id', examId)
        .order('order_index', { ascending: true });
      if (error) throw error;
      return (data || []) as ExamQuestion[];
    },
    enabled: !!(session && examId),
    staleTime: 30 * 1000,
  });
}

/** مراجعة أسئلة اختبار مع الإجابات النموذجية بعد تسليم المحاولة حصراً عبر RPC */
export function useExamReviewQuestions(examId: string | undefined) {
  const { session } = useAuth();

  return useQuery<ExamQuestion[]>({
    queryKey: ['exam-review-questions', examId],
    queryFn: async () => {
      if (!examId) return [];
      try {
        const { data, error } = await db.rpc('get_exam_review_questions', {
          p_exam_id: examId,
        });
        if (!error && Array.isArray(data) && data.length > 0) {
          return data as ExamQuestion[];
        }
        if (error) {
          logger.warn('[useExamReviewQuestions] RPC error:', error?.message);
        }
      } catch (e) {
        logger.warn('[useExamReviewQuestions] RPC exception:', e);
      }

      // بديل مباشر: دالة RPC الآمنة لأسئلة الطلاب (بدون correct_answer)
      try {
        const { data: rpcData, error: rpcError } = await db.rpc('get_student_exam_questions', {
          p_exam_ids: [examId],
        });
        if (!rpcError && Array.isArray(rpcData)) {
          return rpcData as ExamQuestion[];
        }
      } catch (rpcEx) {
        logger.warn('[useExamReviewQuestions] get_student_exam_questions RPC fallback exception:', rpcEx);
      }

      return [];
    },
    enabled: !!(session && examId),
    staleTime: 5 * 60 * 1000,
  });
}


/** محاولات اختبار واحد — للأدمن. تُعاد أحدث محاولة لكل طالب (الدرجة المعتمدة = آخر محاولة) */
export function useExamAttempts(examId: string | null) {
  const { user, session } = useAuth();

  return useQuery<ExamAttempt[]>({
    queryKey: ['exam-attempts', examId],
    queryFn: async () => {
      if (!examId) return [];
      const { data, error } = await db
        .from('exam_attempts')
        .select(`
          *,
          student:students!exam_attempts_student_id_fkey(name)
        `)
        .eq('exam_id', examId)
        .order('attempt_number', { ascending: false })
        .limit(500); // محاولات اختبار واحد — 500 تكفي فصلاً كاملاً مع تكرار المحاولات
      if (error) throw error;

      // ✅ الطالب قد يملك عدة محاولات: نُبقي الأحدث لكل طالب مع عدد محاولاته الكلي
      const latestByStudent = new Map<string, ExamAttempt>();
      const countByStudent = new Map<string, number>();

      (data || []).forEach((a: any) => {
        countByStudent.set(a.student_id, (countByStudent.get(a.student_id) || 0) + 1);
        const prev = latestByStudent.get(a.student_id);
        const aNum = a.attempt_number ?? 1;
        const prevNum = prev?.attempt_number ?? 1;
        if (!prev || aNum > prevNum) {
          latestByStudent.set(a.student_id, {
            ...a,
            student_name: a.student?.name || 'طالب',
          } as ExamAttempt);
        }
      });

      return Array.from(latestByStudent.values()).map(a => ({
        ...a,
        attempts_taken: countByStudent.get(a.student_id) || 1,
      }));
    },
    enabled: !!(session && examId),
    staleTime: 15 * 1000,
  });
}

/** كل المحاولات الإضافية الممنوحة لطلاب اختبار معيّن — للأدمن/المعلم */
export function useExamRetakeGrants(examId: string | null) {
  const { session } = useAuth();

  return useQuery<ExamRetakeGrant[]>({
    queryKey: ['exam-retake-grants', examId],
    queryFn: async () => {
      if (!examId) return [];
      const { data, error } = await db
        .from('exam_retake_grants')
        .select('*')
        .eq('exam_id', examId)
        .order('created_at', { ascending: true })
        .limit(1000);
      if (error) throw error;
      return (data || []) as ExamRetakeGrant[];
    },
    enabled: !!(session && examId),
    staleTime: 15 * 1000,
  });
}

/** منح طالب بعينه محاولة إضافية واحدة لإعادة الاختبار */
export function useGrantExamRetake() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ examId, studentId }: { examId: string; studentId: string }) => {
      const { data, error } = await db.rpc('grant_exam_retake', {
        p_exam_id: examId,
        p_student_id: studentId,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: (_data, variables) => {
      // ✅ إبطال مقصود: قائمة المنح فقط. إبطال 'electronic-exams' كان يعيد جلب
      // الـ select المتشعّب (classes/questions/attempts) بلا داعٍ ويستغرق ثوانٍ.
      queryClient.invalidateQueries({ queryKey: ['exam-retake-grants', variables.examId] });
    },
    onError: (err: any) => {
      toast.error('فشل منح المحاولة', { description: err.message });
    },
  });
}

/** إنشاء اختبار جديد */
export function useCreateElectronicExam() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      class_id: string;
      title: string;
      subject: string;
      duration_minutes: number;
      instructions?: string;
      available_from?: string | null;
      available_until?: string | null;
      language?: 'ar' | 'en';
      question_time_limit_seconds?: number | null;
      prevent_backtracking?: boolean;
    }) => {
      if (!user?.schoolId || !user?.id) throw new Error('بيانات المستخدم غير مكتملة');
      const baseInsert = {
        school_id:        user.schoolId,
        teacher_id:       user.id,
        class_id:         data.class_id,
        title:            data.title.trim(),
        subject:          data.subject.trim(),
        duration_minutes: data.duration_minutes,
        instructions:     data.instructions?.trim() || null,
        available_from:   data.available_from || new Date().toISOString(),
        available_until:  data.available_until || null,
        language:         data.language || 'ar',
        status:           'draft',
      };
      const extendedInsert = {
        ...baseInsert,
        question_time_limit_seconds: data.question_time_limit_seconds ?? null,
        prevent_backtracking:        data.prevent_backtracking ?? false,
      };
      let { data: exam, error } = await db
        .from('electronic_exams')
        .insert(extendedInsert)
        .select()
        .single();
      if (error && (error.code === 'PGRST204' || error.code === '42703')) {
        logger.warn('[useCreateElectronicExam] anti-book columns missing in DB, falling back:', error.message);
        const retry = await db
          .from('electronic_exams')
          .insert(baseInsert)
          .select()
          .single();
        exam = retry.data;
        error = retry.error;
      }
      if (error) throw error;
      return exam;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['electronic-exams'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err: any) => {
      toast.error('فشل إنشاء الاختبار', { description: err.message });
    },
  });
}

async function notifyClassParentsAboutPublishedExam(exam: {
  id: string;
  class_id: string;
  school_id: string;
  title: string;
  subject: string;
}) {
  try {
    const { data: studentsRows } = await db
      .from('students')
      .select('id, parent_phone, student_parents(parent_id)')
      .eq('class_id', exam.class_id)
      .eq('school_id', exam.school_id);

    const parentIdSet = new Set<string>();
    const unlinkedPhones: string[] = [];

    (studentsRows || []).forEach((st: any) => {
      const links = st.student_parents || [];
      if (links.length > 0) {
        links.forEach((sp: any) => {
          if (sp?.parent_id) parentIdSet.add(sp.parent_id);
        });
      } else if (st.parent_phone) {
        unlinkedPhones.push(String(st.parent_phone));
      }
    });

    if (unlinkedPhones.length > 0) {
      const phoneCandidates = new Set<string>();
      unlinkedPhones.forEach((raw) => {
        const clean = raw.replace(/[^0-9+]/g, '');
        if (!clean) return;
        phoneCandidates.add(raw);
        phoneCandidates.add(clean);
        const noZero = clean.startsWith('0') ? clean.slice(1) : clean;
        phoneCandidates.add(`+2${noZero}`);
        phoneCandidates.add(`2${noZero}`);
      });

      if (phoneCandidates.size > 0) {
        const { data: matchedProfiles } = await db
          .from('profiles')
          .select('id')
          .eq('school_id', exam.school_id)
          .in('phone', Array.from(phoneCandidates));
        (matchedProfiles || []).forEach((p: any) => {
          if (p?.id) parentIdSet.add(p.id);
        });
      }
    }

    const parentIds = Array.from(parentIdSet);
    if (parentIds.length === 0) return;

    const notifTitle = `اختبار إلكتروني جديد: ${exam.title}`;
    const notifBody = `تم نشر اختبار مادة ${exam.subject} — يمكن للطالب البدء الآن`;
    const dedupKey = `exam-${exam.id}`;

    // Insert in-app notifications if the SQL trigger is not yet active on the database
    try {
      const { data: existingNotifs } = await db
        .from('notifications')
        .select('id')
        .contains('metadata', { exam_id: exam.id })
        .limit(1);

      if (!existingNotifs || existingNotifs.length === 0) {
        await db.from('notifications').insert(
          parentIds.map((parentId) => ({
            user_id: parentId,
            school_id: exam.school_id,
            type: 'new_exam',
            title: notifTitle,
            message: notifBody,
            is_read: false,
            metadata: {
              exam_id: exam.id,
              class_id: exam.class_id,
              url: '/exams',
              dedup_key: dedupKey,
            },
          }))
        );
      }
    } catch (notifInsertErr) {
      logger.warn('[notifyPublishedExam] Notification table insert fallback skipped:', notifInsertErr);
    }

    await sendPushToUsers({
      userIds: parentIds,
      title: notifTitle,
      body: notifBody,
      url: '/exams',
      type: 'new_exam',
      dedupKey,
    });
  } catch (err) {
    logger.warn('[notifyPublishedExam] Failed to notify parents:', err);
  }
}

/** تحديث بيانات اختبار */
export function useUpdateElectronicExam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      id: string;
      class_id: string;
      title?: string;
      subject?: string;
      duration_minutes?: number;
      instructions?: string | null;
      available_from?: string | null;
      available_until?: string | null;
      language?: 'ar' | 'en';
      question_time_limit_seconds?: number | null;
      prevent_backtracking?: boolean;
      status?: ExamStatus;
    }) => {
      const { id, class_id, ...updates } = data;
      void class_id;

      let previousStatus: ExamStatus | undefined;
      if (updates.status === 'published') {
        const { data: prev } = await db
          .from('electronic_exams')
          .select('status')
          .eq('id', id)
          .maybeSingle();
        previousStatus = prev?.status;
      }

      let { data: exam, error } = await db
        .from('electronic_exams')
        .update({ ...updates, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select()
        .single();
      if (
        error &&
        (error.code === 'PGRST204' ||
          error.code === '42703' ||
          /column|schema cache/i.test(error.message || ''))
      ) {
        const { question_time_limit_seconds: _qtl, prevent_backtracking: _pb, ...fallbackUpdates } = updates;
        void _qtl;
        void _pb;
        const retry = await db
          .from('electronic_exams')
          .update({ ...fallbackUpdates, updated_at: new Date().toISOString() })
          .eq('id', id)
          .select()
          .single();
        exam = retry.data;
        error = retry.error;
      }
      if (error) throw error;

      if (exam && updates.status === 'published' && previousStatus !== 'published') {
        void notifyClassParentsAboutPublishedExam({
          id: exam.id,
          class_id: exam.class_id,
          school_id: exam.school_id,
          title: exam.title,
          subject: exam.subject,
        });
      }

      return exam;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['electronic-exams'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err: any) => {
      toast.error('فشل تحديث الاختبار', { description: err.message });
    },
  });
}

/** حذف اختبار */
export function useDeleteElectronicExam() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, classId }: { id: string; classId: string }) => {
      const { error } = await db.from('electronic_exams').delete().eq('id', id);
      if (error) throw error;
      return classId;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['electronic-exams'] });
      queryClient.invalidateQueries({ queryKey: ['exam-attempts'] });
      queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
    },
    onError: (err: any) => {
      toast.error('فشل حذف الاختبار', { description: err.message });
    },
  });
}

/** حفظ أسئلة الاختبار (bulk upsert) */
export function useSaveExamQuestions() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      examId,
      questions,
    }: {
      examId: string;
      questions: Array<{
        id?: string;
        question_type: QuestionType;
        question_text: string;
        options: string[] | null;
        correct_answer: string;
        order_index: number;
      }>;
    }) => {
      if (!user?.schoolId) throw new Error('school_id مفقود');

      const keptIds = questions.filter(q => !!q.id).map(q => q.id as string);
      const keptIdSet = new Set(keptIds);

      // 1. جلب المعرفات الحالية ثم حذف الأسئلة المُزالة فقط بدون تعقيد فلاتر NOT IN
      const { data: currentQuestionRows, error: currentFetchError } = await db
        .from('exam_questions')
        .select('id')
        .eq('exam_id', examId);
      if (currentFetchError) throw currentFetchError;

      const toDeleteIds = (currentQuestionRows || [])
        .map((r: any) => r.id as string)
        .filter((qid: string) => !keptIdSet.has(qid));

      if (toDeleteIds.length > 0) {
        const { error: deleteError } = await db
          .from('exam_questions')
          .delete()
          .in('id', toDeleteIds);
        if (deleteError) throw deleteError;
      }

      if (questions.length === 0) return [];

      // 2. فصل الأسئلة الموجودة (تملك id) عن الأسئلة الجديدة (بدون id)
      // حتى لا يُرسل PostgREST قيماً فارغة id: null عند خلط المفاتيح في نفس المصفوفة
      const existingRows: any[] = [];
      const newRows: any[] = [];

      questions.forEach((q, i) => {
        const cleanOptions = Array.isArray(q.options)
          ? q.options.map((o: any) => (typeof o === 'string' ? o.trim() : o))
          : q.options;

        const baseRow: any = {
          exam_id:        examId,
          school_id:      user.schoolId,
          question_type:  q.question_type,
          question_text:  q.question_text.trim(),
          options:        cleanOptions,
          correct_answer: q.correct_answer.trim(),
          order_index:    i,
        };

        if (q.id) {
          existingRows.push({ id: q.id, ...baseRow });
        } else {
          newRows.push(baseRow);
        }
      });

      const savedRows: any[] = [];

      if (existingRows.length > 0) {
        const { data: updatedData, error: updateError } = await db
          .from('exam_questions')
          .upsert(existingRows, { onConflict: 'id' })
          .select();
        if (updateError) throw updateError;
        if (Array.isArray(updatedData)) savedRows.push(...updatedData);
      }

      if (newRows.length > 0) {
        const { data: insertedData, error: insertError } = await db
          .from('exam_questions')
          .insert(newRows)
          .select();
        if (insertError) throw insertError;
        if (Array.isArray(insertedData)) savedRows.push(...insertedData);
      }

      savedRows.sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));

      // 3. 🎯 إعادة تصحيح وحساب درجات الطلاب تلقائياً عند تغيير الإجابة
      try {
        const { data: rescoreData, error: rescoreErr } = await db.rpc('recalculate_exam_scores', {
          p_exam_id: examId,
        });
        if (!rescoreErr && rescoreData?.attempts_updated > 0) {
          logger.log(`[Exam] Recalculated ${rescoreData.attempts_updated} student attempt(s) automatically!`);
        }
      } catch (rErr) {
        logger.warn('[Exam] Server rescore skipped:', rErr);
      }

      return savedRows;
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['exam-questions', vars.examId] });
      queryClient.invalidateQueries({ queryKey: ['exam-attempts'] });
      queryClient.invalidateQueries({ queryKey: ['electronic-exams'] });
    },
    onError: (err: any) => {
      toast.error('فشل حفظ الأسئلة', { description: err.message });
    },
  });
}

// ─── Parent Hooks ──────────────────────────────────────────────────────────────

/** دالة مساعدة لتوليد كافة صيغ أرقام الهواتف المحتملة (المحلية، الدولية، بدون أصفار، مع +20 وغيرها) */
function getAllPhoneVariants(phone?: string | null): string[] {
  if (!phone) return [];
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return [trimmed];

  const variants = new Set<string>();
  variants.add(trimmed);
  variants.add(digits);

  if (digits.length >= 9) {
    const last10 = digits.slice(-10);
    const last9 = digits.slice(-9);

    variants.add(last10);
    variants.add(`0${last10}`);
    variants.add(`20${last10}`);
    variants.add(`+20${last10}`);
    variants.add(`0020${last10}`);

    variants.add(last9);
    variants.add(`0${last9}`);
  }
  return Array.from(variants);
}

/** اختبارات ولي الأمر (كل أبنائه) */
export function useParentElectronicExams() {
  const { user, session } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ['electronic-exams', 'parent', user?.id], [user?.id]);

  // Realtime: لما يُنشر اختبار جديد أو تتعدل نتيجة أو محاولة طالب تنعكس مباشرة
  useEffect(() => {
    if (!user?.id) return;

    const unsubExams = realtimeEngine.subscribe(
      'electronic_exams',
      () => {
        queryClient.invalidateQueries({ queryKey });
      },
      user?.schoolId ? { filter: `school_id=eq.${user.schoolId}` } : undefined
    );

    const unsubAttempts = realtimeEngine.subscribe(
      'exam_attempts',
      () => {
        queryClient.invalidateQueries({ queryKey });
      }
    );

    return () => {
      unsubExams();
      unsubAttempts();
    };
  }, [user?.id, user?.schoolId, queryClient, queryKey]);

  return useQuery<Array<ElectronicExam & { student_id: string; student_name: string; attempt?: ExamAttempt }>>({
    queryKey,
    queryFn: async () => {
      if (!user?.id) return [];

      // ── 1. المحاولة عبر RPC المباشر الآمن (أسرع، 0 أخطاء RLS، استعلام خادم واحد) ──
      try {
        const { data: rpcData, error: rpcErr } = await db.rpc('get_parent_electronic_exams', {
          p_parent_id: user.id,
          p_school_id: user.schoolId || null,
        });

        if (!rpcErr && Array.isArray(rpcData) && rpcData.length > 0) {
          return rpcData as Array<ElectronicExam & { student_id: string; student_name: string; attempt?: ExamAttempt }>;
        }
        if (rpcErr) {
          logger.warn('[useParentElectronicExams] RPC get_parent_electronic_exams not available, using fallback:', rpcErr.message);
        }
      } catch (rpcEx) {
        logger.warn('[useParentElectronicExams] RPC exception:', rpcEx);
      }

      // ── 2. البديل المباشر الموثوق: استعلامات شاملة للأبناء عبر student_parents + الهاتف مع معالجة الربط التلقائي ──
      const studentMap = new Map<string, { student_id: string; student: any }>();

      // 2أ. جلب الأبناء المرتبطين مسبقاً عبر student_parents
      try {
        const { data: spData, error: spErr } = await db
          .from('student_parents')
          .select('student_id, students(id, name, class_id, school_id, classes(name))')
          .eq('parent_id', user.id);

        if (!spErr && spData) {
          spData.forEach((c: any) => {
            if (c.student_id && c.students) {
              studentMap.set(c.student_id, {
                student_id: c.student_id,
                student: c.students,
              });
            }
          });
        }
      } catch (spCatch) {
        logger.warn('[useParentElectronicExams] student_parents query warning:', spCatch);
      }

      // 2ب. جلب الأبناء برقم هاتف ولي الأمر (لضمان شمول كافة الأبناء حتى لو لم يتم ربطهم بعد)
      let effectivePhone = user.phone;
      if (!effectivePhone) {
        try {
          const { data: prof } = await db.from('profiles').select('phone').eq('id', user.id).maybeSingle();
          if (prof?.phone) effectivePhone = prof.phone;
        } catch { /* ignore */ }
      }

      if (effectivePhone) {
        try {
          const phoneVariants = getAllPhoneVariants(effectivePhone);
          if (phoneVariants.length > 0) {
            const { data: phoneStudents, error: pErr } = await db
              .from('students')
              .select('id, name, class_id, school_id, classes(name)')
              .in('parent_phone', phoneVariants);

            if (!pErr && phoneStudents && phoneStudents.length > 0) {
              const unlinked: any[] = [];
              phoneStudents.forEach((s: any) => {
                if (!studentMap.has(s.id)) {
                  studentMap.set(s.id, {
                    student_id: s.id,
                    student: s,
                  });
                  unlinked.push(s);
                }
              });

              // إصلاح وربط تلقائي بالخلفية لعدم تكرار البحث مستقبلاً
              if (unlinked.length > 0) {
                const linksToInsert = unlinked.map((s: any) => ({
                  school_id: s.school_id || user.schoolId,
                  student_id: s.id,
                  parent_id: user.id,
                }));
                db.from('student_parents').upsert(linksToInsert, { onConflict: 'student_id,parent_id' }).then();
              }
            }
          }
        } catch (phoneErr) {
          logger.warn('[useParentElectronicExams] phone fallback error:', phoneErr);
        }
      }

      const childrenList = Array.from(studentMap.values());
      if (!childrenList.length) return [];

      const classIds = [...new Set(
        childrenList.map((c) => c.student?.class_id).filter(Boolean)
      )];

      if (!classIds.length) return [];

      // 2ج. جلب الاختبارات المنشورة للفصول التابعة لأبناء ولي الأمر
      let exams: any[] = [];
      try {
        const { data: examsData, error: exErr } = await db
          .from('electronic_exams')
          .select('*, classes(name)')
          .eq('status', 'published')
          .in('class_id', classIds)
          .order('created_at', { ascending: false })
          .limit(50);

        if (!exErr && examsData) {
          exams = examsData;
        } else {
          // استعلام بسيط بدون join كخطة بديلة
          const { data: simpleExams } = await db
            .from('electronic_exams')
            .select('*')
            .eq('status', 'published')
            .in('class_id', classIds)
            .order('created_at', { ascending: false })
            .limit(50);
          exams = simpleExams || [];
        }
      } catch (exErr) {
        logger.error('[useParentElectronicExams] exams query failed:', exErr);
        return [];
      }

      if (!exams.length) return [];

      // 2د. جلب عدد الأسئلة بأمان
      const examIds = exams.map((e: any) => e.id);
      const questionCounts: Record<string, number> = {};
      try {
        const { data: qData } = await db.rpc('get_student_exam_questions', {
          p_exam_ids: examIds,
        });
        (qData || []).forEach((q: any) => {
          questionCounts[q.exam_id] = (questionCounts[q.exam_id] || 0) + 1;
        });
      } catch (qErr) {
        logger.warn('[useParentElectronicExams] get_student_exam_questions count warning:', qErr);
      }

      // 2هـ. جلب محاولات ولي الأمر / الأبناء بدقة مع دعم التوأم والأخوة
      const studentIds = childrenList.map((c) => c.student_id);
      const attemptsMap = new Map<string, ExamAttempt>();
      const attemptsCountMap = new Map<string, number>();
      try {
        let attemptsQuery = db
          .from('exam_attempts')
          .select('id, exam_id, student_id, parent_id, score, total_score, attempt_number, time_spent_seconds, tab_switches_count, started_at, completed_at, answers')
          .in('exam_id', examIds);

        if (studentIds.length > 0) {
          attemptsQuery = attemptsQuery.or(`parent_id.eq.${user.id},student_id.in.(${studentIds.join(',')})`);
        } else {
          attemptsQuery = attemptsQuery.eq('parent_id', user.id);
        }

        const { data: attempts } = await attemptsQuery;
        (attempts || []).forEach((a: any) => {
          const key = `${a.exam_id}_${a.student_id}`;
          const prev = attemptsMap.get(key);
          if (!prev || (a.attempt_number ?? 1) > (prev.attempt_number ?? 1)) {
            attemptsMap.set(key, a);
          }
          attemptsCountMap.set(key, (attemptsCountMap.get(key) || 0) + 1);
          if (!attemptsMap.has(a.exam_id)) {
            attemptsMap.set(a.exam_id, a);
          }
        });
      } catch (attErr) {
        logger.warn('[useParentElectronicExams] attempts query warning:', attErr);
      }

      // 2و. جلب المحاولات الإضافية الممنوحة لكل طالب على حدة
      const grantsCountMap = new Map<string, number>();
      try {
        const { data: grantsData } = await db
          .from('exam_retake_grants')
          .select('exam_id, student_id')
          .in('exam_id', examIds);
        (grantsData || []).forEach((g: any) => {
          const key = `${g.exam_id}_${g.student_id}`;
          grantsCountMap.set(key, (grantsCountMap.get(key) || 0) + 1);
        });
      } catch (grErr) {
        logger.warn('[useParentElectronicExams] retake grants query warning:', grErr);
      }

      // 2ز. دمج النتائج مع بيانات الطلاب (دعم كامل للأخوة في نفس الفصل)
      const result: any[] = [];
      for (const exam of exams) {
        const matchingChildren = childrenList.filter((c) => c.student?.class_id === exam.class_id);
        for (const childItem of matchingChildren) {
          if (!childItem?.student) continue;
          const attemptKey = `${exam.id}_${childItem.student.id}`;
          const attempt = attemptsMap.get(attemptKey) || attemptsMap.get(exam.id) || null;
          const granted = grantsCountMap.get(attemptKey) || 0;
          result.push({
            ...exam,
            class_name:      exam.classes?.name || childItem.student?.classes?.name || '',
            questions_count: questionCounts[exam.id] || 0,
            max_attempts:    (exam.max_attempts ?? 1) + granted,
            granted_attempts: granted,
            attempts_used:   attemptsCountMap.get(attemptKey) || (attempt ? 1 : 0),
            student_id:      childItem.student.id,
            student_name:    childItem.student.name,
            attempt,
          });
        }
      }
      return result;
    },
    // ✅ لا يتم جلب اختبارات أولياء الأمور إلا إذا كان المستخدم ولي أمر فعلياً
    enabled: !!(session && user?.id && user?.role === 'parent'),
    staleTime: 3 * 60 * 1000,
  });
}

/** إرسال إجابات الاختبار — التصحيح يتم بالكامل على السيرفر مع تجديد التوكن التلقائي */
export function useSubmitExamAttempt() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      examId,
      studentId,
      answers,
      timeSpentSeconds,
      questions,
      tabSwitchesCount = 0,
      autoSubmitReason = null,
    }: {
      examId: string;
      studentId: string;
      answers: Record<string, string>;
      timeSpentSeconds: number;
      questions: ExamQuestion[];
      tabSwitchesCount?: number;
      /** سبب الإنهاء الإجباري: خروج متعمد من التطبيق أو تجاوز حد المخالفات */
      autoSubmitReason?: 'intentional_exit' | 'max_violations' | null;
    }) => {
      if (!user?.id) throw new Error('المستخدم غير مسجّل الدخول');

      // 🔄 1. التأكد من صلاحية الـ Session وتجديد التوكن إذا كان منتهياً قبل الإرسال
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const currentSession = sessionData?.session;
        // إذا كان التوكن ينتهي خلال أقل من دقيقتين أو منتهي، نجدده فوراً
        if (!currentSession || (currentSession.expires_at && currentSession.expires_at * 1000 < Date.now() + 120000)) {
          logger.log('[Exam] Proactively refreshing auth session before submit...');
          await supabase.auth.refreshSession();
        }
      } catch (e) {
        logger.warn('[Exam] Proactive session check warning:', e);
      }

      // 🔄 2. دالة استدعاء الـ RPC مع دعم التوقيعين (7 معاملات أو 6 بدون p_auto_submit_reason)
      let useSevenArgs = true;
      const callSubmitRpc = async (withAutoReason: boolean) => {
        const payload: Record<string, any> = {
          p_exam_id:            examId,
          p_student_id:         studentId,
          p_parent_id:          user.id,
          p_answers:            answers,
          p_time_spent_seconds: timeSpentSeconds,
          p_tab_switches_count: tabSwitchesCount,
        };
        if (withAutoReason) {
          payload.p_auto_submit_reason = autoSubmitReason;
        }
        return db.rpc('submit_exam_attempt', payload);
      };

      const isMissingSignatureErr = (err: any) => {
        const msg = String(err?.message || '');
        return (
          err?.code === 'PGRST202' ||
          err?.code === '42883' ||
          /p_auto_submit_reason|could not find the function|function .* does not exist/i.test(msg)
        );
      };

      const isJwtExpiredErr = (err: any) => {
        const msg = String(err?.message || '');
        return (
          msg.includes('JWT') ||
          msg.includes('expired') ||
          msg.includes('token') ||
          err?.code === 'PGRST301' ||
          err?.status === 401
        );
      };

      const isTransientErr = (err: any) => {
        const msg = String(err?.message || '');
        return (
          err?.isCorsOrNetwork === true ||
          err?.status === 502 ||
          err?.status === 503 ||
          err?.status === 504 ||
          /timeout|timed out|failed to fetch|network|temporarily unavailable|502|503|504/i.test(msg)
        );
      };

      let rpcResult: any = null;
      let rpcError: any = null;

      const execWithSignatureFallback = async () => {
        let res = await callSubmitRpc(useSevenArgs);
        if (res.error && useSevenArgs && isMissingSignatureErr(res.error)) {
          logger.warn('[Exam] 7-arg submit_exam_attempt not found, retrying 6-arg signature:', res.error.message);
          useSevenArgs = false;
          res = await callSubmitRpc(false);
        }
        return res;
      };

      try {
        const res = await execWithSignatureFallback();
        rpcResult = res.data;
        rpcError = res.error;
      } catch (err) {
        rpcError = err;
      }

      // 🔄 3. إذا حدث خطأ JWT expired أثناء الـ RPC — نجدد التوكن ونعيد المحاولة فوراً
      if (rpcError && isJwtExpiredErr(rpcError)) {
        logger.warn('[Exam] JWT expired during submit_exam_attempt RPC, refreshing session and retrying...');
        const { error: refreshErr } = await supabase.auth.refreshSession();
        if (!refreshErr) {
          try {
            const retryRes = await execWithSignatureFallback();
            rpcResult = retryRes.data;
            rpcError = retryRes.error;
          } catch (err) {
            rpcError = err;
          }
        }
      }

      // 🔄 3-ب. إعادة محاولة تلقائية للأخطاء الشبكية أو خنق السيرفر العابر قبل الاستسلام
      if ((rpcError || !rpcResult) && isTransientErr(rpcError)) {
        for (const delayMs of [600, 1200]) {
          await new Promise((r) => setTimeout(r, delayMs));
          try {
            const retryRes = await execWithSignatureFallback();
            rpcResult = retryRes.data;
            rpcError = retryRes.error;
            if (!rpcError && rpcResult) break;
          } catch (err) {
            rpcError = err;
          }
        }
      }

      // ✅ لو الرفض سببه استنفاذ المحاولات فمنع التسليم قرار نهائي من السيرفر —
      // لا يجوز تجاوزه بالمسار الاحتياطي الذي يكتب في الجدول مباشرة.
      if (rpcError && /استنفذ/.test(rpcError.message || '')) {
        throw new Error(rpcError.message);
      }

      if (rpcError || !rpcResult) {
        logger.warn('[Exam] submit_exam_attempt RPC failed, checking safe review fallback:', rpcError?.message);

        // نحاول جلب الأسئلة مع الإجابات النموذجية عبر RPC فقط (متاح إن وجدت محاولة سابقة للطالب أو للمعلم)
        let reviewQuestions: ExamQuestion[] | null = null;
        try {
          const { data: revData } = await db.rpc('get_exam_review_questions', { p_exam_id: examId });
          if (Array.isArray(revData) && revData.length > 0 && revData.some((q: any) => Boolean(q?.correct_answer && String(q.correct_answer).trim()))) {
            reviewQuestions = revData as ExamQuestion[];
          }
        } catch { /* ignore */ }

        // 🛑 مهم: أسئلة الطالب العادية لا تحتوي على correct_answer لأسباب أمنية.
        // إذا لم نحصل على الإجابات النموذجية الحقيقية، يُمنع منعاً باتاً حفظ درجة 0 وهمية في قاعدة البيانات!
        // نُبقي المسودة والنسخة المحلية محفوظتين ونُرجع خطأ واضحاً ليتمكن الطالب من إعادة الإرسال بأمان.
        if (!reviewQuestions) {
          throw new Error(
            rpcError?.message ||
            'تعذر إتمام تصحيح الاختبار من السيرفر حالياً. إجاباتك محفوظة ولن تضيع — يرجى المحاولة مرة أخرى.'
          );
        }

        // Calculate score with flexible Arabic tolerance — مع تثبيت حكم كل سؤال
        // (is_correct) لتطابق الشاشة الدرجة المحسوبة في هذا المسار الاحتياطي
        let calculatedScore = 0;
        const scoredQuestions: ExamQuestion[] = reviewQuestions.map((q) => {
          const given = answers[q.id];
          const ok = !!(q.correct_answer && isExamAnswerCorrect(given, q.correct_answer, q.question_type, q.options));
          if (ok) calculatedScore++;
          return { ...q, is_correct: ok };
        });
        reviewQuestions = scoredQuestions;

        // Direct fallback: insert a new attempt row (كل محاولة صف مستقل برقمها)
        const { data: lastAttempt } = await db
          .from('exam_attempts')
          .select('attempt_number')
          .eq('exam_id', examId)
          .eq('student_id', studentId)
          .order('attempt_number', { ascending: false })
          .limit(1)
          .maybeSingle();

        const nextAttemptNumber = (lastAttempt?.attempt_number ?? 0) + 1;

        const { data: fallbackAttempt, error: fallbackError } = await db
          .from('exam_attempts')
          .insert({
            exam_id:            examId,
            student_id:         studentId,
            parent_id:          user.id,
            answers:            answers,
            score:              calculatedScore,
            total_score:        reviewQuestions.length,
            time_spent_seconds: timeSpentSeconds,
            tab_switches_count: tabSwitchesCount,
            auto_submit_reason: autoSubmitReason,
            attempt_number:     nextAttemptNumber,
            completed_at:       new Date().toISOString(),
          })
          .select('id, score, total_score')
          .single();

        if (fallbackError) {
          logger.error('[Exam] Direct attempt fallback also failed:', fallbackError.message);
          throw new Error(rpcError?.message || fallbackError.message || 'فشل تسليم الاختبار');
        }

        return {
          score: fallbackAttempt?.score ?? calculatedScore,
          totalScore: fallbackAttempt?.total_score ?? reviewQuestions.length,
          questions: reviewQuestions,
          answers,
        };
      }

      // Server returned: { score, total_score, questions, questions_with_answers }
      const scoredQs = (rpcResult.questions || rpcResult.questions_with_answers) as ExamQuestion[] | undefined;
      const finalTotalScore = rpcResult.total_score ?? rpcResult.totalScore ?? questions.length;
      return {
        score: rpcResult.score,
        totalScore: finalTotalScore,
        // correct_answer is revealed only AFTER server saves the attempt
        questions: (scoredQs && scoredQs.length > 0 ? scoredQs : questions) as ExamQuestion[],
        answers,
      };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['electronic-exams'] });
      queryClient.invalidateQueries({ queryKey: ['exam-attempts'] });
      queryClient.invalidateQueries({ queryKey: ['child-full-details'] });
    },
    onError: (err: any) => {
      toast.error('فشل إرسال الاختبار', { description: err.message });
    },
  });
}

// ─── المسودة الجارية (Autosave / استرجاع بعد انقطاع) ─────────────────────────

export interface ExamAttemptDraft {
  exam_id: string;
  student_id: string;
  parent_id: string;
  school_id: string;
  answers: Record<string, string>;
  current_question_index: number;
  tab_switches_count: number;
  started_at: string;
}

/** قراءة المسودة الجارية للطالب في اختبار معيّن — أساس استرجاع الاختبار بعد انقطاع الجهاز */
export async function fetchExamDraft(
  examId: string,
  studentId: string,
): Promise<ExamAttemptDraft | null> {
  try {
    const { data, error } = await db
      .from('exam_attempt_drafts')
      .select('exam_id, student_id, parent_id, school_id, answers, current_question_index, tab_switches_count, started_at')
      .eq('exam_id', examId)
      .eq('student_id', studentId)
      .maybeSingle();
    if (error || !data) return null;
    return {
      ...data,
      answers: safeParseAnswers(data.answers),
    } as ExamAttemptDraft;
  } catch {
    return null;
  }
}

/**
 * حفظ تقدّم الاختبار على السيرفر (كل ~15 ثانية وعند مغادرة الشاشة).
 * لا نرمي استثناء عند الفشل — الحفظ التدريجي تحسين وليس شرطاً لإكمال الاختبار.
 */
export async function saveExamDraft(draft: ExamAttemptDraft): Promise<void> {
  try {
    await db.from('exam_attempt_drafts').upsert(
      {
        exam_id:                draft.exam_id,
        student_id:             draft.student_id,
        parent_id:              draft.parent_id,
        school_id:              draft.school_id,
        answers:                draft.answers,
        current_question_index: draft.current_question_index,
        tab_switches_count:     draft.tab_switches_count,
        started_at:             draft.started_at,
        updated_at:             new Date().toISOString(),
      },
      { onConflict: 'exam_id,student_id' },
    );
  } catch {
    // فشل شبكة/انقطاع — المحاولة القادمة ستُحدّث المسودة
  }
}

/** حذف المسودة بعد التسليم الناجح (نجاح التسليم هو الإشارة الوحيدة للحذف) */
export async function deleteExamDraft(examId: string, studentId: string): Promise<void> {
  try {
    await db
      .from('exam_attempt_drafts')
      .delete()
      .eq('exam_id', examId)
      .eq('student_id', studentId);
  } catch {
    // غير حرج — تُنظَّف المسودة تلقائياً عند التسليم التالي
  }
}
