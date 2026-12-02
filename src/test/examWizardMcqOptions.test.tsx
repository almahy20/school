import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CreateExamWizard from '@/components/class-detail/CreateExamWizard';
import QuestionBuilderStep from '@/components/class-detail/exam-wizard/QuestionBuilderStep';
import ExamReviewStep from '@/components/class-detail/exam-wizard/ExamReviewStep';
import type { LocalQuestion } from '@/components/class-detail/exam-wizard/types';
import { toast } from 'sonner';

const mockCreateExam = vi.fn();
const mockUpdateExam = vi.fn();
const mockSaveQuestions = vi.fn();

vi.mock('sonner', () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock('@/hooks/queries/useElectronicExams', () => ({
  useCreateElectronicExam: () => ({ mutateAsync: mockCreateExam, isPending: false }),
  useUpdateElectronicExam: () => ({ mutateAsync: mockUpdateExam, isPending: false }),
  useSaveExamQuestions: () => ({ mutateAsync: mockSaveQuestions, isPending: false }),
  useExamQuestions: () => ({ data: [] }),
  isEnglishText: (text?: string | null) => !!text && /^[a-zA-Z]/.test(text.trim()),
}));

describe('Exam Wizard Multiple Choice Flexible Options', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateExam.mockResolvedValue({ id: 'exam-1' });
    mockUpdateExam.mockResolvedValue({ id: 'exam-1' });
    mockSaveQuestions.mockResolvedValue([]);
  });

  it('allows saving and publishing an MCQ question with only 2 filled options', async () => {
    render(
      <CreateExamWizard
        classId="class-1"
        className="الصف الأول"
        onBack={vi.fn()}
        editExam={{
          id: 'exam-1',
          school_id: 'school-1',
          class_id: 'class-1',
          teacher_id: 'teacher-1',
          title: 'اختبار تجريبي',
          subject: 'رياضيات',
          duration_minutes: 30,
          instructions: null,
          status: 'draft',
          language: 'ar',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }}
      />
    );

    // Move to step 2 (questions)
    fireEvent.click(screen.getByRole('button', { name: /حفظ والمتابعة/i }));

    await waitFor(() => {
      expect(screen.getByText('اختيار متعدد')).toBeInTheDocument();
    });

    // Switch question type to multiple_choice
    fireEvent.click(screen.getByText('اختيار متعدد'));

    // Fill question text
    fireEvent.change(screen.getByPlaceholderText('اكتب نص السؤال هنا...'), {
      target: { value: 'ما ناتج 1 + 1؟' },
    });

    // Fill only 2 options (leave options ج and د empty)
    fireEvent.change(screen.getByPlaceholderText('الخيار أ *'), { target: { value: '2' } });
    fireEvent.change(screen.getByPlaceholderText('الخيار ب *'), { target: { value: '3' } });

    // Mark option أ as correct
    fireEvent.click(screen.getByRole('button', { name: 'أ' }));

    // Save & publish
    fireEvent.click(screen.getByRole('button', { name: /نشر الاختبار/i }));

    await waitFor(() => {
      expect(mockSaveQuestions).toHaveBeenCalledTimes(1);
    });

    expect(mockSaveQuestions).toHaveBeenCalledWith({
      examId: 'exam-1',
      questions: [
        expect.objectContaining({
          question_type: 'multiple_choice',
          question_text: 'ما ناتج 1 + 1؟',
          options: ['2', '3'],
          correct_answer: '2',
        }),
      ],
    });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('allows saving an MCQ question with 3 filled options and strips the empty 4th option', async () => {
    render(
      <CreateExamWizard
        classId="class-1"
        className="الصف الأول"
        onBack={vi.fn()}
        editExam={{
          id: 'exam-1',
          school_id: 'school-1',
          class_id: 'class-1',
          teacher_id: 'teacher-1',
          title: 'اختبار',
          subject: 'علوم',
          duration_minutes: 20,
          instructions: null,
          status: 'draft',
          language: 'ar',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /حفظ والمتابعة/i }));
    await waitFor(() => expect(screen.getByText('اختيار متعدد')).toBeInTheDocument());

    fireEvent.click(screen.getByText('اختيار متعدد'));
    fireEvent.change(screen.getByPlaceholderText('اكتب نص السؤال هنا...'), {
      target: { value: 'ما لون السماء؟' },
    });

    fireEvent.change(screen.getByPlaceholderText('الخيار أ *'), { target: { value: 'أخضر' } });
    fireEvent.change(screen.getByPlaceholderText('الخيار ب *'), { target: { value: 'أزرق' } });
    fireEvent.change(screen.getByPlaceholderText('الخيار ج (اختياري)'), { target: { value: 'أحمر' } });

    fireEvent.click(screen.getByRole('button', { name: 'ب' }));
    fireEvent.click(screen.getByRole('button', { name: /معاينة الاختبار/i }));

    await waitFor(() => {
      expect(mockSaveQuestions).toHaveBeenCalledWith({
        examId: 'exam-1',
        questions: [
          expect.objectContaining({
            options: ['أخضر', 'أزرق', 'أحمر'],
            correct_answer: 'أزرق',
          }),
        ],
      });
    });

    // Preview should only show the 3 filled options, not an empty 4th placeholder
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });

  it('rejects saving an MCQ question with fewer than 2 filled options', async () => {
    render(
      <CreateExamWizard
        classId="class-1"
        className="الصف الأول"
        onBack={vi.fn()}
        editExam={{
          id: 'exam-1',
          school_id: 'school-1',
          class_id: 'class-1',
          teacher_id: 'teacher-1',
          title: 'اختبار',
          subject: 'عربي',
          duration_minutes: 15,
          instructions: null,
          status: 'draft',
          language: 'ar',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /حفظ والمتابعة/i }));
    await waitFor(() => expect(screen.getByText('اختيار متعدد')).toBeInTheDocument());

    fireEvent.click(screen.getByText('اختيار متعدد'));
    fireEvent.change(screen.getByPlaceholderText('اكتب نص السؤال هنا...'), {
      target: { value: 'سؤال بخيار واحد فقط' },
    });
    fireEvent.change(screen.getByPlaceholderText('الخيار أ *'), { target: { value: 'خيار وحيد' } });
    fireEvent.click(screen.getByRole('button', { name: 'أ' }));

    fireEvent.click(screen.getByRole('button', { name: /نشر الاختبار/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('السؤال 1: يجب كتابة خيارين على الأقل');
    });
    expect(mockSaveQuestions).not.toHaveBeenCalled();
  });

  it('supports adding and removing options in QuestionBuilderStep down to 2 options', () => {
    const onUpdateQuestion = vi.fn();
    const q: LocalQuestion = {
      _key: 'q1',
      question_type: 'multiple_choice',
      question_text: 'سؤال',
      options: ['الأول', 'الثاني', 'الثالث'],
      correct_answer: 'الثالث',
    };

    render(
      <QuestionBuilderStep
        questions={[q]}
        examLanguage="ar"
        isSaving={false}
        isPublishing={false}
        onUpdateQuestion={onUpdateQuestion}
        onChangeType={vi.fn()}
        onMoveUp={vi.fn()}
        onMoveDown={vi.fn()}
        onRemoveQuestion={vi.fn()}
        onAddQuestion={vi.fn()}
        onBackToInfo={vi.fn()}
        onSaveQuestions={vi.fn()}
      />
    );

    // Click remove on the 3rd option (which is marked correct)
    const removeButtons = screen.getAllByTitle('حذف الخيار');
    expect(removeButtons).toHaveLength(3);
    fireEvent.click(removeButtons[2]);

    expect(onUpdateQuestion).toHaveBeenCalledWith(0, {
      options: ['الأول', 'الثاني'],
      correct_answer: '',
    });

    // Click add option
    fireEvent.click(screen.getByRole('button', { name: /إضافة خيار/i }));
    expect(onUpdateQuestion).toHaveBeenCalledWith(0, {
      options: ['الأول', 'الثاني', 'الثالث', ''],
    });
  });

  it('renders only filled options in ExamReviewStep', () => {
    const q: LocalQuestion = {
      _key: 'q1',
      question_type: 'multiple_choice',
      question_text: 'عاصمة مصر؟',
      options: ['القاهرة', 'الإسكندرية', '', ''],
      correct_answer: 'القاهرة',
    };

    render(
      <ExamReviewStep
        questions={[q]}
        examLanguage="ar"
        isPublishing={false}
        onBackToQuestions={vi.fn()}
        onPublish={vi.fn()}
      />
    );

    expect(screen.getByText('القاهرة')).toBeInTheDocument();
    expect(screen.getByText('الإسكندرية')).toBeInTheDocument();
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });

  it('saves per-question timer and prevent_backtracking settings mutually exclusively in ExamSettingsStep', async () => {
    render(
      <CreateExamWizard
        classId="class-1"
        className="الصف الأول"
        onBack={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText(/اختبار الفصل الأول/i), {
      target: { value: 'اختبار سريع' },
    });
    fireEvent.change(screen.getByPlaceholderText(/العلوم، English/i), {
      target: { value: 'فيزياء' },
    });

    // Overall duration input is visible initially; switching to per-question mode hides it
    expect(screen.getByText(/المدة الزمنية لحل الاختبار/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /مؤقت لكل سؤال/i }));

    expect(screen.queryByText(/المدة الزمنية لحل الاختبار/i)).not.toBeInTheDocument();

    // Pick 30 seconds preset
    fireEvent.click(screen.getByRole('button', { name: '30 ثانية' }));

    fireEvent.click(screen.getByRole('button', { name: /حفظ والمتابعة/i }));

    await waitFor(() => {
      expect(mockCreateExam).toHaveBeenCalledTimes(1);
    });

    expect(mockCreateExam).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'اختبار سريع',
        subject: 'فيزياء',
        duration_minutes: 1,
        question_time_limit_seconds: 30,
        prevent_backtracking: true,
      }),
    );

    // Returning to Step 1 and switching back to overall duration restores manual duration & clears per-question timer
    fireEvent.click(screen.getByRole('button', { name: /← السابق/i }));
    fireEvent.click(screen.getByRole('button', { name: /مدة إجمالية للاختبار/i }));
    expect(screen.getByText(/المدة الزمنية لحل الاختبار/i)).toBeInTheDocument();
  });

  it('previews exam cleanly, syncs saved question IDs, and publishes from preview', async () => {
    const onBack = vi.fn();
    mockSaveQuestions.mockResolvedValue([
      {
        id: 'db-q-1',
        order_index: 0,
      },
    ]);

    render(
      <CreateExamWizard
        classId="class-1"
        className="الصف الأول"
        onBack={onBack}
        editExam={{
          id: 'exam-1',
          school_id: 'school-1',
          class_id: 'class-1',
          teacher_id: 'teacher-1',
          title: 'اختبار معاينة',
          subject: 'عربي',
          duration_minutes: 20,
          instructions: null,
          status: 'draft',
          language: 'ar',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /حفظ والمتابعة/i }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText('اكتب نص السؤال هنا...')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText('اكتب نص السؤال هنا...'), {
      target: { value: 'الأرض كوكب' },
    });

    const previewBtn = screen.getByRole('button', { name: /معاينة الاختبار/i });
    const step2PublishBtn = screen.getByRole('button', { name: /نشر الاختبار/i });
    expect(previewBtn.className).toContain('w-full');
    expect(previewBtn.className).toContain('sm:flex-1');
    expect(previewBtn.className).toContain('min-h-[48px]');
    expect(step2PublishBtn.className).toContain('w-full');
    expect(step2PublishBtn.className).toContain('sm:flex-1');
    expect(step2PublishBtn.className).toContain('min-h-[48px]');

    // Click preview button
    fireEvent.click(previewBtn);

    await waitFor(() => {
      expect(screen.getByText(/معاينة الاختبار \(كما سيراه الطالب\)/i)).toBeInTheDocument();
    });

    const previewCloseBtn = screen.getByRole('button', { name: /إغلاق المعاينة \/ تعديل/i });
    const previewPublishBtn = screen.getByRole('button', { name: /نشر الاختبار/i });
    expect(previewCloseBtn.className).toContain('min-h-[48px]');
    expect(previewPublishBtn.className).toContain('min-h-[48px]');

    // Publish from preview step
    fireEvent.click(previewPublishBtn);

    await waitFor(() => {
      expect(mockUpdateExam).toHaveBeenCalledWith({
        id: 'exam-1',
        class_id: 'class-1',
        status: 'published',
      });
      expect(onBack).toHaveBeenCalledTimes(1);
    });
  });
});
