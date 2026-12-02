import React from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Send,
  Check,
  Lock,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ExamQuestion } from '@/hooks/queries/useElectronicExams';

interface ExamFooterActionsProps {
  currentQ: number;
  totalQuestions: number;
  questions: ExamQuestion[];
  answers: Record<string, string>;
  preventBacktracking?: boolean;
  hasPerQuestionTimer?: boolean;
  onNavigate: (idx: number) => void;
  onSubmitClick: () => void;
}

export function ExamFooterActions({
  currentQ,
  totalQuestions,
  questions,
  answers,
  preventBacktracking = false,
  hasPerQuestionTimer = false,
  onNavigate,
  onSubmitClick,
}: ExamFooterActionsProps) {
  const answeredCount = Object.keys(answers).filter(k => answers[k]?.trim() !== '').length;

  return (
    <div className="mt-8 space-y-6">
      <div className="flex items-center gap-3">
        {/* Previous Button (Right Side in RTL) — hidden/locked when backtracking is prevented */}
        {!preventBacktracking ? (
          <button
            type="button"
            onClick={() => onNavigate(Math.max(0, currentQ - 1))}
            disabled={currentQ === 0}
            className="flex-1 h-12 sm:h-14 min-h-[48px] rounded-2xl border-2 border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-black text-sm sm:text-base disabled:opacity-30 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            <ArrowRight className="w-5 h-5" />
            السابق
          </button>
        ) : (
          <div className="hidden sm:flex items-center gap-1.5 px-4 h-12 sm:h-14 rounded-2xl border border-slate-200 bg-slate-100/80 text-slate-400 text-xs font-black">
            <Lock className="w-3.5 h-3.5" />
            الانتقال للأمام فقط
          </div>
        )}

        {/* Next / Finish Button (Left Side in RTL) */}
        {currentQ < totalQuestions - 1 ? (
          <button
            type="button"
            onClick={() => onNavigate(Math.min(totalQuestions - 1, currentQ + 1))}
            className="flex-[2] h-12 sm:h-14 min-h-[48px] rounded-2xl bg-violet-600 hover:bg-violet-700 active:scale-[0.99] text-white font-black text-sm sm:text-base transition-all flex items-center justify-center gap-2 shadow-lg shadow-violet-200 cursor-pointer"
          >
            السؤال التالي
            <ArrowLeft className="w-5 h-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onSubmitClick}
            className="flex-[2] h-12 sm:h-14 min-h-[48px] rounded-2xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-black text-sm sm:text-base transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-200 cursor-pointer"
          >
            <Send className="w-5 h-5" />
            إنهاء وتسليم الاختبار
          </button>
        )}
      </div>

      {/* Quick Question Jump Dots Navigator */}
      <div className="bg-white border border-slate-100 rounded-3xl p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3 px-1">
          <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest">
            {preventBacktracking
              ? `تقدم الأسئلة (${totalQuestions} سؤال)`
              : `الانتقال السريع للأسئلة (${totalQuestions} سؤال)`}
          </p>
          {answeredCount === totalQuestions && totalQuestions > 0 && (
            <span className="text-emerald-600 font-black text-xs flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              أجبت على جميع الأسئلة
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2 justify-center">
          {questions.map((question, i) => {
            const isCurrent = i === currentQ;
            const isDone = answers[question.id] !== undefined && answers[question.id]?.trim() !== '';
            const isLockedJump = (preventBacktracking && i < currentQ) || (hasPerQuestionTimer && i > currentQ + 1);

            return (
              <button
                key={question.id}
                disabled={isLockedJump || isCurrent}
                onClick={() => onNavigate(i)}
                className={cn(
                  'w-10 h-10 sm:w-11 sm:h-11 rounded-2xl font-black text-xs sm:text-sm transition-all duration-200 flex items-center justify-center',
                  isLockedJump ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                  isCurrent
                    ? 'bg-violet-600 text-white shadow-md shadow-violet-200 ring-2 ring-violet-400 ring-offset-2 scale-105'
                    : isDone
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : 'bg-slate-100 text-slate-600'
                )}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
