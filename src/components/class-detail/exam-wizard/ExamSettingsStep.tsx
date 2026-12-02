import React from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { Loader2, ShieldCheck, Timer, Lock, Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { ExamFormData } from './types';

interface ExamSettingsStepProps {
  form: UseFormReturn<ExamFormData>;
  onSubmit: (e?: React.BaseSyntheticEvent) => Promise<void>;
  isSubmitting: boolean;
}

export function FormField({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{label}</label>
      {children}
      {error && <p className="text-xs text-rose-500 font-bold">{error}</p>}
    </div>
  );
}

export default function ExamSettingsStep({ form, onSubmit, isSubmitting }: ExamSettingsStepProps) {
  const currentLanguage = form.watch('language');
  const questionTimeLimit = form.watch('question_time_limit_seconds');
  const preventBacktracking = form.watch('prevent_backtracking');
  const hasPerQuestionTimer = questionTimeLimit !== null && questionTimeLimit !== undefined && Number(questionTimeLimit) > 0;

  return (
    <div className="bg-white border border-slate-100 rounded-[28px] p-6 space-y-5">
      <h3 className="font-black text-slate-900">بيانات الاختبار</h3>
      <form onSubmit={onSubmit} className="space-y-4">
        <FormField
          label="عنوان الاختبار *"
          error={form.formState.errors.title?.message}
        >
          <Input
            {...form.register('title')}
            placeholder="مثال: اختبار الفصل الأول - العلوم / English Quiz 1"
            className="h-11 rounded-2xl text-right"
            maxLength={200}
          />
        </FormField>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField
            label="المادة *"
            error={form.formState.errors.subject?.message}
          >
            <Input
              {...form.register('subject')}
              placeholder="مثال: العلوم، English، الرياضيات..."
              className="h-11 rounded-2xl text-right"
              maxLength={100}
            />
          </FormField>
          <FormField
            label="لغة الاختبار *"
          >
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => form.setValue('language', 'ar')}
                className={cn(
                  'flex-1 h-11 rounded-2xl text-xs font-black border-2 transition-all',
                  currentLanguage === 'ar'
                    ? 'bg-violet-50 border-violet-600 text-violet-900 shadow-sm'
                    : 'bg-slate-50 border-slate-200 text-slate-500 hover:border-slate-300'
                )}
              >
                🇸🇦 عربي (RTL)
              </button>
              <button
                type="button"
                onClick={() => form.setValue('language', 'en')}
                className={cn(
                  'flex-1 h-11 rounded-2xl text-xs font-black border-2 transition-all',
                  currentLanguage === 'en'
                    ? 'bg-violet-50 border-violet-600 text-violet-900 shadow-sm'
                    : 'bg-slate-50 border-slate-200 text-slate-500 hover:border-slate-300'
                )}
              >
                🇬🇧 English (LTR)
              </button>
            </div>
          </FormField>
        </div>
        {/* Mutually Exclusive Timing Mode */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3.5">
          <FormField label="نظام توقيت الاختبار (اختر نظاماً واحداً) *">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  form.setValue('question_time_limit_seconds', null, { shouldValidate: true });
                }}
                className={cn(
                  'flex items-center gap-2.5 p-3.5 rounded-2xl text-right border-2 transition-all',
                  !hasPerQuestionTimer
                    ? 'bg-white border-violet-600 text-violet-950 shadow-sm'
                    : 'bg-white/70 border-slate-200 text-slate-600 hover:border-slate-300'
                )}
              >
                <div className={cn(
                  'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                  !hasPerQuestionTimer ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-500'
                )}>
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-black">مدة إجمالية للاختبار</p>
                  <p className="text-[11px] font-bold text-slate-400">وقت واحد مفتوح لجميع الأسئلة</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!hasPerQuestionTimer) {
                    form.setValue('question_time_limit_seconds', 45, { shouldValidate: true });
                  }
                  form.setValue('prevent_backtracking', true);
                }}
                className={cn(
                  'flex items-center gap-2.5 p-3.5 rounded-2xl text-right border-2 transition-all',
                  hasPerQuestionTimer
                    ? 'bg-white border-violet-600 text-violet-950 shadow-sm'
                    : 'bg-white/70 border-slate-200 text-slate-600 hover:border-slate-300'
                )}
              >
                <div className={cn(
                  'w-9 h-9 rounded-xl flex items-center justify-center shrink-0',
                  hasPerQuestionTimer ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-500'
                )}>
                  <Timer className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-black">مؤقت لكل سؤال</p>
                  <p className="text-[11px] font-bold text-slate-400">ينتقل تلقائياً دون العودة للسابق</p>
                </div>
              </button>
            </div>
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            {!hasPerQuestionTimer ? (
              <FormField
                label="المدة الزمنية لحل الاختبار (بالدقائق) *"
                error={form.formState.errors.duration_minutes?.message}
              >
                <Input
                  {...form.register('duration_minutes')}
                  type="number"
                  min={1}
                  max={180}
                  placeholder="30"
                  className="h-11 rounded-2xl text-right bg-white"
                />
              </FormField>
            ) : (
              <div className="bg-white border border-violet-200/80 rounded-2xl p-3.5 space-y-2.5">
                <p className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Timer className="w-4 h-4 text-violet-600" />
                  مدة كل سؤال (بالثواني) *
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {[30, 45, 60, 90, 120].map((secs) => (
                    <button
                      key={secs}
                      type="button"
                      onClick={() => form.setValue('question_time_limit_seconds', secs, { shouldValidate: true })}
                      className={cn(
                        'px-3 py-1.5 rounded-xl text-xs font-black border transition-all',
                        Number(questionTimeLimit) === secs
                          ? 'bg-violet-600 border-violet-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-violet-300',
                      )}
                    >
                      {secs} ثانية
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5 mr-auto">
                    <Input
                      type="number"
                      min={10}
                      max={600}
                      value={questionTimeLimit ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') return;
                        form.setValue('question_time_limit_seconds', Number(raw), { shouldValidate: true });
                      }}
                      className="w-24 h-8 rounded-xl text-xs font-black text-center"
                      aria-label="مدة السؤال بالثواني"
                    />
                    <span className="text-[11px] font-bold text-slate-500">ثانية</span>
                  </div>
                </div>
                <p className="text-[11px] font-bold text-violet-700 bg-violet-50 rounded-xl px-3 py-1.5">
                  يُحسب إجمالي وقت الاختبار تلقائياً من عدد الأسئلة × مدة السؤال
                </p>
                {form.formState.errors.question_time_limit_seconds?.message && (
                  <p className="text-xs text-rose-500 font-bold">
                    {form.formState.errors.question_time_limit_seconds.message}
                  </p>
                )}
              </div>
            )}

            <FormField
              label="موعد إغلاق وانتهاء الاختبار (اختياري / Deadline)"
              error={form.formState.errors.available_until?.message}
            >
              <Input
                {...form.register('available_until')}
                type="datetime-local"
                className="h-11 rounded-2xl text-right bg-white"
              />
            </FormField>
          </div>
        </div>
        <FormField
          label="تعليمات الاختبار (اختياري)"
          error={form.formState.errors.instructions?.message}
        >
          <textarea
            {...form.register('instructions')}
            placeholder="اكتب تعليمات للطلاب هنا..."
            rows={3}
            maxLength={1000}
            className="w-full rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white px-4 py-3 text-sm font-medium text-right resize-none outline-none focus:border-violet-400 transition-colors"
          />
        </FormField>

        {/* Anti-Book-Cheating Settings */}
        <div className="bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2 text-slate-800">
            <ShieldCheck className="w-4 h-4 text-violet-600 shrink-0" />
            <h4 className="text-xs font-black">إعدادات مكافحة الغش</h4>
          </div>

          {/* Prevent backtracking */}
          <div className="flex items-center justify-between gap-3 bg-white border border-slate-100 rounded-2xl p-3.5">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-violet-600 shrink-0" />
              <div>
                <p className="text-xs font-black text-slate-800">منع الرجوع للأسئلة السابقة</p>
                <p className="text-[11px] font-bold text-slate-400">
                  {hasPerQuestionTimer
                    ? 'مفعّل تلقائياً مع نظام مؤقت كل سؤال لمنع العودة للأسئلة المنتهية'
                    : 'يعرض سؤالاً واحداً في المرة ولا يسمح بالرجوع بعد الانتقال'}
                </p>
              </div>
            </div>
            <Switch
              checked={hasPerQuestionTimer || !!preventBacktracking}
              disabled={hasPerQuestionTimer}
              onCheckedChange={(checked) => form.setValue('prevent_backtracking', checked)}
            />
          </div>
        </div>
        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            disabled={isSubmitting}
            className="w-full sm:w-auto h-12 min-h-[48px] px-8 rounded-2xl bg-violet-600 hover:bg-violet-700 text-white font-black gap-2"
          >
            {isSubmitting
              ? <><Loader2 className="w-4 h-4 animate-spin" /> جاري الحفظ...</>
              : 'حفظ والمتابعة →'
            }
          </Button>
        </div>
      </form>
    </div>
  );
}
