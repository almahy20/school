import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  useExamQuestions,
  useSubmitExamAttempt,
  safeParseOptions,
  fetchExamDraft,
  saveExamDraft,
  deleteExamDraft,
  type ElectronicExam,
  type ExamQuestion,
} from '@/hooks/queries/useElectronicExams';
import {
  attachExamGuardListeners,
  checkExamEnvironment,
  isNativeAndroid,
  startExamGuard,
  stopExamGuard,
} from '@/lib/examGuard';

// ── Seeded Shuffle (deterministic per student+exam, consistent across renders)
function seededShuffle<T>(arr: T[], seed: string): T[] {
  const out = [...arr];
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  for (let i = out.length - 1; i > 0; i--) {
    h = (Math.imul(h ^ (h >>> 16), 0x45d9f3b)) | 0;
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export type ExamScreen = 'confirm' | 'taking' | 'result';
export type AutoSubmitReason = 'time_up' | 'intentional_exit' | 'max_violations' | null;

const MAX_WEB_OR_FOCUS_VIOLATIONS = 2;
const VIOLATION_COOLDOWN_MS = 1200;

export interface SubmitResult {
  score: number;
  totalScore: number;
  questions: ExamQuestion[];
  answers: Record<string, string>;
}

export interface UseExamRunnerParams {
  exam: ElectronicExam;
  studentId: string;
}

/** فاصل الحفظ التدريجي على السيرفر أثناء الحل */
const DRAFT_AUTOSAVE_MS = 15_000;

export function useExamRunner({ exam, studentId }: UseExamRunnerParams) {
  const { user } = useAuth();
  const parentId = user?.id ?? '';
  const schoolId = exam.school_id || user?.schoolId || '';

  const storageKey = `exam_progress_${exam.id}_${studentId}`;

  const perQuestionLimit = useMemo(() => {
    const val = exam.question_time_limit_seconds;
    return typeof val === 'number' && val > 0 ? val : null;
  }, [exam.question_time_limit_seconds]);
  const preventBacktracking = !!exam.prevent_backtracking || perQuestionLimit !== null;

  const [screen, setScreen] = useState<ExamScreen>('confirm');
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [timeLeft, setTimeLeft] = useState(exam.duration_minutes * 60);
  const [questionTimeLeft, setQuestionTimeLeft] = useState<number | null>(perQuestionLimit);
  const [showEndDialog, setShowEndDialog] = useState(false);
  const [submitResult, setSubmitResult] = useState<SubmitResult | null>(null);
  /**
   * يعود true أثناء محاولة استرجاع محاولة سابقة — يمنع بدء محاولة جديدة من الصفر.
   * يُهيّأ بشكل متزامن من localStorage حتى لا يستطيع الطالب تجاوز الاسترجاع بضغط سريع.
   */
  const [isRestoring, setIsRestoring] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) return false;
      const parsed = JSON.parse(saved);
      return !!(parsed?.startTime && parsed.answers);
    } catch {
      return false;
    }
  });
  const startTimeRef = useRef<number>(0);
  const questionStartedAtRef = useRef<number>(0);
  const currentQRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isSubmittingRef = useRef<boolean>(false);
  const answersRef = useRef<Record<string, string>>({});
  /** يعود true إذا كانت البيئة غير آمنة عند البدء (مكالمة/صوت تطبيق آخر قائم) */
  const [environmentBlocked, setEnvironmentBlocked] = useState(false);
  /** وقت البداية الحقيقي (ISO) — يُحفظ على السيرفر ليعرف الزمن المستهلك حتى لو مات الجهاز */
  const draftStartedAtRef = useRef<string>(new Date().toISOString());

  // ── Anti-Cheat State ────────────────────────────────────────────────────────
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [showCheatWarning, setShowCheatWarning] = useState(false);
  const [cheatWarningMsg, setCheatWarningMsg] = useState('');
  const [autoSubmitReason, setAutoSubmitReason] = useState<AutoSubmitReason>(null);
  const tabSwitchCountRef = useRef(0);
  const isCallActiveRef = useRef(false);
  const isExternalAudioActiveRef = useRef(false);
  const lastViolationAtRef = useRef(0);
  const pendingForceSubmitRef = useRef<AutoSubmitReason>(null);
  /** يمنع تكرار إضافة مدخل حماية السجل (زر الرجوع) أكثر من مرة لكل جلسة اختبار */
  const backGuardArmedRef = useRef(false);

  // ── الإيقاف المؤقت أثناء المكالمة (المكالمة ليست مخالفة) ────────────────────
  /** true أثناء إيقاف الاختبار مؤقتاً بسبب مكالمة هاتفية أو صوت تطبيق آخر */
  const [isPaused, setIsPaused] = useState(false);
  const isPausedRef = useRef(false);
  /** لحظة بدء الإيقاف الحالي (0 = غير متوقف) — تُستخدم لتجميد العدّاد */
  const pauseStartedAtRef = useRef(0);

  const { data: rawQuestions = [], isLoading: qLoading } = useExamQuestions(exam.id, { excludeAnswer: true });
  const submitAttempt = useSubmitExamAttempt();

  // Shuffle questions and options deterministically per student
  const questions = useMemo(() => {
    if (rawQuestions.length === 0) return rawQuestions;
    const seed = `${exam.id}-${studentId}`;
    return seededShuffle(rawQuestions, seed).map(q => {
      if (q.question_type === 'multiple_choice') {
        const parsedOpts = safeParseOptions(q.options);
        return { ...q, options: seededShuffle(parsedOpts, seed + q.id) };
      }
      return q;
    });
  }, [rawQuestions, exam.id, studentId]);

  const isExpired = exam.available_until ? new Date() > new Date(exam.available_until) : false;
  const isNotStarted = exam.available_from ? new Date() < new Date(exam.available_from) : false;

  const totalExamSeconds = useMemo(
    () => (perQuestionLimit !== null && questions.length > 0
      ? questions.length * perQuestionLimit
      : exam.duration_minutes * 60),
    [perQuestionLimit, questions.length, exam.duration_minutes]
  );

  // ── نسخة محلية (localStorage) — تصمد أمام إغلاق التاب وموت الجهاز ──────────
  const persistLocal = useCallback(
    (overrides?: Partial<{
      answers: Record<string, string>;
      currentQ: number;
      tabSwitchCount: number;
      forceSubmitReason: AutoSubmitReason;
      questionStartTime: number;
    }>) => {
      try {
        const existingRaw = localStorage.getItem(storageKey);
        const existing = existingRaw ? JSON.parse(existingRaw) : {};
        localStorage.setItem(storageKey, JSON.stringify({
          startTime: startTimeRef.current,
          startedAt: draftStartedAtRef.current,
          answers: overrides?.answers ?? answersRef.current,
          currentQ: overrides?.currentQ ?? currentQRef.current,
          tabSwitchCount: overrides?.tabSwitchCount ?? tabSwitchCountRef.current,
          questionStartTime: overrides?.questionStartTime ?? questionStartedAtRef.current,
          forceSubmitReason: overrides && 'forceSubmitReason' in overrides
            ? overrides.forceSubmitReason
            : (existing?.forceSubmitReason ?? null),
        }));
      } catch {
        // localStorage غير متاح — غير حرج
      }
    },
    [storageKey],
  );

  // ── حفظ تدريجي على السيرفر (كل 15 ثانية وعند كل مغادرة للشاشة) ─────────────
  const persistDraft = useCallback(() => {
    if (!parentId || !schoolId || !startTimeRef.current) return;
    void saveExamDraft({
      exam_id: exam.id,
      student_id: studentId,
      parent_id: parentId,
      school_id: schoolId,
      answers: answersRef.current,
      current_question_index: currentQRef.current,
      tab_switches_count: tabSwitchCountRef.current,
      started_at: draftStartedAtRef.current,
    });
  }, [exam.id, studentId, parentId, schoolId]);

  // ── استرجاع الاختبار الجاري (من السيرفر أولاً ثم من النسخة المحلية) ─────────
  useEffect(() => {
    if (startTimeRef.current !== 0) {
      setIsRestoring(false);
      return;
    }
    let cancelled = false;

    const applyRestore = (
      startMs: number,
      restoredAnswers: Record<string, string>,
      restoredQ: number,
      restoredTabSwitches: number,
      startedAtIso: string,
      restoredQuestionStartMs?: number,
    ) => {
      startTimeRef.current = startMs;
      draftStartedAtRef.current = startedAtIso;
      answersRef.current = restoredAnswers;
      setAnswers(restoredAnswers);
      currentQRef.current = restoredQ;
      setCurrentQ(restoredQ);
      const qStart = restoredQuestionStartMs && restoredQuestionStartMs > 0 ? restoredQuestionStartMs : Date.now();
      questionStartedAtRef.current = qStart;
      if (perQuestionLimit !== null) {
        const qElapsed = Math.floor((Date.now() - qStart) / 1000);
        setQuestionTimeLeft(Math.max(0, perQuestionLimit - qElapsed));
      } else {
        setQuestionTimeLeft(null);
      }
      tabSwitchCountRef.current = restoredTabSwitches;
      setTabSwitchCount(restoredTabSwitches);
      setTimeLeft(Math.max(0, totalExamSeconds - Math.floor((Date.now() - startMs) / 1000)));
      setScreen('taking');
    };

    const restore = async () => {
      // 1) النسخة المحلية — أحدث الإجابات دائماً (تُكتب لحظياً مع كل ضغطة)
      let localAnswers: Record<string, string> = {};
      let localStartMs = 0;
      let localStartedAt = '';
      let localQ = 0;
      let localTabSwitches = 0;
      let localQuestionStartMs = 0;
      let localForceReason: AutoSubmitReason = null;
      let localValid = false;
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed?.startTime && parsed.answers && typeof parsed.answers === 'object') {
            localStartMs = parsed.startTime;
            localStartedAt = parsed.startedAt || new Date(parsed.startTime).toISOString();
            localAnswers = parsed.answers;
            localQ = typeof parsed.currentQ === 'number' ? parsed.currentQ : 0;
            localTabSwitches = parsed.tabSwitchCount || 0;
            localQuestionStartMs = typeof parsed.questionStartTime === 'number' ? parsed.questionStartTime : 0;
            localForceReason = parsed.forceSubmitReason || null;
            localValid = !!localForceReason || (totalExamSeconds - Math.floor((Date.now() - localStartMs) / 1000)) > 5;
          }
          if (!localValid) localStorage.removeItem(storageKey);
        }
      } catch {
        // نسخة محلية تالفة — نتجاهلها ونكمل من السيرفر
      }

      // 2) مسودة السيرفر — المرجع الحقيقي لوقت البداية (يُحسم عند تغيير الجهاز)
      let draft = null as Awaited<ReturnType<typeof fetchExamDraft>>;
      try {
        draft = await fetchExamDraft(exam.id, studentId);
      } catch {
        draft = null;
      }
      if (cancelled || startTimeRef.current !== 0) return; // الطالب بدأ يدوياً بالفعل

      if (draft) {
        const draftStartMs = new Date(draft.started_at).getTime();
        if (!Number.isNaN(draftStartMs)) {
          // دمج الإجابات: المحلية تتقدّم لأنها الأحدث، والمسودة تغطي ما لم يُكتب محلياً
          const merged = { ...draft.answers, ...localAnswers };
          const hasMergedAnswers = Object.keys(merged).length > 0;
          if (localForceReason) {
            pendingForceSubmitRef.current = localForceReason;
          }
          applyRestore(
            draftStartMs,
            merged,
            hasMergedAnswers ? Math.max(draft.current_question_index, localQ) : localQ,
            Math.max(draft.tab_switches_count, localTabSwitches),
            draft.started_at,
            localQuestionStartMs,
          );
          persistLocal({ answers: merged, forceSubmitReason: localForceReason });
          if (!localForceReason) {
            toast.info('تم استرجاع إجاباتك ومتابعة الاختبار من حيث توقفت 🔄');
          }
          return;
        }
      }

      if (localValid) {
        if (localForceReason) {
          pendingForceSubmitRef.current = localForceReason;
        }
        applyRestore(localStartMs, localAnswers, localQ, localTabSwitches, localStartedAt, localQuestionStartMs);
        if (!localForceReason) {
          toast.info('تم استرجاع إجاباتك ومتابعة الاختبار 🔄');
        }
      }
    };

    void restore().finally(() => {
      if (!cancelled) setIsRestoring(false);
    });
    return () => { cancelled = true; };
  }, [storageKey, exam.id, studentId, totalExamSeconds, perQuestionLimit, persistLocal]);

  // ── بوابة البيئة: منع بدء الاختبار إن وُجدت مكالمة أو صوت من تطبيق آخر ──
  // تُفحَص على شاشة التأكيد، وتُعاد عند عودة التطبيق للمقدمة (لتفعيلها بعد إنهاء المكالمة).
  useEffect(() => {
    if (screen !== 'confirm' || !isNativeAndroid()) return;
    let cancelled = false;
    const runCheck = async () => {
      try {
        const env = await checkExamEnvironment();
        if (cancelled) return;
        setEnvironmentBlocked(env.callActive || env.externalAudioActive);
      } catch {
        if (!cancelled) setEnvironmentBlocked(false);
      }
    };
    void runCheck();
    const onVisible = () => {
      if (typeof document !== 'undefined' && !document.hidden) void runCheck();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [screen]);

  // Always keep answersRef in sync with latest answers and auto-save locally
  const updateAnswer = useCallback((questionId: string, value: string) => {
    const next = { ...answersRef.current, [questionId]: value };
    answersRef.current = next;
    persistLocal({ answers: next });
    setAnswers(next);
  }, [persistLocal]);

  const navigateToQ = useCallback((idx: number) => {
    if (preventBacktracking && idx < currentQRef.current) return;
    if (perQuestionLimit !== null && idx > currentQRef.current + 1) return;
    currentQRef.current = idx;
    setCurrentQ(idx);
    if (perQuestionLimit !== null) {
      const qStart = Date.now();
      questionStartedAtRef.current = qStart;
      setQuestionTimeLeft(perQuestionLimit);
      persistLocal({ currentQ: idx, questionStartTime: qStart });
    } else {
      persistLocal({ currentQ: idx });
    }
  }, [persistLocal, preventBacktracking, perQuestionLimit]);

  const handleSubmit = useCallback(async (auto = false, reason: AutoSubmitReason = auto ? 'time_up' : null) => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const startedMs = startTimeRef.current || Date.now();
    const spent = Math.round((Date.now() - startedMs) / 1000);
    // Always use the latest answers from answersRef to prevent stale closure data loss
    const currentAnswers = { ...answersRef.current };
    // نُسجّل سبب التسليم فقط عند الإنهاء الإجباري (خروج/تجاوز مخالفات) — لا يُسجَّل انتهاء الوقت
    const submitReason: 'intentional_exit' | 'max_violations' | null =
      reason === 'intentional_exit' || reason === 'max_violations' ? reason : null;

    try {
      const result = await submitAttempt.mutateAsync({
        examId: exam.id,
        studentId,
        answers: currentAnswers,
        timeSpentSeconds: spent,
        questions,
        tabSwitchesCount: tabSwitchCountRef.current,
        autoSubmitReason: submitReason,
      });
      // نُنظّف المسودة والنسخة المحلية بعد نجاح التسليم فقط
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // localStorage غير متاح — غير حرج
      }
      // ننتظر الحذف حتى لا تبقى مسودة قديمة تُعيد الطالب للاختبار بعد تسليمه
      await deleteExamDraft(exam.id, studentId);
      pendingForceSubmitRef.current = null;
      void stopExamGuard();
      setAutoSubmitReason(reason);
      setSubmitResult({
        score: result.score,
        totalScore: result.totalScore,
        questions: result.questions,
        answers: currentAnswers,
      });
      setScreen('result');
      if (auto) {
        if (reason === 'intentional_exit') {
          toast.error('تم إنهاء وتسليم الاختبار تلقائياً بسبب مغادرة التطبيق');
        } else if (reason === 'max_violations') {
          toast.error('تم إنهاء وتسليم الاختبار تلقائياً لتكرار مغادرة شاشة الاختبار');
        } else {
          toast.info('انتهى وقت الاختبار — تم إرسال وتصحيح جميع إجاباتك التي قمت بحلها تلقائياً');
        }
      }
    } catch (err: any) {
      toast.error('حدث خطأ أثناء إرسال الاختبار', { description: err.message });
      isSubmittingRef.current = false;
    }
    setShowEndDialog(false);
  }, [exam.id, studentId, submitAttempt, questions, storageKey]);

  const handleSubmitRef = useRef(handleSubmit);
  useEffect(() => {
    handleSubmitRef.current = handleSubmit;
  }, [handleSubmit]);

  /** تسليم إجباري فوري بسبب خروج متعمد أو تجاوز عدد المخالفات */
  const triggerForcedSubmit = useCallback((reason: Exclude<AutoSubmitReason, null>) => {
    if (isSubmittingRef.current) return;
    pendingForceSubmitRef.current = reason;
    persistLocal({ tabSwitchCount: tabSwitchCountRef.current, forceSubmitReason: reason });
    persistDraft();
    void handleSubmitRef.current(true, reason);
  }, [persistLocal, persistDraft]);

  /** تسجيل مخالفة نزاهة — وعند تجاوز الحد يُسلَّم الاختبار تلقائياً */
  const registerViolation = useCallback((message: string) => {
    const now = Date.now();
    if (now - lastViolationAtRef.current < VIOLATION_COOLDOWN_MS) return;
    lastViolationAtRef.current = now;

    tabSwitchCountRef.current += 1;
    const count = tabSwitchCountRef.current;
    setTabSwitchCount(count);

    if (count >= MAX_WEB_OR_FOCUS_VIOLATIONS) {
      triggerForcedSubmit('max_violations');
      return;
    }

    persistLocal({ tabSwitchCount: count });
    setCheatWarningMsg(message.replace('{count}', String(count)));
    setShowCheatWarning(true);
    persistDraft();
  }, [persistLocal, persistDraft, triggerForcedSubmit]);

  /** يقيس الوقت من الساعة الحقيقية — لا يعتمد على نُقرات setInterval المخنوقة في التاب المخفي */
  const resyncTime = useCallback(() => {
    if (!startTimeRef.current) return;
    const now = Date.now();
    // أثناء الإيقاف المؤقت يتجمّد العدّاد على لحظة بدء الإيقاف (لا يتقدّم الوقت)
    const effectiveNow = pauseStartedAtRef.current > 0 ? pauseStartedAtRef.current : now;
    const elapsed = Math.floor((effectiveNow - startTimeRef.current) / 1000);
    const remaining = Math.max(0, totalExamSeconds - elapsed);
    setTimeLeft(remaining);
    if (remaining <= 0) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      handleSubmitRef.current(true, 'time_up');
      return;
    }

    if (perQuestionLimit !== null && questions.length > 0 && questionStartedAtRef.current > 0) {
      const qElapsed = Math.floor((effectiveNow - questionStartedAtRef.current) / 1000);
      const qRemaining = Math.max(0, perQuestionLimit - qElapsed);
      if (qRemaining <= 0) {
        const steps = Math.max(1, Math.floor(qElapsed / perQuestionLimit));
        const nextIdx = currentQRef.current + steps;
        if (nextIdx >= questions.length) {
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          handleSubmitRef.current(true, 'time_up');
          return;
        }
        const newQStart = questionStartedAtRef.current + steps * perQuestionLimit * 1000;
        currentQRef.current = nextIdx;
        questionStartedAtRef.current = newQStart;
        setCurrentQ(nextIdx);
        const newQRemaining = Math.max(0, perQuestionLimit - Math.floor((effectiveNow - newQStart) / 1000));
        setQuestionTimeLeft(newQRemaining);
        persistLocal({ currentQ: nextIdx, questionStartTime: newQStart });
        toast.info('انتهى وقت السؤال — تم الانتقال للسؤال التالي تلقائياً');
      } else {
        setQuestionTimeLeft(qRemaining);
      }
    }
  }, [totalExamSeconds, perQuestionLimit, questions.length, persistLocal]);

  /**
   * يزامن حالة الإيقاف المؤقت مع وجود مكالمة (هاتف أو VoIP) أو صوت من تطبيق آخر.
   * السياسة: المكالمة ليست مخالفة — يُجمَّد العدّاد ويستأنف الطالب من نفس النقطة بعد انتهائها.
   */
  const syncPauseState = useCallback(() => {
    const shouldPause = isCallActiveRef.current || isExternalAudioActiveRef.current;
    if (shouldPause) {
      if (isPausedRef.current) return;
      isPausedRef.current = true;
      pauseStartedAtRef.current = Date.now();
      setIsPaused(true);
      return;
    }
    if (!isPausedRef.current) return;
    // استئناف: نُزيل مدّة الإيقاف من العدّاد بإزاحة زمن البداية للأمام
    const startedAt = pauseStartedAtRef.current;
    const delta = startedAt > 0 ? Date.now() - startedAt : 0;
    pauseStartedAtRef.current = 0;
    if (delta > 0) {
      startTimeRef.current += delta;
      if (questionStartedAtRef.current > 0) questionStartedAtRef.current += delta;
    }
    isPausedRef.current = false;
    setIsPaused(false);
    resyncTime();
    persistLocal({ questionStartTime: questionStartedAtRef.current });
  }, [persistLocal, resyncTime]);

  // Timer — الزمن الحقيقي الفعلي وليس عدد النُقرات
  useEffect(() => {
    if (screen !== 'taking') return;
    resyncTime();
    timerRef.current = setInterval(resyncTime, 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [screen, resyncTime]);

  // Keep Supabase session fresh during the exam so JWT never expires
  useEffect(() => {
    if (screen !== 'taking') return;
    const keepAliveTimer = setInterval(async () => {
      try {
        await supabase.auth.getSession();
      } catch {
        // session check failed — will retry on next interval
      }
    }, 3 * 60 * 1000); // Check/refresh every 3 minutes
    return () => clearInterval(keepAliveTimer);
  }, [screen]);

  // ── حفظ تدريجي دوري أثناء الحل ─────────────────────────────────────────────
  useEffect(() => {
    if (screen !== 'taking') return;
    persistDraft();
    const id = setInterval(persistDraft, DRAFT_AUTOSAVE_MS);
    return () => clearInterval(id);
  }, [screen, persistDraft]);

  // استكمال التسليم الإجباري فور تحميل الأسئلة إذا كان الطالب قد أُغلق تطبيقه بعد محاولة خروج متعمد
  useEffect(() => {
    if (screen !== 'taking' || !pendingForceSubmitRef.current || qLoading) return;
    const reason = pendingForceSubmitRef.current;
    pendingForceSubmitRef.current = null;
    void handleSubmitRef.current(true, reason);
  }, [screen, qLoading, questions.length]);

  // ── Anti-Cheat: الحماية على الأندرويد والويب (منع التبديل + استثناء المكالمات وفصل الجهاز) ──
  useEffect(() => {
    if (screen !== 'taking') return;

    const nativeAndroid = isNativeAndroid();
    const enteredAt = Date.now();
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    if (nativeAndroid) {
      void startExamGuard();
    }

    const removeNativeListeners = attachExamGuardListeners({
      onCallStateChanged: ({ active }) => {
        isCallActiveRef.current = active;
        // سياسة: المكالمة الهاتفية ليست مخالفة — إيقاف مؤقت ثم استئناف بعد انتهائها
        syncPauseState();
      },
      onExternalAudioDetected: ({ active }) => {
        // مكالمة/صوت تطبيق آخر (VoIP مثل واتساب/تيليجرام أو وسائط) — إيقاف مؤقت مثل المكالمة
        isExternalAudioActiveRef.current = active;
        syncPauseState();
      },
      onExitDetected: () => {
        // لا تسليم إن كانت هناك مكالمة أو إيقاف مؤقت جارٍ (الاستثناء الوحيد المسموح)
        if (isPausedRef.current || isCallActiveRef.current) return;
        lastViolationAtRef.current = Date.now();
        tabSwitchCountRef.current += 1;
        setTabSwitchCount(tabSwitchCountRef.current);
        triggerForcedSubmit('intentional_exit');
      },
      onWindowFocusLost: () => {
        if (isPausedRef.current || isCallActiveRef.current) return;
        registerViolation(
          '⚠️ تحذير أمني أخير ({count}): تم رصد فتح نافذة أخرى فوق الاختبار! التكرار سيؤدي لتسليم الاختبار تلقائياً.',
        );
      },
    });

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        // احفظ التقدّم دائماً فور اختفاء الشاشة تحسباً لفصل الجهاز فجأة أو مكالمة
        persistDraft();
        if (!nativeAndroid && Date.now() - enteredAt > 1500) {
          registerViolation(
            '⚠️ تحذير أمني أخير ({count}): مغادرة شاشة الاختبار مرة أخرى ستؤدي إلى تسليم الاختبار تلقائياً!',
          );
        }
      } else {
        if (pendingForceSubmitRef.current && !isSubmittingRef.current) {
          const reason = pendingForceSubmitRef.current;
          pendingForceSubmitRef.current = null;
          void handleSubmitRef.current(true, reason);
          return;
        }
        resyncTime();
      }
    };

    const handleWindowBlur = () => {
      if (nativeAndroid || Date.now() - enteredAt <= 1500) return;
      if (blurTimer) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        if (document.visibilityState === 'visible' && typeof document.hasFocus === 'function' && !document.hasFocus()) {
          registerViolation(
            '⚠️ تحذير أمني أخير ({count}): تم رصد انتقال التركيز إلى نافذة أخرى! التكرار سيؤدي لتسليم الاختبار تلقائياً.',
          );
        }
      }, 250);
    };

    const handleFullscreenChange = () => {
      if (nativeAndroid || Date.now() - enteredAt <= 1500) return;
      if (!document.fullscreenElement) {
        registerViolation(
          '⚠️ تحذير أمني أخير ({count}): تم الخروج من وضع ملء الشاشة! التكرار سيؤدي لتسليم الاختبار تلقائياً.',
        );
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      if (blurTimer) clearTimeout(blurTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      removeNativeListeners();
      if (nativeAndroid) {
        void stopExamGuard();
      }
    };
  }, [screen, persistDraft, persistLocal, resyncTime, triggerForcedSubmit, registerViolation, syncPauseState]);

  // ── حماية زر الرجوع: يمنع الطالب من الخروج من شاشة الاختبار والبدء من الصفر ──
  // الاستثناء الوحيد المسموح به هو المكالمة الهاتفية (إيقاف مؤقت ثم استئناف)، وليس الخروج.
  useEffect(() => {
    if (screen !== 'taking') {
      backGuardArmedRef.current = false;
      return;
    }

    // نضع مدخلاً وهمياً بنفس العنوان الحالي، فيعود إليه زر الرجوع دون مغادرة شاشة الاختبار
    const pushGuardEntry = () => {
      try {
        window.history.pushState(window.history.state, '', window.location.href);
      } catch {
        // history غير متاح — غير حرج
      }
    };

    if (!backGuardArmedRef.current) {
      pushGuardEntry();
      backGuardArmedRef.current = true;
    }

    const handlePopState = () => {
      pushGuardEntry();
      if (isSubmittingRef.current) return;
      registerViolation(
        '⚠️ تحذير أمني أخير ({count}): لا يمكنك الخروج من الاختبار بزر الرجوع! التكرار سيؤدي لتسليم الاختبار تلقائياً.',
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [screen, registerViolation]);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleStart = () => {
    if (isExpired || isNotStarted) return;
    // لا نسمح ببدء محاولة جديدة من الصفر قبل انتهاء التحقق من وجود محاولة محفوظة
    if (isRestoring) return;
    // امنع البدء إن كانت البيئة غير آمنة (مكالمة/صوت تطبيق آخر قائم)
    if (environmentBlocked) return;
    const now = Date.now();
    startTimeRef.current = now;
    questionStartedAtRef.current = now;
    draftStartedAtRef.current = new Date(now).toISOString();
    setTimeLeft(totalExamSeconds);
    setQuestionTimeLeft(perQuestionLimit);
    answersRef.current = {};
    setAnswers({});
    currentQRef.current = 0;
    setCurrentQ(0);
    isSubmittingRef.current = false;
    tabSwitchCountRef.current = 0;
    setTabSwitchCount(0);
    setAutoSubmitReason(null);
    pendingForceSubmitRef.current = null;
    isCallActiveRef.current = false;
    isExternalAudioActiveRef.current = false;
    lastViolationAtRef.current = 0;
    setShowCheatWarning(false);
    // إعادة ضبط حالة الإيقاف المؤقت عند بدء محاولة جديدة
    isPausedRef.current = false;
    pauseStartedAtRef.current = 0;
    setIsPaused(false);
    persistLocal({
      answers: {},
      currentQ: 0,
      tabSwitchCount: 0,
      questionStartTime: now,
      forceSubmitReason: null,
    });
    if (!isNativeAndroid()) {
      void startExamGuard();
    }
    setScreen('taking');
  };

  return {
    screen,
    setScreen,
    currentQ,
    answers,
    timeLeft,
    questionTimeLeft,
    perQuestionLimit,
    preventBacktracking,
    showEndDialog,
    setShowEndDialog,
    submitResult,
    tabSwitchCount,
    showCheatWarning,
    setShowCheatWarning,
    cheatWarningMsg,
    autoSubmitReason,
    isPaused,
    questions,
    qLoading,
    isExpired,
    isNotStarted,
    isRestoring,
    environmentBlocked,
    isSubmitting: submitAttempt.isPending,
    formatTime,
    updateAnswer,
    navigateToQ,
    handleStart,
    handleSubmit,
  };
}
