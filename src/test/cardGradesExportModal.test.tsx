import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CardGradesExportModal } from '@/components/dashboard/CardGradesExportModal';

const mockPdfSave = vi.fn();
const mockPdfAddImage = vi.fn();
const mockPdfAddPage = vi.fn();
const mockJsPdfCtor = vi.fn();
const mockToCanvas = vi.fn();

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(function MockJsPDF(this: any, options: unknown) {
    mockJsPdfCtor(options);
    this.internal = {
      pageSize: {
        getWidth: () => 297,
        getHeight: () => 210,
      },
    };
    this.addImage = mockPdfAddImage;
    this.addPage = mockPdfAddPage;
    this.save = mockPdfSave;
  }),
}));

vi.mock('html-to-image', () => ({
  toCanvas: (...args: unknown[]) => mockToCanvas(...args),
}));

const mockStudents = [
  { id: 'st-1', name: 'أحمد علي', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
  { id: 'st-2', name: 'سارة محمود', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
  { id: 'st-3', name: 'يوسف حسن', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
  { id: 'st-4', name: 'مريم عادل', class_id: 'class-1', parent_phone: null, school_id: 'school-1', created_at: '2026-10-01' },
];

const mockGrades = [
  { id: 'g1', student_id: 'st-1', score: '45', exam_template_id: 'subj-1', subject: 'رياضيات', term: 'أكتوبر', date: '2026-10-15T10:00:00Z' },
  { id: 'g4', student_id: 'st-4', score: 'غائب', exam_template_id: 'subj-1', subject: 'رياضيات', term: 'أكتوبر', date: '2026-10-15T10:00:00Z' },
];

const mockAttendance = [
  { student_id: 'st-2', date: '2026-10-15', status: 'absent' },
  { student_id: 'st-3', date: '2026-10-15', status: 'present' },
];

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', schoolId: 'school-1' } }),
}));

vi.mock('@/hooks/queries/useBranding', () => ({
  useBranding: () => ({ data: { name: 'مدرسة النجاح', logo_url: null } }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'students') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => Promise.resolve({ data: mockStudents, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'grades') {
        return {
          select: () => ({
            eq: () => ({
              in: () => Promise.resolve({ data: mockGrades, error: null }),
            }),
          }),
        };
      }
      if (table === 'attendance') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: () => Promise.resolve({ data: mockAttendance, error: null }),
              }),
            }),
          }),
        };
      }
      return {};
    },
  },
}));

describe('CardGradesExportModal PDF-only & Attendance Status', () => {
  const renderModal = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <CardGradesExportModal
          isOpen={true}
          onClose={vi.fn()}
          classId="class-1"
          className="الأول أ"
          folderName="أكتوبر"
          subjects={[
            {
              id: 'subj-1',
              subject: 'رياضيات',
              score_type: 'numeric',
              max_score: 50,
              created_at: '2026-10-15T08:00:00Z',
            },
          ]}
        />
      </QueryClientProvider>,
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockToCanvas.mockResolvedValue({
      width: 2280,
      height: 1100,
      toDataURL: () => 'data:image/png;base64,fake',
    });
  });

  it('hides Excel export, paper size, and orientation controls while fixing A4 landscape and downloading PDF directly', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    renderModal();

    await waitFor(() => {
      expect(screen.getByText('أحمد علي')).toBeInTheDocument();
    });

    expect(screen.queryByText(/تصدير Excel/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/حجم الورق/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/الاتجاه/i)).not.toBeInTheDocument();
    expect(screen.queryByText('A1')).not.toBeInTheDocument();
    expect(screen.queryByText('A3')).not.toBeInTheDocument();
    expect(screen.getByText(/A4 أفقي/)).toBeInTheDocument();

    const exportBtn = screen.getByRole('button', { name: /تصدير كـ PDF/i });
    expect(exportBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();

    await waitFor(() => {
      expect(exportBtn).not.toBeDisabled();
    });

    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(mockPdfSave).toHaveBeenCalledTimes(1);
    });

    expect(mockJsPdfCtor).toHaveBeenCalledWith({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4',
    });
    expect(mockToCanvas).toHaveBeenCalledTimes(1);
    const [capturedEl, captureOpts] = mockToCanvas.mock.calls[0];
    expect((capturedEl as HTMLElement)?.id).toBe('card-grades-printable-doc');
    expect(captureOpts.width).toBeGreaterThanOrEqual(1140);
    expect(captureOpts.pixelRatio).toBe(2);
    expect(captureOpts.backgroundColor).toBe('#ffffff');
    expect(mockPdfAddImage).toHaveBeenCalledTimes(1);
    expect(mockPdfSave).toHaveBeenCalledWith('كشف_درجات_أكتوبر_الأول أ.pdf');
    expect(printSpy).not.toHaveBeenCalled();

    printSpy.mockRestore();
  });

  it('falls back to skipFonts when external font embedding fails without failing PDF export', async () => {
    mockToCanvas
      .mockRejectedValueOnce(new Error('SecurityError: CSS rules blocked'))
      .mockResolvedValueOnce({
        width: 2280,
        height: 1100,
        toDataURL: () => 'data:image/png;base64,fake',
      });

    renderModal();
    await waitFor(() => {
      expect(screen.getByText('أحمد علي')).toBeInTheDocument();
    });

    const exportBtn = screen.getByRole('button', { name: /تصدير كـ PDF/i });
    await waitFor(() => {
      expect(exportBtn).not.toBeDisabled();
    });

    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(mockPdfSave).toHaveBeenCalledTimes(1);
    });
    expect(mockToCanvas).toHaveBeenCalledTimes(2);
    expect(mockToCanvas.mock.calls[1][1]).toMatchObject({ skipFonts: true });
  });

  it('displays غائب for absent students and لم يُرصد (حاضر) for ungraded present students instead of dashes', async () => {
    renderModal();

    await waitFor(() => {
      expect(screen.getByText('سارة محمود')).toBeInTheDocument();
    });

    // Both st-2 (absent in attendance) and st-4 (explicitly marked غائب) show غائب
    const absentBadges = screen.getAllByText('غائب');
    expect(absentBadges.length).toBeGreaterThanOrEqual(2);

    // st-3 (present in attendance, no grade) shows لم يُرصد and (حاضر)
    expect(screen.getAllByText(/لم يُرصد/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('(حاضر)')).toBeInTheDocument();

    // No raw '-' placeholder cells
    expect(screen.queryByText('-')).not.toBeInTheDocument();
  });

  it('scales preview to fit compact mobile viewports while exporting full landscape width', async () => {
    const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 375,
    });

    try {
      renderModal();

      await waitFor(() => {
        expect(screen.getByText('أحمد علي')).toBeInTheDocument();
      });

      const zoomBtn = await screen.findByRole('button', { name: /تكبير/i });
      expect(zoomBtn).toBeInTheDocument();

      const docEl = document.getElementById('card-grades-printable-doc') as HTMLElement;
      expect(docEl?.parentElement?.style.transform).toContain('scale(');

      fireEvent.click(zoomBtn);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /ملاءمة/i })).toBeInTheDocument();
      });

      const exportBtn = screen.getByRole('button', { name: /تصدير كـ PDF/i });
      await waitFor(() => {
        expect(exportBtn).not.toBeDisabled();
      });
      fireEvent.click(exportBtn);

      await waitFor(() => {
        expect(mockPdfSave).toHaveBeenCalledTimes(1);
      });
      expect(mockToCanvas.mock.calls[0][1].width).toBeGreaterThanOrEqual(1140);
    } finally {
      if (clientWidthDescriptor) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor);
      } else {
        delete (HTMLElement.prototype as any).clientWidth;
      }
    }
  });
});
