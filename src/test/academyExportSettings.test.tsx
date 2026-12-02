import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import AcademyExportSettings from '@/components/admin/AcademyExportSettings';

// ─── spies ────────────────────────────────────────────────────────────────
const zipFileSpy = vi.fn();
const zipGenerateAsyncSpy = vi.fn().mockResolvedValue(new Blob(['zip-content'], { type: 'application/zip' }));
const mockJsPdfCtor = vi.fn();
const mockToCanvas = vi.fn();
const toastSuccessSpy = vi.fn();
const toastErrorSpy = vi.fn();

let mockUser: any = {
  id: 'u-admin',
  fullName: 'مدير المدرسة',
  role: 'admin',
  schoolId: 'school-1',
  isSuperAdmin: false,
};

// ─── module mocks ──────────────────────────────────────────────────────────
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessSpy(...args),
    error: (...args: unknown[]) => toastErrorSpy(...args),
  },
}));

vi.mock('jszip', () => {
  class MockJSZip {
    file = zipFileSpy;
    generateAsync = zipGenerateAsyncSpy;
  }
  return { default: MockJSZip };
});

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(function MockJsPDF(this: any, options: any) {
    mockJsPdfCtor(options);
    const landscape = options?.orientation === 'landscape';
    this.internal = {
      pageSize: {
        getWidth: () => (landscape ? 297 : 210),
        getHeight: () => (landscape ? 210 : 297),
      },
    };
    this.addImage = vi.fn();
    this.addPage = vi.fn();
    this.output = vi.fn(() => new Blob(['pdf-content'], { type: 'application/pdf' }));
  }),
}));

vi.mock('html-to-image', () => ({
  toCanvas: (...args: unknown[]) => mockToCanvas(...args),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: mockUser, session: { access_token: 't' } }),
}));

vi.mock('@/hooks/queries/useClasses', () => ({
  useAllClasses: () => ({
    data: [
      { id: 'class-1', name: 'الأول أ', grade_level: 'الأول', school_id: 'school-1' },
      { id: 'class-2', name: 'الثاني ب', grade_level: 'الثاني', school_id: 'school-1' },
    ],
  }),
}));

// ─── بيانات Supabase وهمية (chainable thenable) ───────────────────────────
const mockClasses = [
  { id: 'class-1', name: 'الأول أ', grade_level: 'الأول', school_id: 'school-1', teacher_id: 't1' },
  { id: 'class-2', name: 'الثاني ب', grade_level: 'الثاني', school_id: 'school-1', teacher_id: 't2' },
];
const mockStudents = [
  { id: 'st-1', name: 'أحمد علي', class_id: 'class-1', parent_phone: '01000000000', classes: { name: 'الأول أ' } },
  { id: 'st-2', name: 'سارة محمود', class_id: 'class-1', parent_phone: null, classes: { name: 'الأول أ' } },
  { id: 'st-3', name: 'يوسف حسن', class_id: 'class-2', parent_phone: null, classes: { name: 'الثاني ب' } },
];
const mockGrades = [
  { student_id: 'st-1', score: '45', subject: 'رياضيات', term: 'مايو', date: '2026-05-15' },
  { student_id: 'st-2', score: '38', subject: 'رياضيات', term: 'مايو', date: '2026-05-15' },
  { student_id: 'st-3', score: '42', subject: 'علوم', term: 'مايو', date: '2026-05-16' },
];
const mockAttendance = [
  { student_id: 'st-1', status: 'present', date: '2026-05-15' },
  { student_id: 'st-1', status: 'present', date: '2026-05-16' },
  { student_id: 'st-2', status: 'absent', date: '2026-05-15' },
  { student_id: 'st-2', status: 'present', date: '2026-05-16' },
  { student_id: 'st-3', status: 'present', date: '2026-05-16' },
  { student_id: 'st-3', status: 'late', date: '2026-05-17' },
];
const mockParentLinks = [
  { student_id: 'st-1', parent_id: 'p-1' },
  { student_id: 'st-2', parent_id: 'p-2' },
  { student_id: 'st-3', parent_id: 'p-1' },
];
const mockProfiles = [
  { id: 'p-1', full_name: 'محمد علي', phone: '01234567890' },
  { id: 'p-2', full_name: 'فاطمة محمود', phone: '01111111111' },
];

let supabaseFail = false;
let parentLinksFail = false;
const slowAttendance = { current: false };

type Op = { method: string; args: unknown[] };

function makeChain(resolver: (ops: Op[]) => unknown) {
  const ops: Op[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'is', 'not', 'limit']) {
    chain[method] = (...args: unknown[]) => {
      ops.push({ method, args });
      return chain;
    };
  }
  chain.then = (onFulfilled: any, onRejected: any) =>
    Promise.resolve()
      .then(() => resolver(ops))
      .then(onFulfilled, onRejected);
  return chain;
}

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      switch (table) {
        case 'classes':
          return makeChain(() =>
            supabaseFail
              ? { data: null, error: { message: 'فشل الاتصال بالخادم' } }
              : { data: mockClasses, error: null },
          );
        case 'students':
          return makeChain(() => ({ data: mockStudents, error: null }));
        case 'grades':
          return makeChain(() => ({ data: mockGrades, error: null }));
        case 'attendance':
          return makeChain(async () => {
            if (slowAttendance.current) await new Promise((r) => setTimeout(r, 60));
            return { data: mockAttendance, error: null };
          });
        case 'student_parents':
          return makeChain(() =>
            parentLinksFail
              ? { data: null, error: { message: 'فشل تحميل روابط أولياء الأمور' } }
              : { data: mockParentLinks, error: null },
          );
        case 'profiles':
          return makeChain((ops) => {
            const usedIn = ops.some((op) => op.method === 'in');
            if (usedIn) return { data: mockProfiles, error: null, count: mockProfiles.length };
            return { data: null, error: null, count: 3 };
          });
        default:
          return makeChain(() => ({ data: [], error: null }));
      }
    },
  },
}));

// ─── تهيئة بيئة التحميل ────────────────────────────────────────────────────
let capturedDownload = '';
const createObjectURLSpy = vi.fn(() => 'blob:mock-url');
const revokeObjectURLSpy = vi.fn();

beforeAll(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURLSpy });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURLSpy });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    capturedDownload = this.download;
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  supabaseFail = false;
  parentLinksFail = false;
  slowAttendance.current = false;
  capturedDownload = '';
  mockUser = {
    id: 'u-admin',
    fullName: 'مدير المدرسة',
    role: 'admin',
    schoolId: 'school-1',
    isSuperAdmin: false,
  };
  mockToCanvas.mockResolvedValue({
    width: 2280,
    height: 1100,
    toDataURL: () => 'data:image/png;base64,fake',
  });
});

function renderCard() {
  return render(<AcademyExportSettings />);
}

function selectPeriod(period: 'monthly' | 'yearly', month?: string, year = '2026') {
  if (period === 'monthly') {
    fireEvent.click(screen.getByRole('button', { name: /شهري/ }));
    fireEvent.change(screen.getByLabelText('الشهر'), { target: { value: month } });
  } else {
    fireEvent.click(screen.getByRole('button', { name: /سنوي/ }));
  }
  fireEvent.change(screen.getByLabelText('السنة'), { target: { value: year } });
}

describe('AcademyExportSettings (تصدير بيانات الأكاديمية)', () => {
  it('يعرض البطاقة للمدير فقط', () => {
    const { container } = renderCard();
    expect(screen.getByText('تصدير بيانات الأكاديمية')).toBeInTheDocument();
    expect(container).not.toBeEmptyDOMElement();

    mockUser = { ...mockUser, role: 'teacher' };
    const { container: teacherContainer, unmount } = render(<AcademyExportSettings />);
    expect(teacherContainer).toBeEmptyDOMElement();
    unmount();

    mockUser = { ...mockUser, role: 'parent' };
    const { container: parentContainer } = render(<AcademyExportSettings />);
    expect(parentContainer).toBeEmptyDOMElement();
  });

  it('زر التصدير معطّل قبل اختيار الفترة ويفعّل بعدها', () => {
    renderCard();

    const exportBtn = screen.getByRole('button', { name: /تصدير/ });
    expect(exportBtn).toBeDisabled();

    selectPeriod('monthly', '5', '2026');
    expect(exportBtn).not.toBeDisabled();
  });

  it('يُظهر نص التحميل ويستدعي generateAsync مرة وينزّل academy-export-2026-05.zip للشهري و academy-export-2026.zip للسنوي', async () => {
    slowAttendance.current = true;
    renderCard();

    selectPeriod('monthly', '5', '2026');
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));

    expect(await screen.findByText('جارٍ تجهيز الأرشيف...', {}, { timeout: 5000 })).toBeInTheDocument();

    await waitFor(() => {
      expect(capturedDownload).toBe('academy-export-2026-05.zip');
    }, { timeout: 5000 });
    expect(zipGenerateAsyncSpy).toHaveBeenCalledTimes(1);
    expect(zipFileSpy).toHaveBeenCalledWith('grades/الأول أ.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('grades/الثاني ب.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('statistics.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('rosters/الأول أ.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('rosters/الثاني ب.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('attendance/الأول أ.pdf', expect.any(Blob));
    expect(zipFileSpy).toHaveBeenCalledWith('attendance/الثاني ب.pdf', expect.any(Blob));
    expect(zipFileSpy).not.toHaveBeenCalledWith('students-roster.pdf', expect.any(Blob));
    expect(mockToCanvas.mock.calls.length).toBeGreaterThanOrEqual(7);
    expect(toastSuccessSpy).toHaveBeenCalledTimes(1);
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);

    // ── تصدير سنوي ──
    selectPeriod('yearly', undefined, '2026');
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));

    await waitFor(() => {
      expect(capturedDownload).toBe('academy-export-2026.zip');
    }, { timeout: 8000 });
    expect(zipGenerateAsyncSpy).toHaveBeenCalledTimes(2);
  }, 30000);

  it('خيار «كشوف الحضور والغياب» يضم/يستبعد ملفات attendance/ في الأرشيف', async () => {
    renderCard();

    // إيقاف كشف الغياب قبل التصدير
    fireEvent.click(screen.getByLabelText(/كشوف الحضور والغياب/));

    selectPeriod('monthly', '5', '2026');
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));

    await waitFor(() => {
      expect(capturedDownload).toBe('academy-export-2026-05.zip');
    }, { timeout: 8000 });

    const files = zipFileSpy.mock.calls.map((c) => c[0] as string);
    expect(files.some((f) => f.startsWith('attendance/'))).toBe(false);
    expect(files).toContain('rosters/الأول أ.pdf');
    expect(files).toContain('rosters/الثاني ب.pdf');
  }, 15000);

  it('يعرض toast خطأ عند فشل الاستعلام من Supabase', async () => {
    supabaseFail = true;
    renderCard();

    selectPeriod('monthly', '5', '2026');
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });
    expect(zipGenerateAsyncSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /تصدير/ })).not.toBeDisabled();
  });

  it('يعرض toast خطأ عند فشل روابط أولياء الأمور (لا تصدير صامت ببيانات ناقصة)', async () => {
    parentLinksFail = true;
    renderCard();

    selectPeriod('monthly', '5', '2026');
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledTimes(1);
    }, { timeout: 5000 });
    expect(zipGenerateAsyncSpy).not.toHaveBeenCalled();
  });

  it('يعرض رسالة توضيحية للمشرف العام بلا أكاديمية مرتبطة بدلاً من زر معطّل صامت', () => {
    mockUser = { ...mockUser, role: 'superadmin', isSuperAdmin: true, schoolId: null };
    renderCard();

    expect(screen.getByText('تصدير بيانات الأكاديمية')).toBeInTheDocument();
    expect(
      screen.getByText(/لا توجد أكاديمية مرتبطة بحسابك/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /تصدير/ })).not.toBeInTheDocument();
  });
});
