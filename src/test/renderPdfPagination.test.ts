import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// ─── mocks قبل الاستيراد (jsPDF + toCanvas) ────────────────────────────────
const addImageSpy = vi.fn();
const addPageSpy = vi.fn();
const outputBlob = new Blob(['pdf'], { type: 'application/pdf' });

vi.mock('jspdf', () => ({
  jsPDF: vi.fn(function MockJsPDF(this: any, options: any) {
    const landscape = options?.orientation === 'landscape';
    this.internal = {
      pageSize: {
        getWidth: () => (landscape ? 297 : 210),
        getHeight: () => (landscape ? 210 : 297),
      },
    };
    this.addImage = addImageSpy;
    this.addPage = addPageSpy;
    this.output = vi.fn(() => outputBlob);
  }),
}));

let toCanvasImpl: ((...args: unknown[]) => unknown) | null = null;
vi.mock('html-to-image', () => ({
  toCanvas: (...args: unknown[]) => (toCanvasImpl as any)(...args),
}));

import { renderElementToPdfBlob } from '@/lib/academyExport/renderPdf';

// ─── بيئة canvas (jsdom بلا تنفيذ 2d) ─────────────────────────────────────
function makeMockCanvas(width: number, height: number) {
  return {
    width,
    height,
    getContext: () => ({
      fillStyle: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }),
    toDataURL: vi.fn(() => 'data:image/png;base64,fake'),
  } as unknown as HTMLCanvasElement;
}

const realCreateElement = document.createElement.bind(document);

describe('renderElementToPdfBlob — تقطيع الصفحات', () => {
  beforeAll(() => {
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (String(tagName).toLowerCase() === 'canvas') {
        return makeMockCanvas(1, 1) as HTMLCanvasElement;
      }
      return realCreateElement(tagName);
    }) as typeof document.createElement);
  });

  beforeEach(() => {
    addImageSpy.mockClear();
    addPageSpy.mockClear();
    toCanvasImpl = null;
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('يقطّع canvas أطول من صفحة A4 إلى عدة صفحات', async () => {
    // مصدر 1000×4000px: الارتفاع المكافئ ~776mm > 281mm (A4 portrait)
    toCanvasImpl = vi.fn().mockResolvedValue(makeMockCanvas(1000, 4000));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '4000px';

    const blob = await renderElementToPdfBlob(element, 'portrait');

    expect(blob).toBe(outputBlob);

    // pxPerPage = floor(281 * 1000 / 194) = 1448 → 3 صفحات (4000 / 1448)
    const expectedPxPerPage = Math.floor((281 * 1000) / 194);
    const expectedPages = Math.ceil(4000 / expectedPxPerPage);
    expect(expectedPages).toBe(3);

    expect(addImageSpy).toHaveBeenCalledTimes(expectedPages);
    expect(addPageSpy).toHaveBeenCalledTimes(expectedPages - 1);
  });

  it('لا يقطّع canvas ضمن صفحة واحدة', async () => {
    toCanvasImpl = vi.fn().mockResolvedValue(makeMockCanvas(1000, 1000));

    const element = realCreateElement('div');
    element.style.width = '1000px';
    element.style.height = '1000px';

    await renderElementToPdfBlob(element, 'portrait');

    expect(addImageSpy).toHaveBeenCalledTimes(1);
    expect(addPageSpy).not.toHaveBeenCalled();
  });
});
