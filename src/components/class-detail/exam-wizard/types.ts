import { z } from 'zod';
import type { QuestionType } from '@/hooks/queries/useElectronicExams';

export const examSchema = z.object({
  title:            z.string().min(1, 'العنوان مطلوب').max(200, 'الحد الأقصى 200 حرف'),
  subject:          z.string().min(1, 'المادة مطلوبة').max(100, 'الحد الأقصى 100 حرف'),
  duration_minutes: z.coerce.number().min(1, 'المدة لا تقل عن دقيقة').max(180, 'المدة لا تزيد عن 180 دقيقة'),
  available_until:  z.string().optional(),
  language:         z.enum(['ar', 'en']).default('ar'),
  instructions:     z.string().max(1000, 'الحد الأقصى 1000 حرف').optional(),
  question_time_limit_seconds: z.preprocess(
    val => (val === '' || val === null || val === undefined ? null : Number(val)),
    z.number().min(10, 'الحد الأدنى 10 ثوانٍ').max(600, 'الحد الأقصى 600 ثانية').nullable(),
  ).optional().default(null),
  prevent_backtracking: z.boolean().default(false),
});

export type ExamFormData = z.infer<typeof examSchema>;

export interface LocalQuestion {
  id?: string; // DB UUID
  _key: string; // local unique id
  question_type: QuestionType;
  question_text: string;
  options: string[]; // MCQ options or fill_blank alternatives
  correct_answer: string;
}

export const MIN_MCQ_OPTIONS = 2;
export const MAX_MCQ_OPTIONS = 6;
export const OPTION_LETTERS_AR = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];
export const OPTION_LETTERS_EN = ['A', 'B', 'C', 'D', 'E', 'F'];

export function getOptionLetters(isEn: boolean): string[] {
  return isEn ? OPTION_LETTERS_EN : OPTION_LETTERS_AR;
}

export function getOptionLetter(index: number, isEn: boolean): string {
  const letters = getOptionLetters(isEn);
  return letters[index] || String(index + 1);
}

export function getCleanMcqOptions(options: string[]): string[] {
  return options.map(o => o.trim()).filter(Boolean);
}

export function makeKey() {
  return Math.random().toString(36).slice(2);
}

export function emptyQuestion(type: QuestionType = 'true_false'): LocalQuestion {
  return {
    _key: makeKey(),
    question_type: type,
    question_text: '',
    options: type === 'multiple_choice' ? ['', '', '', ''] : [],
    correct_answer: type === 'true_false' ? 'true' : '',
  };
}

export type WizardStep = 'info' | 'questions' | 'preview';
