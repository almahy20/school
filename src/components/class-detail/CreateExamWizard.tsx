import { useState, useEffect, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import {
  useCreateElectronicExam,
  useUpdateElectronicExam,
  useSaveExamQuestions,
  useExamQuestions,
  type ElectronicExam,
  type QuestionType,
} from '@/hooks/queries/useElectronicExams';

import {
  examSchema,
  emptyQuestion,
  makeKey,
  getCleanMcqOptions,
  getOptionLetters,
  MIN_MCQ_OPTIONS,
  OPTION_LETTERS_AR,
  OPTION_LETTERS_EN,
  type ExamFormData,
  type LocalQuestion,
  type WizardStep,
} from './exam-wizard/types';
import ExamSettingsStep from './exam-wizard/ExamSettingsStep';
import QuestionBuilderStep, { isOptionSelectedAsCorrect } from './exam-wizard/QuestionBuilderStep';
import ExamReviewStep from './exam-wizard/ExamReviewStep';

interface CreateExamWizardProps {
  classId: string;
  className: string;
  onBack: () => void;
  editExam?: ElectronicExam | null;
}

export default function CreateExamWizard({ classId, className, onBack, editExam }: CreateExamWizardProps) {
  // className is received in props to satisfy the interface contract
  void className;

  const [step, setStep] = useState<WizardStep>('info');
  const [examId, setExamId] = useState<string | null>(editExam?.id || null);
  const [questions, setQuestions] = useState<LocalQuestion[]>([emptyQuestion()]);
  const [isPublishing, setIsPublishing] = useState(false);

  const createExam    = useCreateElectronicExam();
  const updateExam    = useUpdateElectronicExam();
  const saveQuestions = useSaveExamQuestions();

  // Load existing questions once per editExam.id
  const hydratedExamIdRef = useRef<string | null>(null);
  const { data: existingQuestions = [] } = useExamQuestions(editExam?.id || null);

  useEffect(() => {
    const targetId = editExam?.id || null;
    if (targetId && existingQuestions.length > 0 && hydratedExamIdRef.current !== targetId) {
      hydratedExamIdRef.current = targetId;
      setQuestions(existingQuestions.map(q => {
        const parsedOpts = Array.isArray(q.options)
          ? q.options.map(o => typeof o === 'string' ? o.trim() : String(o || '')).filter(Boolean)
          : [];
        const rawOpts = q.question_type === 'multiple_choice'
          ? (parsedOpts.length > 0 ? parsedOpts : ['', '', '', ''])
          : parsedOpts;

        let resolvedCorrect = (q.correct_answer || '').trim();

        if (q.question_type === 'multiple_choice' && rawOpts.length > 0) {
          const oi = ['0', '1', '2', '3', '4', '5'].indexOf(resolvedCorrect);
          if (oi !== -1 && rawOpts[oi]) {
            resolvedCorrect = rawOpts[oi];
          } else {
            const letterIdx = OPTION_LETTERS_AR.indexOf(resolvedCorrect);
            if (letterIdx !== -1 && rawOpts[letterIdx]) {
              resolvedCorrect = rawOpts[letterIdx];
            } else {
              const enLetterIdx = OPTION_LETTERS_EN.map(l => l.toLowerCase()).indexOf(resolvedCorrect.toLowerCase());
              if (enLetterIdx !== -1 && rawOpts[enLetterIdx]) {
                resolvedCorrect = rawOpts[enLetterIdx];
              } else {
                const matched = rawOpts.find(o => o && o.toLowerCase() === resolvedCorrect.toLowerCase());
                if (matched) resolvedCorrect = matched;
              }
            }
          }
        }

        return {
          id:            q.id,
          _key:          makeKey(),
          question_type: q.question_type,
          question_text: q.question_text,
          options:       rawOpts,
          correct_answer: resolvedCorrect,
        };
      }));
    }
  }, [existingQuestions, editExam?.id]);

  const form = useForm<ExamFormData>({
    resolver: zodResolver(examSchema),
    defaultValues: {
      title:            editExam?.title || '',
      subject:          editExam?.subject || '',
      duration_minutes: editExam?.duration_minutes || 30,
      available_until:  editExam?.available_until ? new Date(editExam.available_until).toISOString().slice(0, 16) : '',
      language:         (editExam?.language as 'ar' | 'en') || 'ar',
      instructions:     editExam?.instructions || '',
      question_time_limit_seconds: editExam?.question_time_limit_seconds ?? null,
      prevent_backtracking:        editExam?.prevent_backtracking ?? false,
    },
  });

  const currentLanguage = form.watch('language');

  // ── Step 1: Save exam info ─────────────────────────────────────────────────
  const handleSaveInfo = form.handleSubmit(async (data) => {
    try {
      const qLimit = data.question_time_limit_seconds ?? null;
      const computedDuration = qLimit && qLimit > 0
        ? Math.max(1, Math.ceil(((questions.length || 1) * qLimit) / 60))
        : data.duration_minutes;
      const payload = {
        ...data,
        duration_minutes: computedDuration,
        available_until: data.available_until ? new Date(data.available_until).toISOString() : null,
        question_time_limit_seconds: qLimit,
        prevent_backtracking: qLimit ? true : !!data.prevent_backtracking,
      };

      if (examId) {
        await updateExam.mutateAsync({ id: examId, class_id: classId, ...payload });
      } else {
        const exam = await createExam.mutateAsync({ class_id: classId, ...payload });
        setExamId(exam.id);
      }
      setStep('questions');
    } catch (err: unknown) {
      // react-hook-form handleSubmit already surfaces errors via form state
      void err;
    }
  });

  // ── Step 2: Save questions ─────────────────────────────────────────────────
  const handleSaveQuestions = async (andPublish = false) => {
    if (!examId) {
      toast.error('تعذر العثور على معرف الاختبار. يرجى حفظ بيانات الاختبار أولاً.');
      return;
    }

    const normalizedQuestions = questions.map(q => ({ ...q }));

    // Validate questions
    for (let i = 0; i < normalizedQuestions.length; i++) {
      const q = normalizedQuestions[i];
      if (!q.question_text.trim()) {
        toast.error(`السؤال ${i + 1}: نص السؤال مطلوب`);
        return;
      }
      if (q.question_type === 'multiple_choice') {
        const filledOptions = getCleanMcqOptions(q.options);
        if (filledOptions.length < MIN_MCQ_OPTIONS) {
          toast.error(`السؤال ${i + 1}: يجب كتابة خيارين على الأقل`);
          return;
        }
        const letters = getOptionLetters(currentLanguage === 'en');
        const matchedOption = filledOptions.find((opt, oi) =>
          isOptionSelectedAsCorrect(q.correct_answer, opt, oi, letters)
        );
        if (!matchedOption) {
          toast.error(`السؤال ${i + 1}: يجب تحديد الإجابة الصحيحة من الخيارات المكتوبة`);
          return;
        }
        q.correct_answer = matchedOption;
      }
      if (q.question_type === 'fill_blank' && !q.correct_answer.trim()) {
        toast.error(`السؤال ${i + 1}: الإجابة الصحيحة مطلوبة`);
        return;
      }
    }

    try {
      const savedRows = await saveQuestions.mutateAsync({
        examId,
        questions: normalizedQuestions.map((q, i) => ({
          id:             q.id,
          question_type:  q.question_type,
          question_text:  q.question_text,
          options:        q.question_type === 'multiple_choice'
            ? getCleanMcqOptions(q.options)
            : q.question_type === 'fill_blank'
              ? q.options
              : null,
          correct_answer: q.correct_answer,
          order_index:    i,
        })),
      });

      if (Array.isArray(savedRows) && savedRows.length > 0) {
        const byOrder = new Map<number, any>();
        savedRows.forEach((row: any) => {
          if (typeof row?.order_index === 'number') {
            byOrder.set(row.order_index, row);
          }
        });
        setQuestions(normalizedQuestions.map((q, i) => ({
          ...q,
          id: byOrder.get(i)?.id || savedRows[i]?.id || q.id,
        })));
      } else {
        setQuestions(normalizedQuestions);
      }

      const qLimit = form.getValues('question_time_limit_seconds') ?? null;
      const computedDuration = qLimit && qLimit > 0 && normalizedQuestions.length > 0
        ? Math.max(1, Math.ceil((normalizedQuestions.length * qLimit) / 60))
        : undefined;

      if (andPublish) {
        setIsPublishing(true);
        await updateExam.mutateAsync({
          id: examId,
          class_id: classId,
          status: 'published',
          ...(computedDuration !== undefined ? { duration_minutes: computedDuration } : {}),
        });
        setIsPublishing(false);
        toast.success('تم حفظ التعديلات ونشر الاختبار بنجاح 🎉');
        onBack();
      } else {
        if (computedDuration !== undefined) {
          await updateExam.mutateAsync({
            id: examId,
            class_id: classId,
            duration_minutes: computedDuration,
          });
        }
        toast.success('تم حفظ الأسئلة وجاهزة للمعاينة 🎯');
        setStep('preview');
      }
    } catch (_) {
      setIsPublishing(false);
    }
  };

  const handlePublishFromPreview = async () => {
    if (!examId) return;
    setIsPublishing(true);
    try {
      await updateExam.mutateAsync({ id: examId, class_id: classId, status: 'published' });
      toast.success('تم نشر الاختبار بنجاح');
      onBack();
    } catch (err: unknown) {
      // toast error already shown by mutation onError
      void err;
    }
    setIsPublishing(false);
  };

  // ── Question helpers ───────────────────────────────────────────────────────
  const updateQuestion = (idx: number, patch: Partial<LocalQuestion>) => {
    setQuestions(prev => prev.map((q, i) => i === idx ? { ...q, ...patch } : q));
  };

  const addQuestion = () => {
    if (questions.length >= 50) return;
    setQuestions(prev => [...prev, emptyQuestion()]);
  };

  const removeQuestion = (idx: number) => {
    setQuestions(prev => prev.filter((_, i) => i !== idx));
  };

  const moveUp = (idx: number) => {
    if (idx === 0) return;
    setQuestions(prev => {
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  };

  const moveDown = (idx: number) => {
    if (idx === questions.length - 1) return;
    setQuestions(prev => {
      const next = [...prev];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      return next;
    });
  };

  const changeType = (idx: number, type: QuestionType) => {
    updateQuestion(idx, {
      question_type:  type,
      correct_answer: type === 'true_false' ? 'true' : '',
      options:        type === 'multiple_choice' ? ['', '', '', ''] : [],
    });
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-5" dir="rtl">
      {/* Breadcrumb */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="flex items-center gap-2 text-sm font-black text-slate-400 hover:text-slate-900 transition-colors"
        >
          <ArrowRight className="w-4 h-4" />
          الاختبارات
        </button>
        <span className="text-slate-200">/</span>
        <span className="text-sm font-black text-slate-900">
          {editExam ? 'تعديل الاختبار' : 'اختبار جديد'}
        </span>
      </div>

      {/* Steps indicator */}
      <div className="flex items-center gap-2">
        {(['info', 'questions', 'preview'] as WizardStep[]).map((s, i) => {
          const labels = ['بيانات الاختبار', 'الأسئلة', 'معاينة ونشر'];
          const isActive = step === s;
          const isDone = (
            (s === 'info' && (step === 'questions' || step === 'preview')) ||
            (s === 'questions' && step === 'preview')
          );
          return (
            <div key={s} className="flex items-center gap-2">
              {i > 0 && <div className="w-8 h-px bg-slate-200" />}
              <div className={cn(
                'flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-black transition-colors',
                isActive ? 'bg-violet-600 text-white' : isDone ? 'bg-violet-50 text-violet-600' : 'bg-slate-50 text-slate-400'
              )}>
                <span className={cn('w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-black',
                  isActive ? 'bg-white/20' : isDone ? 'bg-violet-100' : 'bg-slate-100'
                )}>
                  {isDone ? '✓' : i + 1}
                </span>
                {labels[i]}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Step 1: Info ── */}
      {step === 'info' && (
        <ExamSettingsStep
          form={form}
          onSubmit={handleSaveInfo}
          isSubmitting={createExam.isPending || updateExam.isPending}
        />
      )}

      {/* ── Step 2: Questions ── */}
      {step === 'questions' && (
        <QuestionBuilderStep
          questions={questions}
          examLanguage={currentLanguage}
          isSaving={saveQuestions.isPending}
          isPublishing={isPublishing}
          onUpdateQuestion={updateQuestion}
          onChangeType={changeType}
          onMoveUp={moveUp}
          onMoveDown={moveDown}
          onRemoveQuestion={removeQuestion}
          onAddQuestion={addQuestion}
          onBackToInfo={() => setStep('info')}
          onSaveQuestions={handleSaveQuestions}
        />
      )}

      {/* ── Step 3: Preview ── */}
      {step === 'preview' && (
        <ExamReviewStep
          questions={questions}
          examLanguage={currentLanguage}
          isPublishing={isPublishing}
          onBackToQuestions={() => setStep('questions')}
          onPublish={handlePublishFromPreview}
        />
      )}
    </div>
  );
}
